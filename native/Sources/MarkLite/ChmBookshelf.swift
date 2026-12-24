import Foundation
import WebKit

/// The CHM books that are open, each one addressed by a short id that appears in its URLs.
final class ChmBookshelf {
    static let shared = ChmBookshelf()
    static let scheme = "mlchm"

    private let lock = NSLock()
    private var books: [String: ChmFile] = [:]
    private var nextId = 1

    /// Opens the book at `path`, or returns it if it is already open.
    func open(path: String) throws -> (id: String, book: ChmFile) {
        lock.lock()
        defer { lock.unlock() }
        if let (id, book) = books.first(where: { $0.value.filePath == path }) { return (id, book) }
        let book = try ChmFile(path: path)
        var id = ""
        repeat {
            id = String(nextId, radix: 16, uppercase: false)
            nextId += 1
        } while books[id] != nil
        books[id] = book
        return (id, book)
    }

    func book(id: String) -> ChmFile? {
        lock.lock()
        defer { lock.unlock() }
        return books[id]
    }

    func release(id: String) {
        lock.lock()
        defer { lock.unlock() }
        books[id] = nil
    }

    /// URL of one file of a book, as the web view asks for it.
    static func url(bookId: String, path: String) -> URL {
        var components = URLComponents()
        components.scheme = scheme
        components.host = bookId
        components.path = "/" + path.split(separator: "/").map { $0.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? String($0) }.joined(separator: "/")
        return components.url ?? URL(string: "\(scheme)://\(bookId)/")!
    }

    /// Splits `mlchm://<book id>/<file>` into its two parts.
    static func parse(url: URL) -> (bookId: String, path: String)? {
        guard url.scheme?.lowercased() == scheme, let bookId = url.host, !bookId.isEmpty else { return nil }
        let raw = url.path.hasPrefix("/") ? String(url.path.dropFirst()) : url.path
        let path = raw.removingPercentEncoding ?? raw
        return (bookId, path)
    }

    /// Table of contents as plain values, ready for the JSON bridge.
    static func plain(_ nodes: [ChmFile.TocNode]) -> [[String: Any]] {
        nodes.map { ["t": $0.title, "p": $0.path, "c": plain($0.children)] }
    }
}

/// Serves the pages of open books for `mlchm://` URLs. Pages are decompressed on demand.
final class ChmSchemeHandler: NSObject, WKURLSchemeHandler {
    /// Called after a page (as opposed to an image or a stylesheet) was served.
    var onPageShown: ((String, String) -> Void)?

    private let lock = NSLock()
    private var stopped: Set<ObjectIdentifier> = []

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let task = urlSchemeTask
        let key = ObjectIdentifier(task)
        guard let url = task.request.url else {
            fail(task, code: 400)
            return
        }
        guard let (bookId, name) = ChmBookshelf.parse(url: url), let book = ChmBookshelf.shared.book(id: bookId) else {
            fail(task, code: 404)
            return
        }
        // Decompression is not free: keep it off the main thread.
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let resolved = book.resolve(name, relativeTo: "") ?? name
            var body: Data
            var mime: String
            var ok = true
            do {
                (body, mime) = try book.response(for: resolved)
            } catch {
                ok = false
                mime = "text/html"
                body = ChmSchemeHandler.errorPage(for: resolved, message: (error as? ChmError)?.errorDescription ?? "读取失败")
            }
            DispatchQueue.main.async {
                guard let self, !self.consumeStop(key) else { return }
                // Let WebKit read the charset from the page itself: help books are rarely UTF-8.
                let sniffed = mime.hasPrefix("text/html") || mime.hasPrefix("text/css") || mime == "text/javascript"
                let response = URLResponse(url: url, mimeType: mime, expectedContentLength: body.count,
                                           textEncodingName: sniffed ? nil : (mime.hasPrefix("text/") ? "utf-8" : nil))
                task.didReceive(response)
                task.didReceive(body)
                task.didFinish()
                if ok, ChmFile.isPage(resolved) { self.onPageShown?(bookId, resolved) }
            }
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        lock.lock()
        stopped.insert(ObjectIdentifier(urlSchemeTask))
        lock.unlock()
    }

    /// True when the web view gave up on the task; the task must then not be touched again.
    private func consumeStop(_ key: ObjectIdentifier) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return stopped.remove(key) != nil
    }

    private func fail(_ task: WKURLSchemeTask, code: Int) {
        task.didFailWithError(NSError(domain: "MarkLite", code: code))
    }

    /// A page shown inside the frame when a link points at something the book does not contain.
    private static func errorPage(for name: String, message: String) -> Data {
        let escaped = { (text: String) in
            text.replacingOccurrences(of: "&", with: "&amp;")
                .replacingOccurrences(of: "<", with: "&lt;")
                .replacingOccurrences(of: ">", with: "&gt;")
        }
        let html = """
        <!doctype html><html><head><meta charset="utf-8"><style>\
        body{font:14px/1.7 -apple-system,"PingFang SC",sans-serif;color:#86868b;padding:48px;text-align:center}\
        h1{font-size:16px;color:#48484a;font-weight:600}</style></head><body>\
        <h1>\(escaped(message))</h1><p>\(escaped(name))</p></body></html>
        """
        return Data(html.utf8)
    }
}
