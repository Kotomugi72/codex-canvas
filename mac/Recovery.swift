import Foundation

// 直接读取磁盘上的构建号。官方更新原地替换应用时，Bundle 可能仍缓存旧值。
struct ClientBuild {
    let path: String
    let number: Int

    init?(_ application: URL) {
        let file = application.appendingPathComponent("Contents/Info.plist")
        guard let data = try? Data(contentsOf:file),
              let info = try? PropertyListSerialization.propertyList(from:data,format:nil) as? [String:Any],
              let build = info["CFBundleVersion"] as? String, let value = Int(build) else { return nil }
        path = application.standardizedFileURL.path
        number = value
    }
}

// 仅在一段已连接的会话结束后识别紧接着发生的官方更新。普通退出本身不安排启动。
enum Recovery {
    case idle
    case watching(ClientBuild, Date)
    case waiting(pid_t)

    mutating func observe(_ build: ClientBuild, pid: pid_t, launched: Date) -> Bool {
        guard case let .watching(previous, end) = self else { return false }
        let delay = launched.timeIntervalSince(end)
        // 新进程的启动通知有时比旧中转进程的退出通知先到。
        guard (-5...90).contains(delay), build.path == previous.path, build.number > previous.number else {
            self = .idle
            return false
        }
        self = .waiting(pid)
        return true
    }

    // 只消费目标进程的一次退出事件。若用户已打开另一个实例，保留那个实例。
    mutating func consume(exit pid: pid_t, occupied: Bool) -> Bool {
        guard case .waiting(pid) = self else { return false }
        self = .idle
        return !occupied
    }
}
