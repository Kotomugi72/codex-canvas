import Foundation

// 在临时目录原地换版本，覆盖启动先于中转退出的次序，以及用户取消和重复通知。
@main struct RecoveryChecks {
    static func main() throws {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? fm.removeItem(at:root) }
        func build(_ value:String, at name:String = "ChatGPT.app") throws -> ClientBuild {
            let url = root.appendingPathComponent(name)
            let contents = url.appendingPathComponent("Contents")
            try fm.createDirectory(at:contents,withIntermediateDirectories:true)
            let info = try PropertyListSerialization.data(fromPropertyList:["CFBundleVersion":value],format:.binary,options:0)
            try info.write(to:contents.appendingPathComponent("Info.plist"),options:.atomic)
            return ClientBuild(url)!
        }
        let earlier = try build("49170"), newer = try build("49173")
        let other = try build("49173",at:"Other.app"), older = try build("49000")
        let end = Date()
        for (version,delay) in [(earlier,1.0),(older,2),(other,3),(newer,91),(newer,-10)] {
            var test = Recovery.watching(earlier,end)
            precondition(!test.observe(version,pid:7,launched:end.addingTimeInterval(delay)))
            precondition(!test.consume(exit:7,occupied:false))
        }
        // 不匹配的进程退出不应消耗等待，匹配的退出最多触发一次。
        for delay in [-2.0,0,5,89] {
            var test = Recovery.watching(earlier,end)
            precondition(test.observe(newer,pid:7,launched:end.addingTimeInterval(delay)))
            precondition(!test.consume(exit:8,occupied:false))
            precondition(test.consume(exit:7,occupied:false))
            precondition(!test.consume(exit:7,occupied:false))
        }
        var busy = Recovery.waiting(7)
        precondition(!busy.consume(exit:7,occupied:true))
        precondition(!busy.consume(exit:7,occupied:false))
        var cancelled = Recovery.watching(earlier,end)
        precondition(cancelled.observe(newer,pid:9,launched:end))
        cancelled = .idle
        precondition(!cancelled.observe(newer,pid:9,launched:end))
        precondition(!cancelled.consume(exit:9,occupied:false))
        print("原地升级、通知乱序、不同路径、同版、降级、超时、占用、取消和单次恢复通过")
    }
}
