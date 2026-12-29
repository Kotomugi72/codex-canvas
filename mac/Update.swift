import AppKit

// 只编译进一次性更新面板。用户点击后再次核对原应用和会话，避免替换正在使用的文件。
enum CanvasUpdate {
    static let installed = URL(fileURLWithPath: "/Applications/Codex Canvas.app", isDirectory: true)
    static let id = "local.codexcanvas.wallpaper"
    static let version = "0.2.0"
    static let previous = ["0.1.3","0.1.4","0.1.5","0.1.6","0.1.7","0.1.8","0.1.9","0.1.10"]
    static func error(_ text: String) -> NSError {
        NSError(domain: "CanvasUpdate", code: 1, userInfo: [NSLocalizedDescriptionKey:text])
    }
    // 残留的 session.sock 不等于服务还在。只尝试连接，不发送命令，也不删除文件。
    static func listening(_ file: URL) throws -> Bool {
        guard fm.fileExists(atPath:file.path) else { return false }
        let attributes = try fm.attributesOfItem(atPath:file.path)
        guard attributes[.type] as? FileAttributeType == .typeSocket else {
            throw error("session.sock 不是套接字，已保留原文件。")
        }
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw error("无法检查壁纸会话。") }
        defer { Darwin.close(fd) }
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let length = MemoryLayout<sockaddr_un>.size
        addr.sun_len = UInt8(length)
        try withUnsafeMutableBytes(of:&addr.sun_path) { bytes in
            let path = Array(file.path.utf8) + [0]
            guard path.count <= bytes.count else { throw error("壁纸会话路径过长。") }
            bytes.copyBytes(from:path)
        }
        let result = withUnsafePointer(to:&addr) {
            $0.withMemoryRebound(to:sockaddr.self,capacity:1) {
                Darwin.connect(fd,$0,socklen_t(length))
            }
        }
        if result == 0 { return true }
        let code = errno
        if code == ECONNREFUSED || code == ENOENT { return false }
        throw error("无法确认壁纸服务状态，系统错误 \(code)。")
    }

    // 分别检查三类占用。前两项优先，客户端运行时不反复探测管道。
    enum Blocker: String, Error, LocalizedError {
        case client = "官方客户端正在运行。等你退出 Codex 后继续。"
        case panel = "旧的 Codex Canvas 设置面板仍在运行。请退出旧面板，保留更新窗口。"
        case session = "Codex 已退出，壁纸服务仍在收尾。请稍后重试。"
        var errorDescription: String? { rawValue }
    }
    static func blocker(ids: Set<String>, socket: URL) throws -> Blocker? {
        if ids.contains(clientID) { return .client }
        if ids.contains(id) { return .panel }
        if try listening(socket) { return .session }
        return nil
    }
    static func requireStopped() throws {
        let apps = NSWorkspace.shared.runningApplications.filter { !$0.isTerminated }
        let ids = Set(apps.compactMap { $0.bundleIdentifier })
        if let reason = try blocker(ids:ids, socket:support.appendingPathComponent("session.sock")) { throw reason }
    }

    // 从只读资源解出完整的本机签名包。版本和应用标识均匹配才更新。
    static func appVersion(_ url: URL) throws -> String {
        let data = try Data(contentsOf: url.appendingPathComponent("Contents/Info.plist"))
        guard let info = try PropertyListSerialization.propertyList(from:data,format:nil) as? [String:Any],
              info["CFBundleIdentifier"] as? String == id, let v = info["CFBundleShortVersionString"] as? String
        else { throw error("目标不是经典版 Codex Canvas。") }
        return v
    }
    static func run(_ path:String, _ args:[String]) throws {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath:path)
        proc.arguments = args
        try proc.run()
        proc.waitUntilExit()
        if proc.terminationStatus != 0 { throw error("解包或应用签名校验未通过。") }
    }
    static func install(at target: URL, check: () throws -> Void) throws {
        try check()
        let old = try appVersion(target)
        guard previous.contains(old) || old == version,
              try target.resourceValues(forKeys:[.isSymbolicLinkKey]).isSymbolicLink != true
        else { throw error("应用版本或安装位置不匹配。") }
        if old != version {
            let dir = try fm.url(for:.itemReplacementDirectory, in:.userDomainMask, appropriateFor:target, create:true)
            defer { try? fm.removeItem(at:dir) }
            let archive = resources.appendingPathComponent("Codex-Canvas-macOS-arm64.zip")
            try run("/usr/bin/ditto",["-x","-k",archive.path,dir.path])
            let staged = dir.appendingPathComponent("Codex Canvas.app")
            guard try appVersion(staged) == version else { throw error("更新包版本不匹配。") }
            try run("/usr/bin/codesign",["--verify","--strict",staged.path])
            try check()
            _ = try fm.replaceItemAt(target, withItemAt:staged)
        }
        try run("/usr/bin/codesign",["--verify","--strict",target.path])
    }

    // 只在参与本次更新的官方客户端已退出后，正常关闭旧版设置面板。
    @MainActor static func closeOldPanel() throws {
        guard let old = NSRunningApplication.runningApplications(withBundleIdentifier:id).first else { return }
        guard old.bundleURL?.standardizedFileURL.path == installed.path,
              previous.contains(try appVersion(installed)), old.terminate()
        else { throw Blocker.panel }
    }

    // 等待前台客户端自行退出。收到退出通知后，给旧面板及本地服务时间正常收尾。
    @MainActor static func waitUntilIdle(check: () throws -> Void, closePanel: () throws -> Void) async throws {
        var closing = false, settling = 0
        while true {
            try Task.checkCancellation()
            do {
                try check()
                return
            } catch Blocker.client {
                settling = 0
                try await Task.sleep(nanoseconds:750_000_000)
            } catch let reason as Blocker {
                if reason == .panel && !closing {
                    try closePanel()
                    closing = true
                }
                settling += 1
                if settling > 40 { throw reason }
                try await Task.sleep(nanoseconds:250_000_000)
            }
        }
    }
}

@MainActor extension Canvas {
    // 仅显式选择重开时才启动新版本。等待中可取消，不触碰正在运行的官方客户端。
    func queueUpdate(reopen: Bool = true) {
        guard smoke == nil, updateTask == nil else { return }
        waitingState = reopen ? "queued" : "installOnQuit"
        updateTask = Task {
            do {
                // 为本机排期检查提供一次性回执，不记录用户路径或壁纸参数。
                print("Canvas",CanvasUpdate.version,waitingState)
                fflush(stdout)
                try await CanvasUpdate.waitUntilIdle(check:CanvasUpdate.requireStopped, closePanel:CanvasUpdate.closeOldPanel)
                try Task.checkCancellation()
                try CanvasUpdate.install(at:CanvasUpdate.installed, check:CanvasUpdate.requireStopped)
                if reopen {
                    let options = NSWorkspace.OpenConfiguration()
                    if CommandLine.arguments.contains("--with-wallpaper") { options.arguments = ["--with-wallpaper"] }
                    _ = try await NSWorkspace.shared.openApplication(at:CanvasUpdate.installed, configuration:options)
                }
                NSApp.terminate(nil)
            } catch is CancellationError {
                return
            } catch {
                updateTask = nil
                status("upgrade")
                NSAlert(error:error).runModal()
            }
        }
        status(state)
    }
}
