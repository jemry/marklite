import Foundation

/// Errors reported when opening or reading a CHM (compiled HTML Help) file.
enum ChmError: Error, LocalizedError {
    case notChm
    case unsupported(String)
    case corrupt(String)
    case notFound(String)
    case exportFailed(String)

    var errorDescription: String? {
        switch self {
        case .notChm:
            return "不是有效的 CHM 文件（缺少 ITSF 标识）"
        case .unsupported(let why):
            return "暂不支持该 CHM 文件：\(why)"
        case .corrupt(let why):
            return "CHM 文件已损坏或格式异常：\(why)"
        case .notFound(let name):
            return "CHM 内找不到：\(name)"
        case .exportFailed(let why):
            return "导出失败：\(why)"
        }
    }
}

/// A CHM (compiled HTML Help) file, opened read-only.
///
/// A CHM is a directory of named entries. Small control records live uncompressed in section 0;
/// the help pages live in section 1, which is one LZX stream that all of them share. Pages are
/// decoded on demand and strictly forward from the nearest reset entry, so opening a page does
/// not unpack the whole book, and whatever was decoded once stays available for later pages.
final class ChmFile {
    struct Entry {
        let name: String
        let section: Int
        let offset: Int
        let length: Int
    }

    /// One row of the table of contents. `path` is empty for a row that only groups others.
    struct TocNode {
        var title: String
        var path: String
        var children: [TocNode]
    }

    /// Decoded output is kept up to this size; beyond it only the LZX window is carried along.
    static let cacheLimit = 64 << 20
    /// Upper bound for a single entry allocation to guard against crafted zip-bomb lengths.
    static let maxEntrySize = 256 << 20

    let filePath: String
    private let bytes: [UInt8]
    private let lock = NSLock()
    private var entries: [Entry] = []
    private var index: [String: Int] = [:]
    private var toc: [TocNode]?
    private var lzx: LzxDecoder?
    private var resetTable: [Int] = []
    private var blockSize = LzxDecoder.frameSize
    private var sectionDataStart = 0
    private(set) var defaultTopic = ""

    init(path: String) throws {
        filePath = path
        bytes = [UInt8](try Data(contentsOf: URL(fileURLWithPath: path), options: .mappedIfSafe))
        guard bytes.count >= 0x60, bytes[0] == 0x49, bytes[1] == 0x54, bytes[2] == 0x53, bytes[3] == 0x46 else {
            throw ChmError.notChm
        }
        let version = readInt32(4)
        // Version 2 files have a different header layout; every current help compiler writes version 3.
        guard version == 3 else { throw ChmError.unsupported("目录版本 \(version)，目前只支持版本 3") }
        let directoryStart = readInt64(0x48)
        let directoryLength = readInt64(0x50)
        let (directoryEnd, dirOverflow) = directoryStart.addingReportingOverflow(directoryLength)
        guard directoryStart > 0, directoryLength > 0, !dirOverflow, directoryEnd <= bytes.count else {
            throw ChmError.corrupt("目录位置越界")
        }
        sectionDataStart = directoryEnd
        try readDirectory(start: directoryStart, length: directoryLength)
        guard !entries.isEmpty else { throw ChmError.corrupt("目录为空") }
        try setupCompression()
        defaultTopic = pickDefaultTopic()
    }

    // MARK: - Reading

    /// Names of all files in the book, without the leading slash.
    var fileNames: [String] {
        lock.lock()
        defer { lock.unlock() }
        return entries.filter { !$0.name.isEmpty && !$0.name.hasSuffix("/") && !$0.name.hasPrefix("::DataSpace") }.map(\.name)
    }

    /// Whether the book contains a file at `name` (case-insensitive, leading slash optional).
    func contains(_ name: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return lookup(name) != nil
    }

    /// Contents of one file of the book.
    func data(for name: String) throws -> Data {
        lock.lock()
        defer { lock.unlock() }
        guard let entry = lookup(name) else { throw ChmError.notFound(name) }
        return try data(for: entry)
    }

    /// Contents of one file as text, decoded from the charset the page declares.
    func text(for name: String) throws -> String {
        let raw = try data(for: name)
        return ChmFile.decodedText(raw)
    }

    /// The table of contents, read from the book's `.hhc` sitemap. Empty when the book has none.
    func tableOfContents() throws -> [TocNode] {
        lock.lock()
        defer { lock.unlock() }
        if let toc { return toc }
        var result: [TocNode] = []
        for entry in entries where entry.name.lowercased().hasSuffix(".hhc") && entry.length > 0 {
            let content = try data(for: entry)
            result = ChmFile.parseSitemap(ChmFile.decodedText(content))
            if !result.isEmpty { break }
        }
        toc = result
        return result
    }

    /// Serves one file for a web view: its bytes and MIME type.
    func response(for name: String) throws -> (Data, String) {
        let body = try data(for: name)
        return (body, ChmFile.mimeType(for: name))
    }

    /// The folder an exported book goes into below `root`: named after the book file.
    static func exportDirectory(forBookAt path: String, below root: String) -> String {
        let name = (path as NSString).lastPathComponent
        let stem = (name as NSString).deletingPathExtension
        return URL(fileURLWithPath: root, isDirectory: true).appendingPathComponent(stem.isEmpty ? name : stem, isDirectory: true).path
    }

    /// Writes every file of the book under `directory` as ordinary files, keeping the folder
    /// structure of the book. Pages that declare a non-UTF-8 charset come out as UTF-8 (see
    /// `exportedBytes`); every other file is written byte for byte. Nothing on disk is
    /// overwritten: the directory must be new or empty. Returns the number of files written.
    func exportFiles(to directory: URL) throws -> Int {
        lock.lock()
        defer { lock.unlock() }
        let fm = FileManager.default
        var planned: [(entry: Entry, url: URL)] = []
        var seen = Set<String>()
        for entry in entries {
            guard !entry.name.isEmpty,
                  !entry.name.hasSuffix("/"),
                  !entry.name.hasSuffix("\\"),
                  !entry.name.hasPrefix("::DataSpace") else { continue }
            // A name is the book's own doing and may not be trusted. Resolve it like a path, but
            // never let it climb out: ".." at the root goes nowhere.
            var parts: [String] = []
            let normalizedName = entry.name.replacingOccurrences(of: "\\", with: "/")
            for part in normalizedName.split(separator: "/") where part != "." {
                if part == ".." {
                    if !parts.isEmpty { parts.removeLast() }
                } else {
                    parts.append(String(part))
                }
            }
            guard !parts.isEmpty else { continue }
            let relative = parts.joined(separator: "/")
            // APFS is case-insensitive: two names that differ only in case would overwrite each other.
            guard seen.insert(relative.lowercased()).inserted else { continue }
            // One component at a time: a slash handed over as part of a name would be escaped, not treated as a folder.
            var url = directory
            for part in parts { url.appendPathComponent(String(part), isDirectory: false) }
            planned.append((entry, url))
        }
        // Files sit one after another in the compressed stream: going in order reads it once, forwards.
        planned.sort { ($0.entry.section, $0.entry.offset) < ($1.entry.section, $1.entry.offset) }

        let existed = fm.fileExists(atPath: directory.path)
        if existed {
            var isDirectory: ObjCBool = false
            let isFolder = fm.fileExists(atPath: directory.path, isDirectory: &isDirectory) && isDirectory.boolValue
            let empty = ((try? fm.contentsOfDirectory(atPath: directory.path)) ?? ["?"]).isEmpty
            guard isFolder, empty else {
                throw ChmError.exportFailed("「\(directory.path)」已存在且不是空文件夹，没有写入任何文件")
            }
        }
        var written: [URL] = []
        do {
            for (entry, url) in planned {
                try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                var bytes = try data(for: entry)
                if ChmFile.isEditableText(entry.name) { bytes = ChmFile.exportedBytes(of: bytes) }
                try bytes.write(to: url, options: .withoutOverwriting)
                written.append(url)
            }
        } catch {
            // Leave nothing half done behind: only remove what this call created itself.
            for url in written { try? fm.removeItem(at: url) }
            if !existed { try? fm.removeItem(at: directory) }
            throw error
        }
        return written.count
    }

    // MARK: - Directory

    private func readDirectory(start: Int, length: Int) throws {
        guard start + 0x14 <= bytes.count,
              bytes[start] == 0x49, bytes[start + 1] == 0x54,
              bytes[start + 2] == 0x53, bytes[start + 3] == 0x50 else {
            throw ChmError.corrupt("目录头不是 ITSP")
        }
        let headerLength = readInt32(start + 8)
        let chunkSize = readInt32(start + 0x10)
        guard headerLength >= 0x14, headerLength < length, chunkSize >= 0x14 else {
            throw ChmError.corrupt("目录块大小无效")
        }
        let directoryEnd = start + length
        var at = start + headerLength
        while at + 0x14 <= directoryEnd {
            let isLeaf = bytes[at] == 0x50 && bytes[at + 1] == 0x4D && bytes[at + 2] == 0x47 && bytes[at + 3] == 0x4C
            let isBranch = bytes[at] == 0x50 && bytes[at + 1] == 0x4D && bytes[at + 2] == 0x47 && bytes[at + 3] == 0x49
            guard isLeaf || isBranch else { break }
            let (rawChunkEnd, chunkOverflow) = at.addingReportingOverflow(chunkSize)
            let chunkEnd = chunkOverflow ? directoryEnd : min(rawChunkEnd, directoryEnd)
            let chunkLen = chunkEnd - at
            if isLeaf {
                // The quickref area at the end of a chunk holds an index into the entries before it.
                let quickref = readInt32(at + 4)
                guard quickref >= 0, quickref <= chunkLen - 0x14 else {
                    throw ChmError.corrupt("目录块索引区大小无效")
                }
                var cursor = at + 0x14
                let end = chunkEnd - quickref
                while cursor < end {
                    let (nameLength, afterNameLen) = try readVarint(cursor, limit: end)
                    guard nameLength > 0 else { break }
                    let (nameEnd, nameOverflow) = afterNameLen.addingReportingOverflow(nameLength)
                    guard !nameOverflow, nameEnd <= end else {
                        throw ChmError.corrupt("目录条目名称越界")
                    }
                    let rawName = Array(bytes[afterNameLen..<nameEnd])
                    let (section, afterSection) = try readVarint(nameEnd, limit: end)
                    let (offset, afterOffset) = try readVarint(afterSection, limit: end)
                    let (size, afterSize) = try readVarint(afterOffset, limit: end)
                    guard section >= 0, size >= 0, offset >= 0 else { throw ChmError.corrupt("目录条目无效") }
                    cursor = afterSize
                    let name = ChmFile.decodeName(rawName)
                    guard !name.isEmpty else { continue }
                    let stripped = name.hasPrefix("/") ? String(name.dropFirst()) : name
                    let entry = Entry(name: stripped, section: section, offset: offset, length: size)
                    let key = stripped.replacingOccurrences(of: "\\", with: "/").lowercased()
                    if let previous = index[key] { entries[previous] = entry }
                    else {
                        index[key] = entries.count
                        entries.append(entry)
                    }
                }
            }
            if chunkOverflow { break }
            at = rawChunkEnd
        }
    }

    /// Reads a variable-length integer: 7 bits per byte, most significant group first,
    /// the top bit set on every byte but the last.
    private func readVarint(_ at: Int, limit: Int) throws -> (Int, Int) {
        var value = 0
        var cursor = at
        var count = 0
        while cursor < limit {
            let byte = Int(bytes[cursor])
            cursor += 1
            count += 1
            // 9 * 7 = 63 bits, the exact non-negative range of a 64-bit signed Int.
            if count > 9 || value > (Int.max >> 7) {
                throw ChmError.corrupt("目录变长整数溢出")
            }
            value = (value << 7) | (byte & 0x7F)
            if byte & 0x80 == 0 { return (value, cursor) }
        }
        throw ChmError.corrupt("目录变长整数被截断")
    }

    private func readInt32(_ at: Int) -> Int { ChmFile.int32(bytes, at) }

    private func readInt64(_ at: Int) -> Int { ChmFile.int64(bytes, at) }

    /// Little-endian integers out of a byte array; out-of-range reads give 0.
    static func int32(_ bytes: [UInt8], _ at: Int) -> Int {
        guard at >= 0, at + 4 <= bytes.count else { return 0 }
        return Int(bytes[at]) | (Int(bytes[at + 1]) << 8) | (Int(bytes[at + 2]) << 16) | (Int(bytes[at + 3]) << 24)
    }

    static func int64(_ bytes: [UInt8], _ at: Int) -> Int {
        guard at >= 0, at + 8 <= bytes.count else { return 0 }
        return int32(bytes, at) | (int32(bytes, at + 4) << 32)
    }

    // MARK: - Compression

    private func setupCompression() throws {
        guard let content = lookup("::DataSpace/Storage/MSCompressed/Content") else {
            // No compressed section: every file sits in section 0 and is read straight from disk.
            guard entries.allSatisfy({ $0.section == 0 || $0.length == 0 }) else {
                throw ChmError.corrupt("缺少压缩内容段")
            }
            return
        }
        guard let control = lookup("::DataSpace/Storage/MSCompressed/ControlData"),
              let controlBytes = try? sectionZeroData(control) else {
            throw ChmError.corrupt("缺少 LZX 控制信息")
        }
        let c = [UInt8](controlBytes)
        // [signature 6]["LZXC"][version][reset interval][window][cache size]
        guard c.count >= 24, c[4] == 0x4C, c[5] == 0x5A, c[6] == 0x58, c[7] == 0x43 else {
            throw ChmError.unsupported("压缩方式不是 LZX")
        }
        let version = ChmFile.int32(c, 8)
        // Version 1 stores the window and the reset interval in bytes; version 2 in units of 32 KiB.
        let unit = version >= 2 ? LzxDecoder.frameSize : 1
        let (rawWindow, windowOverflow) = ChmFile.int32(c, 16).multipliedReportingOverflow(by: unit)
        let (rawInterval, intervalOverflow) = ChmFile.int32(c, 12).multipliedReportingOverflow(by: unit)
        guard !windowOverflow, rawWindow > 0, rawWindow.nonzeroBitCount == 1 else {
            throw ChmError.corrupt("LZX 窗口大小无效")
        }
        guard !intervalOverflow, rawInterval >= 0 else {
            throw ChmError.corrupt("LZX 重置间隔无效")
        }
        let windowBits = rawWindow.trailingZeroBitCount

        guard let tableEntry = entries.first(where: {
            $0.section == 0 && $0.name.hasSuffix("/InstanceData/ResetTable") && $0.length > 0
        }), let tableBytes = try? sectionZeroData(tableEntry) else {
            throw ChmError.corrupt("缺少 LZX 重置表")
        }
        let t = [UInt8](tableBytes)
        guard t.count >= 40 else { throw ChmError.corrupt("LZX 重置表过短") }
        let count = ChmFile.int32(t, 4)
        let width = ChmFile.int32(t, 8)
        let storedSize = ChmFile.int64(t, 16)
        let storedBlock = ChmFile.int64(t, 32)
        guard count > 0, count < 1 << 21, width == 4 || width == 8, storedSize >= 0, storedBlock >= 0 else {
            throw ChmError.corrupt("LZX 重置表头无效")
        }
        let (tableBytesNeeded, tableMulOverflow) = count.multipliedReportingOverflow(by: width)
        let (tableEndOffset, tableAddOverflow) = 40.addingReportingOverflow(tableBytesNeeded)
        guard !tableMulOverflow, !tableAddOverflow, t.count >= tableEndOffset else {
            throw ChmError.corrupt("LZX 重置表头无效")
        }
        var table: [Int] = []
        table.reserveCapacity(count)
        for i in 0..<count {
            let at = 40 + i * width
            table.append(width == 8 ? ChmFile.int64(t, at) : ChmFile.int32(t, at))
        }
        guard table[0] == 0, table.allSatisfy({ $0 >= 0 }), zip(table, table.dropFirst()).allSatisfy({ $0 <= $1 }) else {
            throw ChmError.corrupt("LZX 重置表条目不是递增的")
        }
        let (streamStart, ssOverflow) = sectionDataStart.addingReportingOverflow(content.offset)
        let (streamEndRaw, seOverflow) = streamStart.addingReportingOverflow(content.length)
        guard !ssOverflow, !seOverflow, streamStart >= 0, streamStart <= bytes.count else {
            throw ChmError.corrupt("LZX 数据位置越界")
        }
        let streamEnd = min(streamEndRaw, bytes.count)
        guard streamStart < streamEnd else { throw ChmError.corrupt("LZX 数据位置越界") }
        resetTable = table
        let candidateBlock = storedBlock > 0 ? storedBlock : LzxDecoder.frameSize
        guard candidateBlock > 0, candidateBlock % LzxDecoder.frameSize == 0 else {
            throw ChmError.corrupt("LZX 帧块大小无效：\(candidateBlock)")
        }
        blockSize = candidateBlock
        // The reset table has one entry per frame, but the decoder state only restarts
        // every `resetInterval` frames (the help compiler uses 2).
        let interval = rawInterval > 0 ? rawInterval : blockSize
        guard interval > 0, interval % blockSize == 0 else { throw ChmError.corrupt("LZX 重置间隔无效：\(interval)") }
        resetInterval = interval
        if storedSize > 0 {
            hasStoredStreamSize = true
            streamSize = storedSize
        } else {
            hasStoredStreamSize = false
            var inferredSize = 0
            for entry in entries where entry.section == 1 {
                let (end, ov) = entry.offset.addingReportingOverflow(entry.length)
                guard !ov, end >= 0 else { throw ChmError.corrupt("压缩流条目偏移溢出：\(entry.name)") }
                if end > inferredSize { inferredSize = end }
            }
            streamSize = inferredSize
        }
        do {
            lzx = try LzxDecoder(stream: Array(bytes[streamStart..<streamEnd]), windowBits: windowBits)
        } catch let error as LzxError {
            throw ChmError.unsupported("不支持的 LZX 参数：\(error)")
        }
    }

    private var streamSize = 0
    private var hasStoredStreamSize = false
    /// Bytes of uncompressed output between two reset points (an integer number of frames).
    private var resetInterval = 0

    private func sectionZeroData(_ entry: Entry) throws -> Data {
        guard entry.offset >= 0, entry.length >= 0, entry.length <= ChmFile.maxEntrySize else {
            throw ChmError.corrupt("数据段大小无效：\(entry.name)")
        }
        let (start, startOverflow) = sectionDataStart.addingReportingOverflow(entry.offset)
        let (end, endOverflow) = start.addingReportingOverflow(entry.length)
        guard !startOverflow, !endOverflow, start >= 0, end <= bytes.count else {
            throw ChmError.corrupt("数据段越界：\(entry.name)")
        }
        return Data(bytes[start..<end])
    }

    private func data(for entry: Entry) throws -> Data {
        guard entry.offset >= 0, entry.length >= 0, entry.length <= ChmFile.maxEntrySize else {
            throw ChmError.corrupt("条目大小无效：\(entry.name)")
        }
        let (entryEnd, endOverflow) = entry.offset.addingReportingOverflow(entry.length)
        guard !endOverflow else {
            throw ChmError.corrupt("条目偏移溢出：\(entry.name)")
        }
        if entry.section == 0 { return try sectionZeroData(entry) }
        guard entry.section == 1, let lzx else { throw ChmError.corrupt("条目所在段无效：\(entry.name)") }
        if hasStoredStreamSize {
            guard entryEnd <= streamSize else {
                throw ChmError.corrupt("条目超出压缩流范围：\(entry.name)")
            }
        }
        if entry.length == 0 { return Data() }
        // Callers only deal in ChmError: a broken LZX stream is one way for a book to be broken.
        do {
            try decode(from: entry.offset, through: entryEnd)
        } catch let error as LzxError {
            lzx.output.reset()
            if case .endOfStream = error { throw ChmError.corrupt("压缩数据不完整：\(entry.name)") }
            throw ChmError.corrupt((error as? LocalizedError)?.errorDescription ?? "LZX 解压失败：\(entry.name)")
        } catch {
            lzx.output.reset()
            throw error
        }
        guard lzx.output.endPosition >= entryEnd else {
            lzx.output.reset()
            throw ChmError.corrupt("压缩数据不完整：\(entry.name)")
        }
        guard entry.offset >= lzx.output.base else {
            lzx.output.reset()
            throw ChmError.corrupt("压缩数据缓存不足：\(entry.name)")
        }
        var out = [UInt8](repeating: 0, count: entry.length)
        out.withUnsafeMutableBufferPointer { buffer in
            lzx.output.copy(into: buffer, at: 0, from: entry.offset, length: entry.length)
        }
        if lzx.output.endPosition != streamSize
            && (lzx.output.endPosition % blockSize != 0 || lzx.output.endPosition % resetInterval != 0) {
            lzx.output.reset()
        } else if lzx.output.count > ChmFile.cacheLimit {
            lzx.output.discardFront(keeping: lzx.windowSize)
        }
        return Data(out)
    }

    /// Decodes the LZX stream forward until `end` of the uncompressed stream is available.
    private func decode(from start: Int, through end: Int) throws {
        guard let lzx else { return }
        // Decoding only goes forward. A page that starts before the cached range can only be
        // served by reading the stream again from its first reset entry.
        if start < lzx.output.base { lzx.output.reset() }
        if lzx.output.endPosition < end && lzx.output.endPosition != streamSize
            && (lzx.output.endPosition % blockSize != 0 || lzx.output.endPosition % resetInterval != 0) {
            lzx.output.reset()
        }
        while lzx.output.endPosition < end {
            let before = lzx.output.endPosition
            let framesPerEntry = blockSize / LzxDecoder.frameSize
            let blocksPerInterval = resetInterval / blockSize
            guard framesPerEntry > 0, blocksPerInterval > 0 else { break }
            let entryIndex = (before / blockSize) / blocksPerInterval * blocksPerInterval
            guard entryIndex < resetTable.count else { break }
            let (entryByteStart, mulOverflow) = entryIndex.multipliedReportingOverflow(by: blockSize)
            guard !mulOverflow, entryByteStart == before else {
                lzx.output.reset()
                throw ChmError.corrupt("LZX 解压位置未对齐")
            }
            let resetOffset = resetTable[entryIndex]
            guard resetOffset >= 0, resetOffset < lzx.streamLength, (resetOffset & 1) == 0 else {
                lzx.output.reset()
                throw ChmError.corrupt("LZX 重置表偏移无效")
            }
            let (intervalEnd, addOverflow) = entryByteStart.addingReportingOverflow(resetInterval)
            let limit = addOverflow ? streamSize : min(intervalEnd, streamSize)
            do {
                try lzx.decode(from: resetOffset, upTo: limit)
            } catch {
                lzx.output.reset()
                throw error
            }
            if lzx.output.endPosition == before || lzx.output.endPosition < limit { break }
        }
        if lzx.output.count > ChmFile.cacheLimit {
            let keep = max(lzx.windowSize, lzx.output.endPosition - start)
            lzx.output.discardFront(keeping: keep)
        }
    }

    // MARK: - Lookup

    private func lookup(_ name: String) -> Entry? {
        guard let position = index[normalized(name).lowercased()] else { return nil }
        return entries[position]
    }

    /// Resolves a link target as a browser would: relative to the page it is on.
    func resolve(_ target: String, relativeTo page: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        let rawFilePart = target.range(of: "#").map { String(target[..<$0.lowerBound]) } ?? target
        let filePart = rawFilePart.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "\\", with: "/")
        let normalizedPage = page.replacingOccurrences(of: "\\", with: "/")
        guard !filePart.isEmpty else { return lookup(normalizedPage)?.name }
        guard !filePart.contains("://"), !filePart.lowercased().hasPrefix("mailto:") else { return nil }
        // Join first, fold "." and ".." afterwards: folding too early would lose a leading "..".
        let joined: String
        if filePart.hasPrefix("/") {
            joined = filePart
        } else {
            let directory = normalizedPage.split(separator: "/").dropLast().map(String.init)
            joined = (directory + [filePart]).joined(separator: "/")
        }
        let candidate = normalized(joined)
        for name in [candidate, candidate + ".html", candidate + ".htm", candidate + "/index.html"] where !name.isEmpty {
            if let entry = lookup(name), !entry.name.hasSuffix("/"), !entry.name.hasSuffix("\\") {
                return entry.name
            }
        }
        return nil
    }

    private func normalized(_ name: String) -> String {
        var text = name.trimmingCharacters(in: .whitespaces)
        if let decoded = text.removingPercentEncoding { text = decoded }
        text = text.replacingOccurrences(of: "\\", with: "/")
        var parts: [String] = []
        for part in text.split(separator: "/") {
            if part == "." { continue }
            if part == ".." { if !parts.isEmpty { parts.removeLast() }; continue }
            parts.append(String(part))
        }
        return parts.joined(separator: "/")
    }

    /// Where opening the book should land: the first page of its table of contents. Without a
    /// table of contents it is the usual start page, or else the first page of the book.
    func homeTopic() -> String {
        func firstPage(_ nodes: [TocNode]) -> String? {
            for node in nodes {
                if !node.path.isEmpty,
                   let resolved = resolve(node.path, relativeTo: ""),
                   ChmFile.isPage(resolved) {
                    return resolved.replacingOccurrences(of: "\\", with: "/")
                }
                if let below = firstPage(node.children) { return below }
            }
            return nil
        }
        return (try? tableOfContents()).flatMap(firstPage) ?? defaultTopic
    }

    private func pickDefaultTopic() -> String {
        let preferred = ["index.html", "index.htm", "default.html", "default.htm"]
        for name in preferred {
            if let entry = lookup(name), entry.length > 0 {
                return entry.name.replacingOccurrences(of: "\\", with: "/")
            }
        }
        return entries.first {
            let norm = $0.name.replacingOccurrences(of: "\\", with: "/")
            return $0.section == 1 && ChmFile.isPage(norm) && !norm.split(separator: "/").contains("..")
        }?.name.replacingOccurrences(of: "\\", with: "/") ?? ""
    }

    /// Whether `name` is a help page rather than an image, a stylesheet and so on.
    static func isPage(_ name: String) -> Bool {
        let lower = name.lowercased()
        return lower.hasSuffix(".html") || lower.hasSuffix(".htm") || lower.hasSuffix(".xhtml")
    }

    static func mimeType(for name: String) -> String {
        let lower = name.lowercased()
        let ext = lower.split(separator: ".").last.map(String.init) ?? ""
        switch ext {
        case "html", "htm", "xhtml": return "text/html"
        case "css": return "text/css"
        case "js": return "text/javascript"
        case "json": return "application/json"
        case "png": return "image/png"
        case "gif": return "image/gif"
        case "jpg", "jpeg": return "image/jpeg"
        case "svg": return "image/svg+xml"
        case "webp": return "image/webp"
        case "bmp": return "image/bmp"
        case "ico": return "image/x-icon"
        case "xml", "hhc", "hhk": return "text/xml"
        case "txt": return "text/plain; charset=utf-8"
        case "pdf": return "application/pdf"
        default: return "application/octet-stream"
        }
    }

    // MARK: - Text

    private static let gb18030 = String.Encoding(
        rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue))
    )

    /// The text encoding a page declares in its `<meta charset>` (or an XML declaration), if it
    /// declares one MarkLite knows how to read.
    static func declaredEncoding(in data: Data) -> String.Encoding? {
        let head = String(decoding: data.prefix(4096), as: UTF8.self).lowercased()
        guard let range = head.range(of: "charset=") ?? head.range(of: "encoding=") else { return nil }
        let declared = head[range.upperBound...].prefix(24)
        if declared.hasPrefix("gb") {
            return gb18030
        }
        if declared.hasPrefix("utf-8") || declared.hasPrefix("utf8") {
            return .utf8
        }
        if declared.hasPrefix("big5") {
            return String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(
                CFStringEncoding(CFStringEncodings.big5.rawValue)))
        }
        if declared.hasPrefix("shift_jis") || declared.hasPrefix("shift-jis") || declared.hasPrefix("sjis") {
            return String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(
                CFStringEncoding(CFStringEncodings.shiftJIS.rawValue)))
        }
        if declared.hasPrefix("euc-kr") || declared.hasPrefix("euckr") || declared.hasPrefix("ksc5601") {
            return String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(
                CFStringEncoding(CFStringEncodings.EUC_KR.rawValue)))
        }
        return nil
    }

    /// Chinese help books usually declare a GB charset in a `<meta>`; honour it before guessing.
    static func decodedText(_ data: Data) -> String {
        if let encoding = declaredEncoding(in: data) {
            return String(data: data, encoding: encoding) ?? String(decoding: data, as: UTF8.self)
        }
        return String(data: data, encoding: .utf8) ?? (String(data: data, encoding: gb18030) ?? String(decoding: data, as: UTF8.self))
    }

    /// Whether an exported file is text that a reader may open and edit.
    static func isEditableText(_ name: String) -> Bool {
        let lower = name.lowercased()
        return isPage(name) || lower.hasSuffix(".hhc") || lower.hasSuffix(".hhk")
    }

    /// A text file as an export writes it. Pages of Chinese help books are often GB2312; those
    /// are saved as UTF-8 with their declaration changed to match, so that whatever reads them
    /// next (MarkLite, a browser, project search) shows them right and writing them back changes
    /// nothing. Files that are already UTF-8, declare nothing, or fail to decode are kept as they are.
    static func exportedBytes(of data: Data) -> Data {
        guard let encoding = declaredEncoding(in: data), encoding != .utf8,
              var text = String(data: data, encoding: encoding) else { return data }
        if text.hasPrefix("\u{FEFF}") { text.removeFirst() }
        if let pattern = try? NSRegularExpression(pattern: "((?:charset|encoding)\\s*=\\s*[\"']?)[A-Za-z0-9._-]+"),
           let match = pattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
           let declared = Range(match.range(at: 1), in: text), let value = Range(match.range, in: text) {
            text.replaceSubrange(value, with: text[declared] + "utf-8")
        }
        return Data(text.utf8)
    }

    private static func decodeName(_ raw: [UInt8]) -> String {
        if let utf8 = String(bytes: raw, encoding: .utf8) { return utf8 }
        return String(bytes: raw, encoding: gb18030) ?? String(decoding: raw, as: UTF8.self)
    }

    // MARK: - Table of contents

    /// Reads the nested `<UL><LI>` sitemap that help compilers store in the `.hhc` file.
    static func parseSitemap(_ html: String) -> [TocNode] {
        var lists: [[TocNode]] = [[]]
        var open: [TocNode?] = []
        var title = ""
        var path: String?
        var hasPending = false

        func flushLeaf() {
            if hasPending, path != nil || !title.isEmpty {
                lists[lists.count - 1].append(TocNode(title: title, path: path ?? "", children: []))
            }
            title = ""
            path = nil
            hasPending = false
        }

        let source = html as NSString
        let total = source.length
        var cursor = 0
        while cursor < total {
            let search = NSRange(location: cursor, length: total - cursor)
            let openBracket = source.range(of: "<", options: [], range: search)
            guard openBracket.location != NSNotFound else { break }
            let after = NSRange(location: openBracket.location + 1, length: total - openBracket.location - 1)
            let closeBracket = source.range(of: ">", options: [], range: after)
            guard closeBracket.location != NSNotFound else { break }
            let tag = source.substring(with: NSRange(location: openBracket.location + 1, length: closeBracket.location - openBracket.location - 1))
                .trimmingCharacters(in: .whitespaces)
            cursor = closeBracket.location + 1
            let lower = tag.lowercased()
            if lower.hasPrefix("ul") {
                // The outermost <ul> has no <LI> of its own: it is the root, not a row.
                let isRoot = lists.count == 1 && !hasPending
                open.append(isRoot ? nil : TocNode(title: title, path: path ?? "", children: []))
                lists.append([])
                title = ""
                path = nil
                hasPending = false
            } else if lower.hasPrefix("/ul") {
                flushLeaf()
                if lists.count > 1 {
                    let children = lists.removeLast()
                    if var node = open.popLast() ?? nil {
                        node.children = children
                        lists[lists.count - 1].append(node)
                    } else {
                        lists[lists.count - 1].append(contentsOf: children)
                    }
                }
            } else if lower.hasPrefix("li") {
                flushLeaf()
            } else if lower.hasPrefix("param") {
                let name = attribute("name", in: lower) ?? ""
                let value = attribute("value", in: tag) ?? ""
                if name == "name" {
                    title = unescape(value)
                    hasPending = true
                } else if name == "local" {
                    path = unescape(value).trimmingCharacters(in: .whitespaces)
                    hasPending = true
                }
            }
        }
        flushLeaf()
        while lists.count > 1 {
            let children = lists.removeLast()
            if var node = open.popLast() ?? nil {
                node.children = children
                lists[lists.count - 1].append(node)
            } else {
                lists[lists.count - 1].append(contentsOf: children)
            }
        }
        return lists[0]
    }

    private static func attribute(_ name: String, in tag: String) -> String? {
        guard let range = tag.range(of: name + "=") else { return nil }
        var rest = tag[range.upperBound...]
        if rest.hasPrefix("\"") || rest.hasPrefix("'") {
            let quote = rest.removeFirst()
            return String(rest.prefix { $0 != quote })
        }
        return String(rest.prefix { $0 != " " && $0 != "\t" })
    }

    private static func unescape(_ text: String) -> String {
        guard text.contains("&") else { return text }
        var result = ""
        var rest = Substring(text)
        while let ampersand = rest.firstIndex(of: "&") {
            result += rest[rest.startIndex..<ampersand]
            let tail = rest[rest.index(after: ampersand)...]
            if let semicolon = tail.firstIndex(of: ";"), tail.distance(from: tail.startIndex, to: semicolon) <= 10 {
                let entity = tail[tail.startIndex..<semicolon]
                if entity.hasPrefix("#x"), let value = UInt32(entity.dropFirst(2), radix: 16), let scalar = Unicode.Scalar(value) {
                    result.unicodeScalars.append(scalar)
                } else if entity.hasPrefix("#"), let value = UInt32(entity.dropFirst()), let scalar = Unicode.Scalar(value) {
                    result.unicodeScalars.append(scalar)
                } else {
                    result += ["amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": "\u{00A0}"][entity] ?? String(rest[ampersand...semicolon])
                }
                rest = tail[tail.index(after: semicolon)...]
            } else {
                result += "&"
                rest = tail
            }
        }
        return result + rest
    }
}
