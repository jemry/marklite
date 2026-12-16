import Foundation

// Compiled together with Sources/MarkLite/FileTimes.swift by scripts/test_file_times.sh.
@main
struct FileTimesCheck {
    static func fail(_ msg: String) -> Never {
        FileHandle.standardError.write(Data("✗ \(msg)\n".utf8))
        exit(1)
    }

    static func main() throws {
        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appendingPathComponent("marklite-filetimes-\(UUID().uuidString)")
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: dir) }
        let url = dir.appendingPathComponent("note.md")

        try FileTimes.writePreservingCreationDate("v1", to: url)
        let first = FileTimes.times(atPath: url.path)
        guard let created = first["createdAt"] as? Double, let modified1 = first["modifiedAt"] as? Double else {
            fail("times() 缺少 createdAt / modifiedAt：\(first)")
        }

        Thread.sleep(forTimeInterval: 0.3)
        try FileTimes.writePreservingCreationDate("v2", to: url)
        Thread.sleep(forTimeInterval: 0.3)
        try FileTimes.writePreservingCreationDate("v3", to: url)
        let after = FileTimes.times(atPath: url.path)
        let created2 = after["createdAt"] as? Double ?? -1
        let modified2 = after["modifiedAt"] as? Double ?? -1

        if abs(created2 - created) > 1 { fail("保存后创建时间被改变：\(created) → \(created2)") }
        if modified2 <= modified1 { fail("保存后修改时间没有前进：\(modified1) → \(modified2)") }
        if (try String(contentsOf: url, encoding: .utf8)) != "v3" { fail("内容未写入") }
        if !FileTimes.times(atPath: dir.appendingPathComponent("missing.md").path).isEmpty { fail("不存在的文件应返回空") }

        print("✓ 连续保存后创建时间不变、修改时间前进；不存在的文件返回空")
    }
}
