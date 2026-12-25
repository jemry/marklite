import Foundation

/// Errors thrown while decoding an LZX stream.
enum LzxError: Error {
    /// The stream ended inside a block. Used as a signal by the caller, not reported to the user.
    case endOfStream
    /// The stream is not a well-formed LZX stream.
    case corrupt(String)
    /// The window size is outside the range LZX supports (32 KiB ... 2 MiB).
    case unsupportedWindow(Int)
}

/// Reads an LZX bit stream: 16-bit little-endian words, bits taken from the top of each word.
/// Past the end of the input it keeps handing out zero bits, as the format requires.
final class LzxBitReader {
    private let data: [UInt8]
    private let end: Int
    /// Byte index of the next 16-bit word to load. Always even relative to the stream start.
    private var pos: Int
    /// Unconsumed bits, oldest (next to read) at the top.
    private var buffer: UInt64 = 0
    private var bitCount = 0

    init(data: [UInt8], start: Int, end: Int) {
        self.data = data
        self.pos = start
        self.end = end
    }

    /// True when every input byte has been loaded and consumed.
    var isExhausted: Bool { pos >= end && bitCount == 0 }

    /// True when nothing but the zero padding of the final word is left to read.
    var isAtEnd: Bool { pos >= end && bitCount < 16 }

    /// Byte index of the next unread byte. Only meaningful when a whole number of bytes is unconsumed.
    var bytePosition: Int { pos - bitCount / 8 }

    @inline(__always)
    private func refill() {
        while bitCount <= 48 {
            var word: UInt64 = 0
            if pos + 1 < end {
                word = UInt64(data[pos]) | (UInt64(data[pos + 1]) << 8)
                pos += 2
            } else if pos < end {
                // A lone last byte is the top half of a word whose bottom half was omitted.
                word = UInt64(data[pos]) << 8
                pos += 2
            }
            buffer = (buffer << 16) | word
            bitCount += 16
        }
    }

    /// Reads `n` bits (1...32), most significant first.
    @inline(__always)
    func read(_ n: Int) -> UInt32 {
        if bitCount < n { refill() }
        bitCount -= n
        return UInt32(truncatingIfNeeded: (buffer >> UInt64(bitCount)) & ((1 << UInt64(n)) - 1))
    }

    /// The next 16 bits without consuming them (zero padded past the end of the input).
    @inline(__always)
    func peek16() -> UInt32 {
        if bitCount < 16 { refill() }
        return UInt32(truncatingIfNeeded: (buffer >> UInt64(bitCount - 16)) & 0xFFFF)
    }

    @inline(__always)
    func skip(_ n: Int) {
        if bitCount < n { refill() }
        bitCount -= n
    }

    /// Drops the rest of the current 16-bit word (0...15 bits).
    func alignToWord() {
        if bitCount < 16 { refill() }
        bitCount -= bitCount % 16
    }

    /// Steps over the padding that precedes the raw bytes of an uncompressed block.
    /// The padding is 1...16 bits: a header that already ends on a word boundary is followed by a whole padding word.
    func skipRawPadding() -> Int {
        if bitCount < 16 { refill() }
        var drop = bitCount % 16
        if drop == 0 { drop = 16 }
        bitCount -= drop
        return bytePosition
    }

    /// Forgets the buffered words and resumes at `byte` (must be on a word boundary of the stream).
    func reposition(toByte byte: Int) {
        pos = byte
        bitCount = 0
    }
}

/// A canonical Huffman code of at most 16 bits per symbol, decoded MSB first.
struct LzxHuffman {
    var lengths: [UInt8]
    private var counts = [Int](repeating: 0, count: 18)
    private var firstCode = [Int](repeating: 0, count: 18)
    private var firstIndex = [Int](repeating: 0, count: 18)
    private var symbols: [Int]
    private(set) var maxBits = 0

    init(size: Int) {
        lengths = [UInt8](repeating: 0, count: size)
        symbols = [Int](repeating: 0, count: size)
    }

    mutating func setLengths(_ newLengths: [UInt8]) {
        for i in 0..<min(lengths.count, newLengths.count) { lengths[i] = newLengths[i] }
    }

    mutating func resetLengths() {
        for i in 0..<lengths.count { lengths[i] = 0 }
    }

    /// Rebuilds the decoding tables from `lengths`.
    mutating func rebuild() throws {
        for i in 0..<counts.count { counts[i] = 0 }
        for l in lengths where l > 0 { counts[Int(l)] += 1 }
        var code = 0
        var index = 0
        maxBits = 0
        for len in 1...16 {
            code = (code + counts[len - 1]) << 1
            firstCode[len] = code
            firstIndex[len] = index
            if counts[len] > 0 { maxBits = len }
            index += counts[len]
        }
        var used = 0
        for len in 1...16 { used += counts[len] << (16 - len) }
        guard used <= 65536 else { throw LzxError.corrupt("Huffman 码过长") }
        var next = firstIndex
        for s in 0..<lengths.count {
            let l = Int(lengths[s])
            if l > 0 {
                symbols[next[l]] = s
                next[l] += 1
            }
        }
    }

    var isEmpty: Bool { maxBits == 0 }

    /// Decodes one symbol.
    @inline(__always)
    func decode(_ br: LzxBitReader) throws -> Int {
        let bits = Int(br.peek16())
        var code = 0
        var len = 0
        while len < maxBits {
            len += 1
            code = (code << 1) | ((bits >> (16 - len)) & 1)
            let first = firstCode[len]
            let count = counts[len]
            if code >= first && code < first + count {
                br.skip(len)
                return symbols[firstIndex[len] + code - first]
            }
        }
        throw LzxError.corrupt("无效的 Huffman 编码")
    }
}

/// Output of the decoder. Bytes are addressed by their offset in the uncompressed stream,
/// so the front can be dropped without shifting the addresses callers use.
final class LzxOutput {
    private var buf: UnsafeMutablePointer<UInt8>
    private var capacity: Int
    private(set) var base = 0
    private(set) var count = 0

    var endPosition: Int { base + count }

    init() {
        capacity = 1 << 16
        buf = UnsafeMutablePointer<UInt8>.allocate(capacity: capacity)
    }

    deinit { buf.deallocate() }

    var bytes: [UInt8] {
        Array(UnsafeBufferPointer(start: buf, count: count))
    }

    func withMutableBytes<R>(_ body: (UnsafeMutableBufferPointer<UInt8>) throws -> R) rethrows -> R {
        try body(UnsafeMutableBufferPointer(start: buf, count: count))
    }

    private func reserve(_ needed: Int) {
        guard needed > capacity else { return }
        let newCapacity = max(needed, capacity * 2)
        let next = UnsafeMutablePointer<UInt8>.allocate(capacity: newCapacity)
        next.update(from: buf, count: count)
        buf.deallocate()
        buf = next
        capacity = newCapacity
    }

    @inline(__always)
    func appendByte(_ value: UInt8) {
        if count == capacity { reserve(count + 1) }
        buf[count] = value
        count += 1
    }

    func appendBytes(_ source: [UInt8], from start: Int, count n: Int) {
        reserve(count + n)
        source.withUnsafeBufferPointer { src in
            buf.advanced(by: count).update(from: src.baseAddress! + start, count: n)
        }
        count += n
    }

    func copyMatch(offset: Int, length: Int) {
        reserve(count + length)
        if offset >= length {
            UnsafeMutableRawPointer(buf + count).copyMemory(from: buf + count - offset, byteCount: length)
            count += length
        } else {
            var src = count - offset
            for _ in 0..<length {
                buf[count] = buf[src]
                count += 1
                src += 1
            }
        }
    }

    /// Copies `length` bytes at stream offset `position` to `destination` of `out`.
    func copy(into out: UnsafeMutableBufferPointer<UInt8>, at destination: Int, from position: Int, length: Int) {
        let start = position - base
        precondition(start >= 0 && start + length <= count && destination + length <= out.count, "LzxOutput 读取越界")
        (out.baseAddress! + destination).update(from: buf + start, count: length)
    }

    /// Empties the window so that decoding can start again at offset 0 of the stream.
    func reset() {
        base = 0
        count = 0
    }

    /// Keeps only the last `keep` bytes.
    func discardFront(keeping keep: Int) {
        let drop = count - keep
        guard drop > 0 else { return }
        UnsafeMutableRawPointer(buf).copyMemory(from: UnsafeRawPointer(buf + drop), byteCount: keep)
        base += drop
        count = keep
    }
}

/// Decoder for the LZX stream of a CHM file (written from the published format description).
///
/// The uncompressed stream is cut into frames of 32 KiB; at every reset entry of the container
/// the decoder state (repeated offsets, Huffman code lengths) starts over while the window
/// goes on. Decoding is strictly forward: callers ask for the stream to be decoded up to an
/// offset and then copy out of `output`.
final class LzxDecoder {
    static let frameSize = 0x8000

    private static let verbatim = 1
    private static let aligned = 2
    private static let uncompressed = 3

    let windowBits: Int
    let windowSize: Int
    let output = LzxOutput()
    var streamLength: Int { stream.count }

    private let stream: [UInt8]
    private let slots: Int
    private let extraBits: [Int]
    private let slotBase: [Int]

    private var reader = LzxBitReader(data: [], start: 0, end: 0)
    private var mainTree: LzxHuffman
    private var lengthTree = LzxHuffman(size: 249)
    private var alignedTree = LzxHuffman(size: 8)
    private var pretree = LzxHuffman(size: 20)
    private var r0 = 1
    private var r1 = 1
    private var r2 = 1
    private var blockType = 0
    private var blockRemaining = 0
    private var rawPosition = 0
    private var e8FileSize: Int32 = 0

    init(stream: [UInt8], windowBits: Int) throws {
        let slotCounts = [15: 30, 16: 32, 17: 34, 18: 36, 19: 38, 20: 42, 21: 50]
        guard let slots = slotCounts[windowBits] else { throw LzxError.unsupportedWindow(windowBits) }
        self.stream = stream
        self.windowBits = windowBits
        self.windowSize = 1 << windowBits
        self.slots = slots
        mainTree = LzxHuffman(size: 256 + 8 * slots)
        var extra = [Int](repeating: 0, count: slots)
        var bases = [Int](repeating: 0, count: slots)
        var accumulated = 0
        for slot in 0..<slots {
            extra[slot] = slot < 4 ? 0 : min(slot / 2 - 1, 17)
            bases[slot] = accumulated
            accumulated += 1 << extra[slot]
        }
        extraBits = extra
        slotBase = bases
    }

    /// Decodes from the compressed byte `offset`, which must be a reset entry of the container,
    /// until the uncompressed stream reaches `limit`. `output.endPosition` must be the uncompressed
    /// offset that the reset entry starts at.
    func decode(from offset: Int, upTo limit: Int) throws {
        guard offset >= 0, offset <= stream.count, (offset & 1) == 0 else {
            throw LzxError.corrupt("LZX 重置偏移无效：\(offset)")
        }
        reader = LzxBitReader(data: stream, start: offset, end: stream.count)
        r0 = 1
        r1 = 1
        r2 = 1
        blockRemaining = 0
        blockType = 0
        mainTree.resetLengths()
        lengthTree.resetLengths()
        // The 1-bit Intel E8 header (plus optional 32-bit file size) appears only once at the
        // very start of the LZX stream; subsequent reset intervals inherit `e8FileSize`.
        if offset == 0 {
            e8FileSize = 0
            if reader.read(1) == 1 {
                let high = reader.read(16)
                let low = reader.read(16)
                e8FileSize = Int32(bitPattern: (high << 16) | low)
            }
        }
        while output.endPosition < limit {
            let frameStart = output.endPosition
            let frameEnd = min(frameStart + LzxDecoder.frameSize, limit)
            do {
                try decodeFrame(from: frameStart, to: frameEnd)
            } catch LzxError.endOfStream {
                return
            }
            reader.alignToWord()
        }
    }

    // MARK: - Frames and blocks

    private func decodeFrame(from frameStart: Int, to frameEnd: Int) throws {
        while output.endPosition < frameEnd {
            if blockRemaining == 0 { try readBlockHeader() }
            if blockType == LzxDecoder.uncompressed {
                let n = min(blockRemaining, frameEnd - output.endPosition)
                try copyRawBytes(n)
                if blockRemaining == 0 {
                    finishRawBlock()
                } else if rawPosition & 1 == 1 {
                    // The frame ended inside raw data: the rest of the word is dropped.
                    rawPosition += 1
                }
            } else {
                try decodeTokens(limit: frameEnd - output.endPosition)
            }
        }
        if e8FileSize > 0 && frameEnd - frameStart > 10 && frameStart < 1 << 30 {
            undoCallTranslation(from: frameStart, to: frameEnd)
        }
    }

    private func readBlockHeader() throws {
        // A block header is only read while output is still wanted. Nothing (or nothing but
        // padding) left to read therefore means the stream is over, not that the book is broken.
        if reader.isAtEnd { throw LzxError.endOfStream }
        let type = Int(reader.read(3))
        let size = Int(reader.read(24))
        guard size > 0 else { throw LzxError.corrupt("LZX 块长度为 0") }
        if type == LzxDecoder.uncompressed {
            let at = reader.skipRawPadding()
            guard at >= 0, at & 1 == 0, at + 12 <= stream.count else {
                throw LzxError.corrupt("LZX 未压缩块头越界")
            }
            r0 = littleEndian32(at)
            r1 = littleEndian32(at + 4)
            r2 = littleEndian32(at + 8)
            rawPosition = at + 12
            blockType = type
            blockRemaining = size
            reader.reposition(toByte: rawPosition)
            return
        }
        guard type == LzxDecoder.verbatim || type == LzxDecoder.aligned else {
            throw LzxError.corrupt("LZX 块类型无效：\(type)")
        }
        blockType = type
        if type == LzxDecoder.aligned {
            for i in 0..<8 { alignedTree.lengths[i] = UInt8(reader.read(3)) }
            try alignedTree.rebuild()
        }
        try readLengths(into: &mainTree, first: 0, count: 256)
        try readLengths(into: &mainTree, first: 256, count: 8 * slots)
        try mainTree.rebuild()
        try readLengths(into: &lengthTree, first: 0, count: 249)
        try lengthTree.rebuild()
        blockRemaining = size
    }

    /// Reads the code lengths of one part of a tree. They are sent as differences against the
    /// lengths of the previous block, coded through a small "pretree" that is sent first.
    private func readLengths(into tree: inout LzxHuffman, first: Int, count: Int) throws {
        for i in 0..<20 { pretree.lengths[i] = UInt8(reader.read(4)) }
        try pretree.rebuild()
        var i = 0
        while i < count {
            let symbol = try pretree.decode(reader)
            if symbol < 17 {
                tree.lengths[first + i] = LzxDecoder.adjustedLength(tree.lengths[first + i], by: symbol)
                i += 1
            } else if symbol == 17 || symbol == 18 {
                let zeros = symbol == 17 ? 4 + Int(reader.read(4)) : 20 + Int(reader.read(5))
                guard i + zeros <= count else { throw LzxError.corrupt("LZX 码长游程越界") }
                for _ in 0..<zeros {
                    tree.lengths[first + i] = 0
                    i += 1
                }
            } else {
                let run = 4 + Int(reader.read(1))
                let value = try pretree.decode(reader)
                guard value < 17, i + run <= count else { throw LzxError.corrupt("LZX 码长重复游程无效") }
                let length = LzxDecoder.adjustedLength(tree.lengths[first + i], by: value)
                for _ in 0..<run {
                    tree.lengths[first + i] = length
                    i += 1
                }
            }
        }
    }

    /// A code length is sent as its difference from the previous block's length, modulo 17.
    private static func adjustedLength(_ previous: UInt8, by difference: Int) -> UInt8 {
        let value = (Int(previous) - difference + 17) % 17
        return UInt8(value)
    }

    private func littleEndian32(_ at: Int) -> Int {
        Int(stream[at]) | (Int(stream[at + 1]) << 8) | (Int(stream[at + 2]) << 16) | (Int(stream[at + 3]) << 24)
    }

    private func copyRawBytes(_ n: Int) throws {
        guard rawPosition >= 0, rawPosition + n <= stream.count else { throw LzxError.corrupt("LZX 未压缩块数据越界") }
        output.appendBytes(stream, from: rawPosition, count: n)
        rawPosition += n
        blockRemaining -= n
    }

    private func finishRawBlock() {
        // A block of odd size is followed by one padding byte.
        if rawPosition & 1 == 1 { rawPosition += 1 }
        reader.reposition(toByte: rawPosition)
    }

    // MARK: - Tokens

    /// Decodes literals and matches until the block or the frame ends.
    /// Returns the number of bytes written.
    private func decodeTokens(limit: Int) throws {
        let blockLeft = blockRemaining
        let allowed = min(blockLeft, limit)
        let from = output.endPosition
        let to = from + allowed
        let br = reader
        while output.endPosition < to {
            let symbol = try mainTree.decode(br)
            if symbol < 256 {
                output.appendByte(UInt8(symbol))
                continue
            }
            let match = symbol - 256
            let header = match & 7
            let slot = match >> 3
            var length = header + 2
            if header == 7 { length += try lengthTree.decode(br) }
            let offset: Int
            if slot < 3 {
                offset = slot == 0 ? r0 : (slot == 1 ? r1 : r2)
                if slot == 1 { r1 = r0 } else if slot == 2 { r2 = r0 }
                r0 = offset
            } else {
                let bits = extraBits[slot]
                var footer: Int
                if blockType == LzxDecoder.aligned && bits >= 3 {
                    footer = Int(reader.read(bits - 3)) << 3 | (try alignedTree.decode(br))
                } else {
                    footer = Int(reader.read(bits))
                }
                offset = slotBase[slot] + footer - 2
                r2 = r1
                r1 = r0
                r0 = offset
            }
            guard offset >= 1, offset <= windowSize, offset <= output.endPosition else {
                throw LzxError.corrupt("LZX 匹配偏移无效：\(offset)")
            }
            guard length <= blockRemaining, output.endPosition + length <= to else {
                throw LzxError.corrupt("LZX 匹配越过块或帧的末尾")
            }
            output.copyMatch(offset: offset, length: length)
        }
        blockRemaining -= output.endPosition - from
    }

    // MARK: - x86 CALL translation

    /// Reverses the translation of the relative operand of `E8` call instructions,
    /// which the encoder turned into absolute addresses to make them compress better.
    private func undoCallTranslation(from frameStart: Int, to frameEnd: Int) {
        let fileSize = e8FileSize
        let base = output.base
        output.withMutableBytes { buf in
            let start = frameStart - base
            let length = frameEnd - frameStart
            var i = 0
            while i < length - 10 {
                guard buf[start + i] == 0xE8 else {
                    i += 1
                    continue
                }
                let at = start + i + 1
                let position = Int32(truncatingIfNeeded: frameStart + i)
                var value = Int32(buf[at]) | (Int32(buf[at + 1]) << 8) | (Int32(buf[at + 2]) << 16)
                    | (Int32(buf[at + 3]) << 24)
                if value >= -position && value < fileSize {
                    value = value >= 0 ? value - position : value + fileSize
                    buf[at] = UInt8(truncatingIfNeeded: value)
                    buf[at + 1] = UInt8(truncatingIfNeeded: value >> 8)
                    buf[at + 2] = UInt8(truncatingIfNeeded: value >> 16)
                    buf[at + 3] = UInt8(truncatingIfNeeded: value >> 24)
                }
                i += 5
            }
        }
    }
}
