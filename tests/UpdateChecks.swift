import Foundation

// 只在隔离验收程序中运行，使用测试目录提供的本地套接字与虚拟应用列表。
@MainActor func checkIdle(_ root: URL) async throws {
    let stale = root.appendingPathComponent("stale")
    let live = root.appendingPathComponent("live")
    let client = try CanvasUpdate.blocker(ids:[clientID,CanvasUpdate.id],socket:stale)
    let panel = try CanvasUpdate.blocker(ids:[CanvasUpdate.id],socket:stale)
    let session = try CanvasUpdate.blocker(ids:[],socket:live)
    let clear = try CanvasUpdate.blocker(ids:[],socket:stale)
    guard client == .client, panel == .panel, session == .session, clear == nil,
          fm.fileExists(atPath:stale.path) else { throw CanvasUpdate.error("占用分类未通过") }

    // 重现客户端退出后旧面板仍在、服务延迟退出的顺序，检查关闭请求只有一次。
    var events: [CanvasUpdate.Blocker] = [.client,.panel,.panel,.session]
    var closes = 0
    try await CanvasUpdate.waitUntilIdle(check:{
        if !events.isEmpty { throw events.removeFirst() }
    },closePanel:{ closes += 1 })
    guard closes == 1, events.isEmpty else { throw CanvasUpdate.error("等待顺序未通过") }

    // 取消应在进入安装阶段前停止。
    let wait = Task {
        try await CanvasUpdate.waitUntilIdle(check:{ throw CanvasUpdate.Blocker.client },closePanel:{})
    }
    wait.cancel()
    do {
        try await wait.value
        throw CanvasUpdate.error("取消等待未生效")
    } catch is CancellationError {}
    print("客户端、旧面板、活动套接字、残留套接字、等待顺序和取消均通过")
}
