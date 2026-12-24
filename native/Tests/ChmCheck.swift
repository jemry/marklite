import Foundation

// Compiled together with Sources/MarkLite/ChmLzx.swift and ChmFile.swift by scripts/test_chm.sh.
//
// The LZX streams and the CHM used here are built inside the test. They cover what can be
// written by hand: uncompressed blocks, the x86 CALL translation, and one verbatim block
// with hand-made code tables. Real books exercise the Huffman-heavy paths much harder; pass
// CHM_SAMPLE=/path/to/book.chm (and optionally CHM_GOLDEN_DIR, the same book unpacked by
// another tool) to have the decoder checked against one.

@main
struct ChmCheck {
    private static var checks = 0
    private static var failures = 0

    static func main() throws {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("marklite-chm-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        testBitReader()
        testHuffman()
        try testPublishedRawBlockExample()
        try testVerbatimBlock()
        try testSyntheticBook(dir)
        try testRejectedFiles(dir)
        try testRealBookIfGiven()

        if failures == 0 {
            print("✅ CHM/LZX 检查通过（\(checks) 项断言）")
        } else {
            print("❌ CHM/LZX 检查失败：\(failures) / \(checks) 项断言未通过")
            exit(1)
        }
    }

    // MARK: - Assertions

    private static func expect(_ ok: Bool, _ what: String, line: UInt = #line) {
        checks += 1
        if !ok {
            failures += 1
            FileHandle.standardError.write(Data("✗ \(what)（第 \(line) 行）\n".utf8))
        }
    }

    private static func expectEqual<T: Equatable>(_ actual: T, _ expected: T, _ what: String, line: UInt = #line) {
        checks += 1
        if actual != expected {
            failures += 1
            FileHandle.standardError.write(Data("✗ \(what)：得到 \(actual)，应为 \(expected)（第 \(line) 行）\n".utf8))
        }
    }

    private static func expectError(_ kind: String, _ what: String, line: UInt = #line, _ body: () throws -> Void) {
        checks += 1
        do {
            try body()
            failures += 1
            FileHandle.standardError.write(Data("✗ \(what)：应当抛出 \(kind)，却没有抛错（第 \(line) 行）\n".utf8))
        } catch let error as ChmError {
            let name: String
            switch error {
            case .notChm: name = "notChm"
            case .unsupported: name = "unsupported"
            case .corrupt: name = "corrupt"
            case .notFound: name = "notFound"
            case .exportFailed: name = "exportFailed"
            }
            if name != kind {
                failures += 1
                FileHandle.standardError.write(Data("✗ \(what)：应抛出 \(kind)，实际是 \(name) \(error)（第 \(line) 行）\n".utf8))
            }
        } catch let error as LzxError {
            failures += 1
            FileHandle.standardError.write(Data("✗ \(what)：抛出的是 LZX 错误 \(error)，应为 \(kind)（第 \(line) 行）\n".utf8))
        } catch {
            failures += 1
            FileHandle.standardError.write(Data("✗ \(what)：抛出了其他错误 \(error)（第 \(line) 行）\n".utf8))
        }
    }

    // MARK: - Bit reader

    private static func testBitReader() {
        // Words are little-endian; bits come off the top of each word.
        let reader = LzxBitReader(data: [0x12, 0x34, 0xAB, 0xCD, 0x00, 0x80], start: 0, end: 6)
        expectEqual(reader.read(3), 0b001, "位读取 3 位")
        expectEqual(reader.read(8), 0b1010_0000, "位读取 8 位（跨字的前半段）")
        expectEqual(reader.read(16), 0b1001_0110_0110_1101, "位读取 16 位（跨字）")
        reader.skip(5)
        expectEqual(reader.peek16(), 0x8000, "预读 16 位不消费")
        expectEqual(reader.read(1), 1, "预读后仍读到同一位")
        reader.alignToWord()
        expectEqual(reader.read(16), 0, "输入读完后补零而不是报错")
        expect(reader.isExhausted, "输入已读完")

        // An odd trailing byte is a whole (zero padded) word.
        let odd = LzxBitReader(data: [0xFF, 0x7F, 0x80], start: 0, end: 3)
        expectEqual(odd.read(16), 0x7FFF, "奇数长度输入：前一个完整的字")
        expectEqual(odd.read(8), 0x80, "奇数长度输入：末字节后面补零")
    }

    // MARK: - Huffman

    private static func testHuffman() {
        // Lengths 1, 2, 3, 3 give the canonical codes 0, 10, 110, 111.
        var tree = LzxHuffman(size: 4)
        tree.lengths = [1, 2, 3, 3]
        do {
            try tree.rebuild()
            // 0 10 110 111 followed by padding: 0101 1011 1100 0000
            let reader = LzxBitReader(data: [0xC0, 0x5B], start: 0, end: 2)
            expectEqual(try tree.decode(reader), 0, "规范码 0 解出符号 0")
            expectEqual(try tree.decode(reader), 1, "规范码 10 解出符号 1")
            expectEqual(try tree.decode(reader), 2, "规范码 110 解出符号 2")
            expectEqual(try tree.decode(reader), 3, "规范码 111 解出符号 3")
        } catch {
            expect(false, "规范码解码不应抛错：\(error)")
        }

        var empty = LzxHuffman(size: 4)
        do {
            try empty.rebuild()
            let reader = LzxBitReader(data: [0x00, 0x00], start: 0, end: 2)
            _ = try empty.decode(reader)
            expect(false, "空树解码应报错")
        } catch LzxError.corrupt {
            expect(true, "空树解码报「无效的 Huffman 编码」")
        } catch {
            expect(false, "空树解码抛出了别的错误：\(error)")
        }

        var oversubscribed = LzxHuffman(size: 3)
        oversubscribed.lengths = [1, 1, 1]
        do {
            try oversubscribed.rebuild()
            expect(false, "超定的码长表应报错")
        } catch LzxError.corrupt {
            expect(true, "三个长度为 1 的码被拒绝")
        } catch {
            expect(false, "超定的码长表抛出了别的错误：\(error)")
        }
    }

    // MARK: - LZX streams

    /// The worked example of the published LZX description: one uncompressed block holding "abc".
    private static func testPublishedRawBlockExample() throws {
        let stream: [UInt8] = [
            0x00, 0x30, 0x30, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00,
            0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x61, 0x62, 0x63, 0x00
        ]
        let short = try LzxDecoder(stream: stream, windowBits: 15)
        try short.decode(from: 0, upTo: 3)
        expectEqual(short.output.bytes, Array("abc".utf8), "公布的未压缩块示例解出 abc")

        // Asking for a whole frame must not run on past the end of the stream.
        let whole = try LzxDecoder(stream: stream, windowBits: 15)
        try whole.decode(from: 0, upTo: LzxDecoder.frameSize)
        expectEqual(whole.output.bytes, Array("abc".utf8), "请求整帧时在流末尾停下，不多解一个字节")
    }

    /// "abc" followed by a match of 15 bytes at offset 3, coded by hand as a verbatim block.
    private static func testVerbatimBlock() throws {
        let s = LzxTestStream()
        s.write(0, 1)          // no x86 CALL translation
        s.write(1, 3)          // verbatim block
        s.write(18, 24)        // 18 bytes of output

        // Main tree, first part (the 256 literals): a, b, c get length 2, everything else 0.
        // A length is sent as (17 - difference) mod 17, so "2" is the difference 15 and "0" the difference 0.
        s.write(1, 4); s.write(0, 4 * 14); s.write(2, 4); s.write(0, 4); s.write(0, 4); s.write(2, 4); s.write(0, 4)
        // pretree: symbol 0 = "0", 15 = "10", 18 = "11" (18: a run of 20 + 5 bits zero lengths)
        s.write(0b11, 2); s.write(31, 5)     // 51 zeros
        s.write(0b11, 2); s.write(26, 5)     // 46 zeros -> 97
        s.write(0b10, 2); s.write(0b10, 2); s.write(0b10, 2)
        s.write(0b11, 2); s.write(31, 5)
        s.write(0b11, 2); s.write(31, 5)
        s.write(0b11, 2); s.write(31, 5)     // 153 zeros
        s.write(0, 1); s.write(0, 1); s.write(0, 1)   // 156

        // Main tree, second part (match symbols): only 256 + 8 * 4 + 7 is used, with length 2.
        // pretree: 0 = "00", 15 = "01", 17 = "10" (a run of 4 + 4 bits zeros), 18 = "11"
        s.write(2, 4); s.write(0, 4 * 14); s.write(2, 4); s.write(0, 4); s.write(2, 4); s.write(2, 4); s.write(0, 4)
        s.write(0b11, 2); s.write(19, 5)     // 39 zeros
        s.write(0b01, 2)
        for _ in 0..<4 { s.write(0b11, 2); s.write(31, 5) }   // 204 zeros
        s.write(0b10, 2); s.write(8, 4)      // 12 zeros -> 216

        // Length tree: symbol 0 = "0", symbol 6 = "1", the other 247 symbols unused.
        // pretree: 16 = "0" (difference for length 1), 0 = "10", 18 = "11"
        s.write(2, 4); s.write(0, 4 * 15); s.write(1, 4); s.write(0, 4); s.write(2, 4); s.write(0, 4)
        s.write(0, 1)                        // symbol 0 -> length 1
        for _ in 0..<5 { s.write(0b10, 2) }  // 5 zeros
        s.write(0, 1)                        // symbol 6 -> length 1
        for _ in 0..<4 { s.write(0b11, 2); s.write(31, 5) }   // 204 zeros
        s.write(0b11, 2); s.write(18, 5)     // 38 zeros -> 242

        s.write(0b00, 2)                     // 'a'
        s.write(0b01, 2)                     // 'b'
        s.write(0b10, 2)                     // 'c'
        s.write(0b11, 2)                     // match: slot 4, long length
        s.write(0b1, 1)                      // length symbol 6 -> 15 bytes
        s.write(0b1, 1)                      // slot 4 footer 1 -> offset 4 + 1 - 2 = 3

        let decoder = try LzxDecoder(stream: s.bytes, windowBits: 16)
        try decoder.decode(from: 0, upTo: 18)
        expectEqual(decoder.output.bytes, Array("abcabcabcabcabcabc".utf8), "手工编码的逐字块解出 abc 加 15 字节匹配")
    }

    // MARK: - A whole book

    private static let gb18030 = String.Encoding(
        rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue))
    )

    /// A small but complete CHM built here: directory, LZX control records, and a stream of two
    /// uncompressed blocks that holds a sitemap, a page and an "image" with CALL instructions in it.
    private static func testSyntheticBook(_ dir: URL) throws {
        let sitemap = """
        <html><head><meta http-equiv="Content-Type" content="text/html; charset=gb2312"></head><body>
        <UL>
        <LI><OBJECT type="text/sitemap"><param name="Name" value="前言"><param name="Local" value="pageA.html"></OBJECT>
        <LI><OBJECT type="text/sitemap"><param name="Name" value="接口 &amp; 协议"><param name="See Also" value="zzz"></OBJECT>
        <UL>
        <LI><OBJECT type="text/sitemap"><param name='Name' value='查询座席状态'><param name='Local' value='pageA.html#query'></OBJECT>
        </UL>
        <LI><OBJECT type="text/sitemap"><param name="Name" value="索引"><param name="Local" value="book.hhk"></OBJECT>
        </UL>
        </body></html>
        """
        let sitemapBytes = [UInt8](sitemap.data(using: Self.gb18030) ?? Data())
        let pageBytes = [UInt8]("<html><body>页面</body></html>".utf8)
        // The CALL translation looks at every 0xE8 byte. The text must not contain one, or it
        // would be "translated" too and the expectation below would no longer be hand-computable.
        expect(!sitemapBytes.contains(0xE8) && !pageBytes.contains(0xE8), "测试用的页面文本里没有 E8 字节")

        // The "image": 40 bytes with three CALL instructions. Only the first one is translated:
        // the second holds an address outside the file, the third sits in the last 10 bytes.
        var stored = (0..<40).map { UInt8(($0 * 7 + 3) & 0xFF) }
        // A page that sorts before the others by name: the book's start page by file name, not by contents.
        // It goes in front of the image so that the image (and its CALL instructions) end the stream.
        let firstByName = [UInt8]("<html><body>a</body></html>".utf8)
        // A page in GB2312 that says so, the way Chinese help books are written.
        let gbSource = "<html><head><meta http-equiv=\"Content-Type\" content=\"text/html; charset=gb2312\"></head><body><p>座席状态</p></body></html>"
        let gbBytes = [UInt8](gbSource.data(using: Self.gb18030) ?? Data())
        let pageAStart = sitemapBytes.count + pageBytes.count
        let imageStart = pageAStart + gbBytes.count + firstByName.count
        let call = imageStart + 2, outside = imageStart + 10, tail = imageStart + 32
        stored[call - imageStart] = 0xE8
        stored.replaceSubrange((call - imageStart + 1)...(call - imageStart + 4), with: Self.littleEndian(call + 5))
        stored[outside - imageStart] = 0xE8
        stored.replaceSubrange((outside - imageStart + 1)...(outside - imageStart + 4), with: Self.littleEndian(imageStart + 40 + 100))
        stored[tail - imageStart] = 0xE8
        stored.replaceSubrange((tail - imageStart + 1)...(tail - imageStart + 4), with: Self.littleEndian(7))
        var translated = stored
        translated.replaceSubrange((call - imageStart + 1)...(call - imageStart + 4), with: Self.littleEndian(5))

        let uncompressed = sitemapBytes + pageBytes + gbBytes + firstByName + stored
        let stream = LzxTestStream()
        stream.write(1, 1)                                    // x86 CALL translation is used
        stream.write(uncompressed.count >> 16, 16)
        stream.write(uncompressed.count & 0xFFFF, 16)
        // First block has an odd size, so one padding byte follows its data.
        stream.write(3, 3); stream.write(25, 24)
        stream.startRawData()
        stream.writeRaw([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] + Array(uncompressed[0..<25]) + [0])
        stream.write(3, 3); stream.write(uncompressed.count - 25, 24)
        stream.startRawData()
        stream.writeRaw([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] + Array(uncompressed[25...]))

        var control: [UInt8] = []
        control += Self.int32(6)                              // signature
        control += [UInt8]("LZXC".utf8)
        control += Self.int32(2)                              // version: sizes in units of 32 KiB
        control += Self.int32(1)                              // reset interval: one frame
        control += Self.int32(1)                              // window: 32 KiB
        control += Self.int32(1)                              // cache
        control += Self.int32(0)
        var table: [UInt8] = []
        table += Self.int32(2) + Self.int32(1) + Self.int32(8) + Self.int32(40)
        table += Self.int64(uncompressed.count) + Self.int64(stream.bytes.count) + Self.int64(LzxDecoder.frameSize)
        table += Self.int64(0)                                // where the one reset interval starts
        let content = stream.bytes

        let transform = "::DataSpace/Storage/MSCompressed/Transform/{7FC28940-9D31-11D0-9B27-00A0C91E9C7C}/InstanceData/ResetTable"
        let entries: [ChmSample.Entry] = [
            .init(transform, 0, control.count, table.count),
            .init("::DataSpace/Storage/MSCompressed/Content", 0, control.count + table.count, content.count),
            .init("::DataSpace/Storage/MSCompressed/ControlData", 0, 0, control.count),
            .init("/aaa.html", 1, sitemapBytes.count + pageBytes.count, firstByName.count),
            .init("/book.hhc", 1, 0, sitemapBytes.count),
            .init("/empty.css", 1, uncompressed.count, 0),
            .init("/gb.html", 1, pageAStart, gbBytes.count),
            .init("/img.png", 1, imageStart, stored.count),
            .init("/pageA.html", 1, sitemapBytes.count, pageBytes.count),
            .init("/sub/", 1, 0, 0),
            // Names are the book's own doing. These must not get anything written outside the export folder.
            .init("/../escape.txt", 1, sitemapBytes.count, 5),
            .init("/sub/../../nested/escape.txt", 1, sitemapBytes.count, 5)
        ]
        let sample = ChmSample.build(entries: entries, sectionZeroData: control + table + content)
        let url = dir.appendingPathComponent("sample.chm")
        try Data(sample.bytes).write(to: url)

        let book = try ChmFile(path: url.path)
        expectEqual(Set(book.fileNames), ["../escape.txt", "sub/../../nested/escape.txt", "aaa.html", "book.hhc", "empty.css", "gb.html", "img.png", "pageA.html"], "目录里的文件（不含文件夹和控制记录）")
        expectEqual(book.defaultTopic, "aaa.html", "没有目录时的起点：按文件名排在最前的页面")
        expectEqual(book.homeTopic(), "pageA.html", "打开书时落在目录的第一项，而不是文件名最靠前的页面")
        expect(book.contains("book.hhc") && book.contains("/IMG.PNG"), "查找不区分大小写，也不要求前导斜杠")
        expect(!book.contains("nope.html") && !book.contains("sub"), "找不到的文件和文件夹不算包含")

        expectEqual(try book.data(for: "pageA.html"), Data(pageBytes), "读出页面")
        expectEqual(try book.data(for: "/PAGEA.HTML"), Data(pageBytes), "路径大小写和斜杠不影响读取")
        expectEqual(try book.data(for: "img.png"), Data(translated), "E8 指令变换被还原：范围内的一条被改回，另两条原样")
        expectEqual(try book.data(for: "empty.css"), Data(), "零长度文件读出空数据")

        expectEqual(book.resolve("img.png", relativeTo: "pageA.html"), "img.png", "相对链接解析到书内文件")
        expectEqual(book.resolve("../img.png", relativeTo: "sub/x.html"), "img.png", "带上级目录的相对链接")
        expectEqual(book.resolve("/img.png#top", relativeTo: "pageA.html"), "img.png", "绝对链接忽略锚点")
        expectEqual(book.resolve("#query", relativeTo: "pageA.html"), "pageA.html", "纯锚点链接指回当前页")
        expectEqual(book.resolve("https://example.com/x", relativeTo: "pageA.html"), nil, "外部网址不是书内页面")
        expectEqual(book.resolve("missing.html", relativeTo: "pageA.html"), nil, "断链解析为空")
        expectError("notFound", "读不存在的页面报 notFound") { _ = try book.data(for: "missing.html") }
        expectError("notFound", "文件夹不能当文件读") { _ = try book.data(for: "sub") }

        let toc = try book.tableOfContents()
        expectEqual(toc.map(\.title), ["前言", "接口 & 协议", "索引"], "目录第一层的标题（GB2312 编码、实体已还原）")
        expectEqual(toc.map(\.path), ["pageA.html", "", "book.hhk"], "目录第一层链接")
        expectEqual(toc.count == 3 ? toc[1].children.map(\.path) : [], ["pageA.html#query"], "嵌套一层的目录项（单引号属性、缺少的闭合标签都不影响）")
        expectEqual(toc.count == 3 ? toc[1].children.map(\.title) : [], ["查询座席状态"], "嵌套一层的标题")
        expect(try book.text(for: "book.hhc").contains("查询座席状态"), "页面文本按声明的 GB2312 解码")
        expectEqual(ChmFile.mimeType(for: "a/b.HTML"), "text/html", "HTML 的 MIME 类型不带字符集，交给页面自己声明")
        expectEqual(ChmFile.mimeType(for: "x.png"), "image/png", "图片的 MIME 类型")
        expectEqual(ChmFile.mimeType(for: "x.unknown"), "application/octet-stream", "未知类型按二进制流处理")
        expect(ChmFile.isPage("a.htm") && !ChmFile.isPage("a.hhc"), "只有 html/htm/xhtml 算页面")

        // Export: the book as ordinary files, and nothing outside the folder it was sent to.
        expectEqual(ChmFile.exportDirectory(forBookAt: "/docs/ICD V300.chm", below: "/p"), "/p/ICD V300", "导出目录以书名命名，放在指定位置之下")
        let exportRoot = dir.appendingPathComponent("export", isDirectory: true)
        let exportDir = URL(fileURLWithPath: ChmFile.exportDirectory(forBookAt: "/docs/ICD V300.chm", below: exportRoot.path), isDirectory: true)
        let exported = try book.exportFiles(to: exportDir)
        func listing(_ url: URL) -> [String] {
            (try? FileManager.default.contentsOfDirectory(atPath: url.path))?.sorted() ?? []
        }
        expectEqual(exported, 8, "导出的文件数（文件夹和控制记录不算）；实际有：\(listing(exportDir))")
        expectEqual(try Data(contentsOf: exportDir.appendingPathComponent("pageA.html")), Data(pageBytes), "导出的页面与书里读出的一致")
        expectEqual(try Data(contentsOf: exportDir.appendingPathComponent("img.png")), Data(translated), "导出的图片是还原后的原始内容")
        expect(FileManager.default.fileExists(atPath: exportDir.appendingPathComponent("escape.txt").path)
            && FileManager.default.fileExists(atPath: exportDir.appendingPathComponent("nested").appendingPathComponent("escape.txt").path), "名字里带 .. 的条目被收进导出目录内；顶层有：\(listing(exportDir))")
        for outside in [exportRoot.appendingPathComponent("escape.txt"), dir.appendingPathComponent("escape.txt"),
                        dir.appendingPathComponent("nested"), dir.appendingPathComponent("sub"), exportRoot.appendingPathComponent("nested")] {
            expect(!FileManager.default.fileExists(atPath: outside.path), "带 .. 的条目没有写到导出目录之外：\(outside.lastPathComponent)")
        }
        expectEqual(try book.data(for: "gb.html"), Data(gbBytes), "阅读器读出的 GB2312 页面仍是书里的原始字节")
        let exportedGb = try Data(contentsOf: exportDir.appendingPathComponent("gb.html"))
        expectEqual(exportedGb, Data(gbSource.replacingOccurrences(of: "gb2312", with: "utf-8").utf8),
                    "导出的 GB2312 页面转成 UTF-8，页面里的字符集声明同步改写")
        expect(String(data: exportedGb, encoding: .utf8)?.contains("座席状态") == true, "转码后的中文完好")
        expectEqual(try Data(contentsOf: exportDir.appendingPathComponent("pageA.html")), Data(pageBytes), "本来就是 UTF-8 的页面原样导出")
        expectError("exportFailed", "导出到已经有内容的文件夹被拒绝") { _ = try book.exportFiles(to: exportDir) }

        // A folder that holds a file of the same name: refuse, and leave what is there untouched.
        let occupied = dir.appendingPathComponent("occupied", isDirectory: true)
        try FileManager.default.createDirectory(at: occupied, withIntermediateDirectories: true)
        try Data("不要动我".utf8).write(to: occupied.appendingPathComponent("pageA.html"))
        expectError("exportFailed", "目标文件夹里已有同名文件时拒绝导出") { _ = try book.exportFiles(to: occupied) }
        expectEqual(try Data(contentsOf: occupied.appendingPathComponent("pageA.html")), Data("不要动我".utf8), "已有的文件没有被覆盖")
        expectEqual(try FileManager.default.contentsOfDirectory(atPath: occupied.path).count, 1, "拒绝之后文件夹里没有多出任何文件")

        // Reading is forward-only: going back to the first file after the last one still gives the same bytes.
        expectEqual(try book.data(for: "book.hhc"), Data(sitemapBytes), "读到末尾之后再回头读第一个文件")
        expectEqual(try book.tableOfContents().count, 3, "目录只解析一次")
    }

    private static func littleEndian(_ value: Int) -> [UInt8] {
        [UInt8(value & 0xFF), UInt8((value >> 8) & 0xFF), UInt8((value >> 16) & 0xFF), UInt8((value >> 24) & 0xFF)]
    }

    private static func int32(_ value: Int) -> [UInt8] { littleEndian(value) }

    private static func int64(_ value: Int) -> [UInt8] { littleEndian(value) + littleEndian(0) }

    // MARK: - Files that must be refused

    private static func testRejectedFiles(_ dir: URL) throws {
        let file = dir.appendingPathComponent("broken.chm")
        func write(_ bytes: [UInt8]) throws { try Data(bytes).write(to: file) }

        try write(Array("这根本不是 CHM".utf8))
        expectError("notChm", "随便一段文字不是 CHM") { _ = try ChmFile(path: file.path) }
        try write([])
        expectError("notChm", "空文件") { _ = try ChmFile(path: file.path) }
        try write(Array("ITSF".utf8) + [3, 0, 0, 0])
        expectError("notChm", "连一个完整的文件头都不到") { _ = try ChmFile(path: file.path) }
        try write(Array(Self.makeSampleBook().bytes.prefix(0x60)))
        expectError("corrupt", "只有文件头、没有目录") { _ = try ChmFile(path: file.path) }

        // The same book as above, damaged in one place each time: every damage must be reported, never guessed past.
        let (whole, controlAt) = Self.makeSampleBook()
        var bytes = whole
        bytes.replaceSubrange(4..<8, with: Self.int32(2))
        try write(bytes)
        expectError("unsupported", "不支持的目录版本 2 被明确拒绝") { _ = try ChmFile(path: file.path) }

        bytes = whole
        bytes[0x78] = 0
        try write(bytes)
        expectError("corrupt", "目录头标识损坏") { _ = try ChmFile(path: file.path) }

        bytes = whole
        bytes[controlAt + 4] = UInt8(ascii: "X")
        try write(bytes)
        expectError("unsupported", "压缩方式不是 LZX") { _ = try ChmFile(path: file.path) }

        try write(Array(whole.prefix(0x100)))
        expectError("corrupt", "文件被截断在目录之前") { _ = try ChmFile(path: file.path) }

        // A missing page is the caller's mistake to know about, not a broken book.
        try write(whole)
        let book = try ChmFile(path: file.path)
        expectError("notFound", "读不存在的文件") { _ = try book.data(for: "nope.html") }
    }

    /// The book of `testSyntheticBook`, plus the file offset of its LZX control record.
    private static func makeSampleBook() -> (bytes: [UInt8], controlAt: Int) {
        var control: [UInt8] = []
        control += Self.int32(6)                              // signature
        control += [UInt8]("LZXC".utf8)
        control += Self.int32(2)                              // version: sizes in units of 32 KiB
        control += Self.int32(1)                              // reset interval: one frame
        control += Self.int32(1)                              // window: 32 KiB
        control += Self.int32(1)                              // cache
        control += Self.int32(0)
        var table: [UInt8] = []
        table += Self.int32(2) + Self.int32(1) + Self.int32(8) + Self.int32(40)
        table += Self.int64(4) + Self.int64(2) + Self.int64(LzxDecoder.frameSize)
        table += Self.int64(0)                                // where the one reset interval starts
        let entries: [ChmSample.Entry] = [
            .init("::DataSpace/Storage/MSCompressed/Transform/{7FC28940-9D31-11D0-9B27-00A0C91E9C7C}/InstanceData/ResetTable", 0, control.count, table.count),
            .init("::DataSpace/Storage/MSCompressed/Content", 0, control.count + table.count, 2),
            .init("::DataSpace/Storage/MSCompressed/ControlData", 0, 0, control.count)
        ]
        let built = ChmSample.build(entries: entries, sectionZeroData: control + table + [0, 0])
        return (built.bytes, built.sectionZeroAt)
    }

    // MARK: - A real book, when one is provided

    private static func testRealBookIfGiven() throws {
        let env = ProcessInfo.processInfo.environment
        guard let sample = env["CHM_SAMPLE"], !sample.isEmpty else {
            print("（未设置 CHM_SAMPLE，跳过真实文档对拍）")
            return
        }
        let goldenDir = env["CHM_GOLDEN_DIR"] ?? ""
        let started = Date()
        let book = try ChmFile(path: sample)
        let names = book.fileNames
        var total = 0
        var forward: [String: Data] = [:]
        var mismatches = 0
        for name in names {
            let data = try book.data(for: name)
            forward[name] = data
            total += data.count
            if !goldenDir.isEmpty {
                let reference = try Data(contentsOf: URL(fileURLWithPath: goldenDir).appendingPathComponent(name))
                if reference != data { mismatches += 1 }
            }
        }
        let forwardMs = Date().timeIntervalSince(started) * 1000
        var backwards = 0
        for name in names.reversed() {
            if try book.data(for: name) != forward[name] { backwards += 1 }
        }
        let toc = try book.tableOfContents()
        func count(_ nodes: [ChmFile.TocNode]) -> Int { nodes.reduce(0) { $0 + 1 + count($1.children) } }
        print(String(format: "真实文档：%d 个文件、%d 字节，顺序解出 %.1f ms；目录 %d 项；参照不一致 %d，倒序回读不一致 %d",
                     names.count, total, forwardMs, count(toc), mismatches, backwards))
        expect(total > 0, "真实文档解出了内容")
        expectEqual(mismatches, 0, "每个文件都与参照解包结果逐字节一致")
        expectEqual(backwards, 0, "倒序回读与顺序读出的内容一致")
    }
}

// MARK: - Helpers that build test input

/// Writes an LZX bit stream: 16-bit little-endian words, most significant bit first.
private final class LzxTestStream {
    private var out: [UInt8] = []
    private var word: UInt16 = 0
    private var used = 0

    var bytes: [UInt8] {
        finishWord()
        return out
    }

    func write(_ value: Int, _ bits: Int) {
        for i in stride(from: bits - 1, through: 0, by: -1) {
            word = (word << 1) | UInt16((value >> i) & 1)
            used += 1
            if used == 16 { finishWord() }
        }
    }

    /// Pads with 1...16 zero bits so that what follows starts on a word boundary.
    func startRawData() {
        write(0, 16 - used)
    }

    func writeRaw(_ raw: [UInt8]) {
        finishWord()
        out += raw
    }

    private func finishWord() {
        guard used != 0 else { return }
        word <<= UInt16(16 - used)
        out += [UInt8(word & 0xFF), UInt8(word >> 8)]
        word = 0
        used = 0
    }
}

/// Lays out a CHM file the way a help compiler does, with the directory entries it is given.
private enum ChmSample {
    struct Entry {
        let name: String
        let section: Int
        let offset: Int
        let length: Int

        init(_ name: String, _ section: Int, _ offset: Int, _ length: Int) {
            self.name = name
            self.section = section
            self.offset = offset
            self.length = length
        }
    }

    static func build(entries: [Entry], sectionZeroData: [UInt8]) -> (bytes: [UInt8], sectionZeroAt: Int) {
        let directoryStart = 0x78
        let chunkSize = 0x1000
        let directoryLength = 0x54 + chunkSize
        let encoded = entries.enumerated().map { index, entry -> [UInt8] in
            var record: [UInt8] = [UInt8(entry.name.utf8.count)]
            record += Array(entry.name.utf8)
            record.append(UInt8(entry.section))
            record += varint(entry.offset)
            record += varint(entry.length)
            return record
        }
        var chunk: [UInt8] = []
        chunk += Array("PMGL".utf8)
        chunk += int32(0)                                     // size of the quickref area, filled in below
        chunk += int32(0)                                     // free space
        chunk += int32(0xFFFFFFFF)                            // no previous chunk
        chunk += int32(0xFFFFFFFF)                            // no next chunk
        var offsets: [Int] = []
        for record in encoded {
            offsets.append(chunk.count)
            chunk += record
        }
        let endOfEntries = chunk.count
        // The quickref area lists, from the end of the chunk backwards, where every entry starts.
        var quickref: [UInt8] = []
        quickref += int16(endOfEntries)
        for offset in offsets.reversed() { quickref += int16(offset) }
        chunk += [UInt8](repeating: 0, count: chunkSize - chunk.count - quickref.count)
        chunk += quickref
        for (i, b) in int32(quickref.count).enumerated() { chunk[4 + i] = b }

        var header = [UInt8](repeating: 0, count: 0x78)
        header.replaceSubrange(0..<4, with: Array("ITSF".utf8))
        header.replaceSubrange(4..<8, with: int32(3))         // version 3
        header.replaceSubrange(8..<12, with: int32(0x60))
        header[12] = 1
        header.replaceSubrange(0x14..<0x18, with: int32(0x0804))
        header.replaceSubrange(0x38..<0x40, with: int64(0x60))
        header.replaceSubrange(0x40..<0x48, with: int64(0x18))
        header.replaceSubrange(0x48..<0x50, with: int64(directoryStart))
        header.replaceSubrange(0x50..<0x58, with: int64(directoryLength))
        header.replaceSubrange(0x60..<0x68, with: int64(0x18))

        var itsp = [UInt8](repeating: 0, count: 0x54)
        itsp.replaceSubrange(0..<4, with: Array("ITSP".utf8))
        itsp.replaceSubrange(4..<8, with: int32(1))
        itsp.replaceSubrange(8..<12, with: int32(0x54))
        itsp.replaceSubrange(12..<16, with: int32(10))
        itsp.replaceSubrange(0x10..<0x14, with: int32(chunkSize))
        itsp.replaceSubrange(0x14..<0x18, with: int32(1))    // depth
        itsp.replaceSubrange(0x18..<0x1C, with: int32(0))    // root chunk
        itsp.replaceSubrange(0x1C..<0x20, with: int32(1))    // number of chunks

        return (header + itsp + chunk + sectionZeroData, header.count + itsp.count + chunk.count)
    }

    private static func varint(_ value: Int) -> [UInt8] {
        var groups = [value & 0x7F]
        var rest = value >> 7
        while rest > 0 {
            groups.insert(0x80 | (rest & 0x7F), at: 0)
            rest >>= 7
        }
        return groups.map(UInt8.init)
    }

    private static func int16(_ value: Int) -> [UInt8] { [UInt8(value & 0xFF), UInt8((value >> 8) & 0xFF)] }

    private static func int32(_ value: Int) -> [UInt8] {
        [UInt8(value & 0xFF), UInt8((value >> 8) & 0xFF), UInt8((value >> 16) & 0xFF), UInt8((value >> 24) & 0xFF)]
    }

    private static func int64(_ value: Int) -> [UInt8] { int32(value) + int32(0) }
}
