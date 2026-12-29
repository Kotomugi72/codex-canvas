import AppKit
import WebKit
import UniformTypeIdentifiers

// 所有设置和用户挑选的图片都放在 Canvas 自己的目录。内置图随应用分发。
let fm = FileManager.default
let resources = Bundle.main.resourceURL!
let smoke = ProcessInfo.processInfo.environment["CANVAS_TEST_DIR"].map { URL(fileURLWithPath: $0) }
let support = smoke ?? fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Codex Canvas")
let config = support.appendingPathComponent("settings.json")
let current = support.appendingPathComponent("wallpaper")
let bundled = resources.appendingPathComponent("Default.png")
let clientID = "com.openai.codex"
#if HANDOFF
let handoff = true
let upgradeFrom = (try? CanvasUpdate.appVersion(CanvasUpdate.installed)) ?? "unknown"
#else
let handoff = false
let upgradeFrom = ""
#endif

struct Picture {
    let bytes: Data, name: String, mime: String
    init(_ file: URL, name: String) throws {
        let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard (1...25*1024*1024).contains(size) else { throw CocoaError(.fileReadTooLarge) }
        bytes = try Data(contentsOf: file)
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
              let kind = CGImageSourceGetType(source) as String?,
              let format = UTType(kind), [UTType.png, .jpeg, .webP].contains(format),
              let type = format.preferredMIMEType else { throw CocoaError(.fileReadCorruptFile) }
        self.name = name
        mime = type
    }
    var dataURL: String { "data:\(mime);base64," + bytes.base64EncodedString() }
}

// 打开应用前核对官方发行方。Node 也取自同一应用包，无需用户另外安装。
func verifiedBundle() -> Bundle? {
    for dir in ["/Applications", NSHomeDirectory()+"/Applications"] {
        for label in ["ChatGPT", "Codex"] {
            let path = dir + "/" + label + ".app"
            guard let bundle = Bundle(path: path), bundle.bundleIdentifier == clientID else { continue }
            let check = Process()
            check.executableURL = URL(fileURLWithPath: "/usr/bin/codesign")
            check.arguments = ["--verify", "-R=identifier \"com.openai.codex\" and anchor apple generic and certificate leaf[subject.OU] = \"2DC432GLL2\"",path]
            do {
                try check.run()
                check.waitUntilExit()
                if check.terminationStatus == 0 { return bundle }
            } catch { continue }
        }
    }
    return nil
}

@MainActor
final class Canvas: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    var window: NSWindow!
    var panel: WKWebView!
    var relay: Process?
    var input: FileHandle?
    private var received = Data()
    var pending: Picture?
    var name = ""
    var prefs: [String:Any] = [:]
    var state = "idle"
    var started = false
    #if HANDOFF
    var updateTask: Task<Void,Never>?
    var waitingState = "queued"
    #else
    private var recovery = Recovery.idle
    private var connectedPID: pid_t?
    #endif
    var client: NSRunningApplication? {
        NSRunningApplication.runningApplications(withBundleIdentifier: clientID).first { !$0.isTerminated }
    }

    // 使用本地非持久 WebView。设置面板独立于 Codex，关闭窗口后可从程序坞重开。
    func applicationDidFinishLaunching(_ notification: Notification) {
        #if !HANDOFF
        // 只订阅应用生命周期。隐藏设置窗口时仍能接收，退出 Canvas 即停止等待。
        if smoke == nil && !CommandLine.arguments.contains("--preview") {
            let center = NSWorkspace.shared.notificationCenter
            center.addObserver(self,selector:#selector(clientStarted),name:NSWorkspace.didLaunchApplicationNotification,object:nil)
            center.addObserver(self,selector:#selector(clientEnded),name:NSWorkspace.didTerminateApplicationNotification,object:nil)
            center.addObserver(self,selector:#selector(powerOff),name:NSWorkspace.willPowerOffNotification,object:nil)
        }
        #endif
        let menu = NSMenu(), appMenu = NSMenu()
        let mainItem = NSMenuItem()
        mainItem.submenu = appMenu
        menu.addItem(mainItem)
        appMenu.addItem(withTitle:"关于 Codex Canvas",action:#selector(about),keyEquivalent:"").target = self
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle:"壁纸设置…",action:#selector(show),keyEquivalent:",").target = self
        appMenu.addItem(withTitle:"切换壁纸",action:#selector(toggle),keyEquivalent:"b").target = self
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle:"关闭窗口",action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        appMenu.addItem(withTitle:"退出 Codex Canvas",action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        NSApp.mainMenu = menu
        let web = WKWebViewConfiguration()
        web.websiteDataStore = .nonPersistent()
        web.userContentController.add(self,name:"canvas")
        panel = WKWebView(frame:.zero, configuration:web)
        panel.navigationDelegate = self
        window = NSWindow(contentRect:NSRect(x:0,y:0,width:1020,height:670),
            styleMask:[.titled,.closable,.miniaturizable,.resizable],backing:.buffered,defer:false)
        window.title = "Codex Canvas"
        #if HANDOFF
        window.title += " · 更新至 " + CanvasUpdate.version
        #endif
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width:920,height:620)
        window.contentView = panel
        window.center()
        if smoke == nil { window.setFrameAutosaveName("Codex Canvas Settings"); show() }
        panel.loadFileURL(resources.appendingPathComponent("index.html"),allowingReadAccessTo:resources)
    }
    // 保留上游项目和插画署名，可在 Finder 里离线查看完整许可。
    @objc func about() {
        let alert = NSAlert()
        let version = Bundle.main.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? ""
        alert.messageText = "Codex Canvas \(version)"
        alert.informativeText = """
        非官方 macOS 外观工具 · Kotomugi72
        内置壁纸《-SOMEDAY YOU WILL-》
        埋（X @555Emauma） · 2025-11-17

        代码采用 GPL-3.0-only，感谢以下上游项目
        Codex Prism for macOS · YZLSHAKE
        Codex Prism · XiGuaOhh
        Obsidian Prism · RMvdesi
        https://github.com/RMvdesi/obsidian-prism
        """
        alert.addButton(withTitle:"好")
        alert.addButton(withTitle:"查看许可和署名")
        alert.addButton(withTitle:"查看壁纸原帖")
        switch alert.runModal() {
        case .alertSecondButtonReturn:
            let files = ["NOTICE","LICENSE","THIRD_PARTY_NOTICES.md"]
            NSWorkspace.shared.activateFileViewerSelecting(files.map { resources.appendingPathComponent($0) })
        case .alertThirdButtonReturn:
            NSWorkspace.shared.open(URL(string:"https://x.com/555Emauma/status/1990408888785449330")!)
        default: break
        }
    }

    @objc func show() { window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps:true) }
    @objc func toggle() { js("toggle()") }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { show();return true }
    // 仅断开面板。样式进程继续陪同本次 Codex，直到用户退出 Codex。
    func applicationWillTerminate(_ notification: Notification) { try? input?.close() }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        decisionHandler(action.request.url?.standardizedFileURL == resources.appendingPathComponent("index.html").standardizedFileURL ? .allow : .cancel)
    }
    func js(_ code: String, _ args: [String:Any] = [:]) {
        panel.callAsyncJavaScript(code,arguments:args,in:nil,in:.page) { result in
            if case .failure(let error) = result { NSLog("Canvas panel: %@", error.localizedDescription) }
        }
    }
    func status(_ value:String) {
        state = handoff && ["stopped","busy","error"].contains(value) ? (client == nil ? "upgrade" : "running") : value
        #if HANDOFF
        js("displayState(value)",["value":updateTask == nil ? state : waitingState])
        #else
        // 有些窗口比 Launch Services 更早就绪，0 表示管道已连接但暂时还没有进程号。
        if value == "live" { connectedPID = client?.processIdentifier ?? 0 }
        js("displayState(value)",["value":state])
        #endif
    }
    func note(_ value:String) { js("flash(value)",["value":value]) }

    #if !HANDOFF
    // 只认可刚刚连接过的客户端在同一位置升级后自行重开。先核对官方签名，再等待用户退出。
    private func considerUpdate(_ app:NSRunningApplication) {
        guard case .watching = recovery, relay == nil, !app.isTerminated,
              app.bundleIdentifier == clientID, app.processIdentifier != connectedPID,
              let url = app.bundleURL, let date = app.launchDate, let build = ClientBuild(url) else { return }
        if recovery.observe(build,pid:app.processIdentifier,launched:date) {
            guard verifiedBundle()?.bundleURL.standardizedFileURL.path == build.path else {
                recovery = .idle
                status("error")
                return
            }
            status("recover")
        } else { status("busy") }
    }
    @objc private func clientStarted(_ event:Notification) {
        if let app = event.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication {
            considerUpdate(app)
        }
    }
    // 等待官方进程正常收尾。延迟期间仍能取消，其他窗口或应用的退出不会触发启动。
    @objc private func clientEnded(_ event:Notification) {
        guard let app = event.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
              app.bundleIdentifier == clientID else { return }
        if state == "busy" && client == nil { status("stopped") }
        let pid = app.processIdentifier
        guard case .waiting(pid) = recovery else { return }
        DispatchQueue.main.asyncAfter(deadline:.now()+1) { [weak self] in
            guard let self, case .waiting(pid) = self.recovery else { return }
            if self.recovery.consume(exit:pid,occupied:self.client != nil || self.relay != nil) {
                self.launch()
            } else if self.relay == nil { self.status("busy") }
        }
    }
    @objc private func powerOff(_ event:Notification) { stopRecovery() }
    private func stopRecovery() {
        recovery = .idle
        if state == "recover" { status(client == nil ? "stopped" : "busy") }
    }
    #endif

    // 先等待预览解码成功，再把新图片提交为唯一的自定义壁纸。
    func preview(_ file: URL, name: String) {
        do {
            let image = try Picture(file,name:name)
            pending = image
            js("await picture(src,label)",["src":image.dataURL,"label":name])
        } catch { note("请选择 25 MiB 以内的 PNG、JPEG 或 WebP。") }
    }
    func choose() {
        let dialog = NSOpenPanel()
        dialog.allowedContentTypes = [.png,.jpeg,.webP]
        dialog.canChooseDirectories = false
        dialog.beginSheetModal(for:window) { [weak self] answer in
            if answer == .OK, let url = dialog.url { self?.preview(url,name:url.lastPathComponent) }
        }
    }
    func load() {
        if let data = try? Data(contentsOf:config),let saved = try? JSONSerialization.jsonObject(with:data) as? [String:Any] {
            prefs = saved["settings"] as? [String:Any] ?? [:]
            name = saved["name"] as? String ?? ""
        }
        // 用户要求升级后带壁纸打开一次。仅本次启动使用，不改动原来保存的开关。
        if !handoff && !started && CommandLine.arguments.contains("--with-wallpaper") { prefs["enabled"] = true }
        var image = name.isEmpty ? nil : try? Picture(current,name:name)
        if image == nil { name = ""; image = try? Picture(bundled,name:"") }
        guard let image else { note("内置图片未找到，请选择本地图片。"); return }
        status(smoke == nil ? state : "preview")
        js("start(settings,src,label,version)",["settings":prefs,"src":image.dataURL,"label":name,"version":upgradeFrom])
    }
    func save(_ settings: [String:Any], imageChanged:Bool) throws {
        try fm.createDirectory(at:support,withIntermediateDirectories:true,attributes:[.posixPermissions:0o700])
        if imageChanged, let pic = pending {
            if !pic.name.isEmpty { try pic.bytes.write(to:current,options:.atomic) }
            name = pic.name
            pending = nil
        }
        prefs = settings
        let data = try JSONSerialization.data(withJSONObject:["settings":prefs,"name":name])
        try data.write(to:config,options:.atomic)
        #if !HANDOFF
        if prefs["enabled"] as? Bool == false { stopRecovery() }
        #endif
        if imageChanged && name.isEmpty && fm.fileExists(atPath:current.path) { try fm.removeItem(at:current) }
        push(refresh:imageChanged)
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String:Any],
              let action = body["action"] as? String else { return }
        switch action {
        case "ready": load()
        case "initialized":
            // 旧版始终保存 mode。首次成功载入后仅将壁纸参数写回 Canvas，重连时也使用这份参数。
            let migrate = prefs["mode"] != nil
            prefs = body["settings"] as? [String:Any] ?? prefs
            if migrate && !CommandLine.arguments.contains("--preview") {
                do { try save(prefs,imageChanged:false) }
                catch { note("旧版设置清理未保存，下次启动将重试。") }
            }
            if smoke != nil { snapshot();return }
            if !started {
                started = true
                if CommandLine.arguments.contains("--preview") { status("preview") }
                else {
                    launch()
                    #if HANDOFF
                    if CommandLine.arguments.contains("--install-on-quit") { queueUpdate(reopen:false) }
                    else if CommandLine.arguments.contains("--wait-for-quit") { queueUpdate() }
                    #endif
                }
            } else { status(state) }
        case "imageFailed": pending = nil
        case "choose": choose()
        case "default": preview(bundled,name:"")
        case "save","imageReady":
            guard let settings = body["settings"] as? [String:Any] else { return }
            do { try save(settings,imageChanged:action=="imageReady") }
            catch { note("设置未保存，请检查本地目录的可用空间。") }
        case "launch":
            #if HANDOFF
            // 正在使用的客户端由用户自行退出。只有显式选择「完成更新并启动」才重开。
            queueUpdate(reopen:state == "upgrade" && client == nil)
            #else
            launch()
            #endif
        #if HANDOFF
        case "cancelUpdate":
            updateTask?.cancel()
            updateTask = nil
            status(state)
        #else
        case "cancelRecovery": stopRecovery()
        case "recover":
            // 用户也可以单独为从官方图标启动的这一次安排恢复。
            guard state == "busy", relay == nil, prefs["enabled"] as? Bool != false else { return }
            guard let app = client else { status("stopped"); return }
            recovery = .waiting(app.processIdentifier)
            status("recover")
        #endif
        case "focus": client?.activate(options:[])
        default: break
        }
    }

    // 通过标准输入发送壁纸和毛玻璃参数，不传聊天内容，不向页面暴露本地路径。
    func push(refresh:Bool) {
        guard let input else { return }
        do {
            var data = try JSONSerialization.data(withJSONObject:["settings":prefs,"custom":!name.isEmpty,"refresh":refresh])
            data.append(10)
            try input.write(contentsOf:data)
        } catch { status("error") }
    }
    // 多字节字符和整份 CSS 可能跨越多次读取。按行拼好后只作为预览样式的文本参数传递。
    private func receive(_ data: Data) {
        received.append(data)
        while let end = received.firstIndex(of:10) {
            let line = received[..<end]
            if line.starts(with:"skin ".utf8) {
                if let css = try? JSONDecoder().decode(String.self,from:Data(line.dropFirst(5))) {
                    js("showSkin(css)",["css":css])
                }
            } else { status(String(decoding:line,as:UTF8.self)) }
            received.removeSubrange(...end)
        }
    }
    func launch() {
        guard smoke == nil else { return }
        guard relay == nil else { client?.activate(options:[]); return }
        guard let bundle = verifiedBundle(),let exe = bundle.executableURL,let res = bundle.resourceURL else {
            status("error");note("未找到通过签名验证的官方 ChatGPT.app 或 Codex.app。");return
        }
        #if !HANDOFF
        recovery = .idle
        connectedPID = nil
        let build = ClientBuild(bundle.bundleURL)
        #endif
        let service = Process(), commands = Pipe(), events = Pipe()
        service.executableURL = res.appendingPathComponent("node")
        service.arguments = [resources.appendingPathComponent("bridge.mjs").path,exe.path]
        // 已有客户端时只允许接回原来的会话，普通启动的客户端保持原样。
        if handoff || client != nil { service.arguments?.append("--attach") }
        service.currentDirectoryURL = fm.homeDirectoryForCurrentUser
        service.environment = ProcessInfo.processInfo.environment.filter { !["NODE_OPTIONS","NODE_PATH"].contains($0.key) }
        service.standardInput = commands
        service.standardOutput = events
        received.removeAll()
        events.fileHandleForReading.readabilityHandler = { [weak self] file in
            let data = file.availableData
            if data.isEmpty { file.readabilityHandler = nil; return }
            DispatchQueue.main.async {
                guard let self,self.relay === service else {return}
                self.receive(data)
            }
        }
        service.terminationHandler = { [weak self] task in
            DispatchQueue.main.async {
                guard let self,self.relay === task else {return}
                self.relay = nil; self.input = nil
                self.status(task.terminationStatus == 0 ? "stopped" : task.terminationStatus == 2 ? "busy" : "error")
                #if !HANDOFF
                // 兼容更新器先重开新版、旧中转随后才退出的顺序。
                if task.terminationStatus == 0, self.connectedPID != nil, let build,
                   self.prefs["enabled"] as? Bool != false {
                    self.recovery = .watching(build,Date())
                    if let app = self.client { self.considerUpdate(app) }
                }
                #endif
            }
        }
        do {
            try service.run()
            relay = service; input = commands.fileHandleForWriting
            status("waiting"); push(refresh:true)
            DispatchQueue.main.asyncAfter(deadline:.now()+30) { [weak self] in
                if self?.relay === service && self?.state == "waiting" { self?.status("error") }
            }
        } catch { status("error");note("未找到客户端内置的 Node，请检查官方应用版本。") }
    }

    // 离线验收模式只抓取本应用的示例面板，不启动或接入任何实际客户端。
    func snapshot() {
        guard let smoke else {return}
        DispatchQueue.main.asyncAfter(deadline:.now()+0.5) {
            self.panel.takeSnapshot(with:nil) { image,_ in
                guard let tiff = image?.tiffRepresentation,
                      let png = NSBitmapImageRep(data:tiff)?.representation(using:.png,properties:[:])
                else { exit(2) }
                do { try png.write(to:smoke.appendingPathComponent("mac.png")); exit(0) }
                catch { exit(3) }
            }
        }
    }
}
#if VERIFY_HANDOFF
// 更新验收仅处理测试参数提供的隔离副本，不启动任何客户端。
let fixture = URL(fileURLWithPath: CommandLine.arguments[1])
try await checkIdle(URL(fileURLWithPath:CommandLine.arguments[2]))
let before = try CanvasUpdate.appVersion(fixture)
var checks = 0
do {
    try CanvasUpdate.install(at:fixture) {
        checks += 1
        if checks == 2 { throw CanvasUpdate.error("模拟临时重开客户端") }
    }
    exit(2)
} catch {
    guard checks == 2, try CanvasUpdate.appVersion(fixture) == before else { throw error }
}
try CanvasUpdate.install(at:fixture, check:{})
print("升级保护和独立副本通过",before,"→",try CanvasUpdate.appVersion(fixture))
#else
// 应用入口始终在 macOS 主线程执行。
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = Canvas()
    app.delegate = delegate
    app.setActivationPolicy(smoke == nil ? .regular : .accessory)
    signal(SIGPIPE,SIG_IGN)
    if smoke != nil { DispatchQueue.main.asyncAfter(deadline:.now()+18) { exit(4) } }
    withExtendedLifetime(delegate) { app.run() }
}

#endif
