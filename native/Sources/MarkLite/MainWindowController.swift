import AppKit
import Foundation
import WebKit

/// Thread-safe registry of canonical root directories authorized for `marklite://local-doc/`
/// asset requests from sandboxed local HTML previews.
final class LocalDocAccessRegistry {
    static let shared = LocalDocAccessRegistry()

    private static let htmlExtensions: Set<String> = ["html", "htm", "xhtml"]

    private let lock = NSLock()
    private var authorizedRoots: Set<String> = []

    /// Canonicalizes a directory URL by resolving symlinks and standardizing `..` components.
    static func canonicalDirectoryPath(for url: URL) -> String {
        url.resolvingSymlinksInPath().standardizedFileURL.path
    }

    /// Authorizes `url` (a directory) and its descendants for `marklite://local-doc/` reads.
    func authorizeDirectory(url: URL) {
        let canonical = Self.canonicalDirectoryPath(for: url)
        guard !canonical.isEmpty, canonical != "/" else { return }
        lock.lock()
        authorizedRoots.insert(canonical)
        lock.unlock()
    }

    func authorizeDirectory(path: String) {
        guard !path.isEmpty else { return }
        authorizeDirectory(url: URL(fileURLWithPath: path, isDirectory: true))
    }

    /// Authorizes the parent directory of `url` when it points to an HTML document.
    func authorizeHtmlDocumentParent(url: URL) {
        let ext = url.pathExtension.lowercased()
        guard Self.htmlExtensions.contains(ext) else { return }
        authorizeDirectory(url: url.deletingLastPathComponent())
    }

    func authorizeHtmlDocumentParent(path: String) {
        guard !path.isEmpty else { return }
        authorizeHtmlDocumentParent(url: URL(fileURLWithPath: path))
    }

    /// Returns true only when `candidate` (resolved through symlinks) lies inside an authorized root.
    func isAuthorized(fileURL candidate: URL) -> Bool {
        let resolved = candidate.resolvingSymlinksInPath().standardizedFileURL.path
        lock.lock()
        let roots = authorizedRoots
        lock.unlock()
        for root in roots {
            let prefix = root.hasSuffix("/") ? root : root + "/"
            if resolved.hasPrefix(prefix) {
                return true
            }
        }
        return false
    }
}

final class LocalWebSchemeHandler: NSObject, WKURLSchemeHandler {
    private let webRoot: URL
    private let taskLock = NSLock()
    private var activeTasks: Set<ObjectIdentifier> = []
    private var stoppedTasks: Set<ObjectIdentifier> = []
    private static let allowedLocalAssetExtensions: Set<String> = [
        "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"
    ]
    /// Read-only presentation assets allowed for sandboxed local HTML preview (`marklite://local-doc/...`).
    /// Intentionally excludes scripts, HTML, JSON, and config files to keep local file exposure minimal.
    private static let allowedHtmlPreviewAssetExtensions: Set<String> = [
        "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif",
        "css", "woff", "woff2", "ttf", "otf", "eot"
    ]

    init(webRoot: URL) {
        self.webRoot = webRoot.standardizedFileURL
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        beginTask(urlSchemeTask)
        defer { endTask(urlSchemeTask) }

        guard let url = urlSchemeTask.request.url else {
            fail(urlSchemeTask, code: 400)
            return
        }

        // Serve local images/assets cleanly with media extension whitelist
        let fileUrl: URL
        if url.host == "local-file",
           let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let rawPath = comps.queryItems?.first(where: { $0.name == "path" })?.value {
            let candidate = URL(fileURLWithPath: rawPath).standardizedFileURL
            let ext = candidate.pathExtension.lowercased()
            guard Self.allowedLocalAssetExtensions.contains(ext) else {
                fail(urlSchemeTask, code: 403)
                return
            }
            fileUrl = candidate
        } else if url.host == "draft-asset" {
            let draftRoot = FileManager.default.homeDirectoryForCurrentUser
                .appendingPathComponent(".marklite/draft-assets", isDirectory: true)
                .standardizedFileURL
            let relName = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            let candidate = draftRoot.appendingPathComponent(relName).standardizedFileURL
            let ext = candidate.pathExtension.lowercased()
            let rootPrefix = draftRoot.path.hasSuffix("/") ? draftRoot.path : draftRoot.path + "/"
            guard candidate.path.hasPrefix(rootPrefix), Self.allowedLocalAssetExtensions.contains(ext) else {
                fail(urlSchemeTask, code: 403)
                return
            }
            fileUrl = candidate
        } else if url.host == "local-doc" {
            let rawPath = url.path
            guard rawPath.hasPrefix("/") else {
                fail(urlSchemeTask, code: 403)
                return
            }
            let candidate = URL(fileURLWithPath: rawPath).resolvingSymlinksInPath().standardizedFileURL
            let ext = candidate.pathExtension.lowercased()
            guard Self.allowedHtmlPreviewAssetExtensions.contains(ext),
                  LocalDocAccessRegistry.shared.isAuthorized(fileURL: candidate) else {
                fail(urlSchemeTask, code: 403)
                return
            }
            fileUrl = candidate
        } else {
            var relPath = url.path
            if relPath.isEmpty || relPath == "/" { relPath = "/index.html" }
            let candidate = webRoot.appendingPathComponent(String(relPath.dropFirst())).standardizedFileURL
            let rootPrefix = webRoot.path.hasSuffix("/") ? webRoot.path : webRoot.path + "/"
            guard candidate.path == webRoot.path || candidate.path.hasPrefix(rootPrefix) else {
                fail(urlSchemeTask, code: 403)
                return
            }
            fileUrl = candidate
        }

        guard let data = try? Data(contentsOf: fileUrl) else {
            fail(urlSchemeTask, code: 404)
            return
        }
        guard !isTaskStopped(urlSchemeTask) else { return }
        let mime = mimeType(for: fileUrl.pathExtension.lowercased())
        let response = URLResponse(
            url: url,
            mimeType: mime,
            expectedContentLength: data.count,
            textEncodingName: mime.hasPrefix("text/") ? "utf-8" : nil
        )
        urlSchemeTask.didReceive(response)
        guard !isTaskStopped(urlSchemeTask) else { return }
        urlSchemeTask.didReceive(data)
        guard !isTaskStopped(urlSchemeTask) else { return }
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        let key = ObjectIdentifier(urlSchemeTask)
        taskLock.lock()
        if activeTasks.contains(key) {
            stoppedTasks.insert(key)
        }
        taskLock.unlock()
    }

    private func beginTask(_ task: WKURLSchemeTask) {
        let key = ObjectIdentifier(task)
        taskLock.lock()
        activeTasks.insert(key)
        stoppedTasks.remove(key)
        taskLock.unlock()
    }

    private func endTask(_ task: WKURLSchemeTask) {
        let key = ObjectIdentifier(task)
        taskLock.lock()
        activeTasks.remove(key)
        stoppedTasks.remove(key)
        taskLock.unlock()
    }

    private func isTaskStopped(_ task: WKURLSchemeTask) -> Bool {
        let key = ObjectIdentifier(task)
        taskLock.lock()
        defer { taskLock.unlock() }
        return stoppedTasks.contains(key)
    }

    private func fail(_ task: WKURLSchemeTask, code: Int) {
        guard !isTaskStopped(task) else { return }
        task.didFailWithError(NSError(domain: "MarkLite", code: code))
    }

    private func mimeType(for ext: String) -> String {
        switch ext {
        case "html": return "text/html"
        case "js", "mjs": return "application/javascript"
        case "css": return "text/css"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "gif": return "image/gif"
        case "webp": return "image/webp"
        case "bmp": return "image/bmp"
        case "ico": return "image/x-icon"
        case "avif": return "image/avif"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "otf": return "font/otf"
        case "eot": return "application/vnd.ms-fontobject"
        case "json": return "application/json"
        default: return "application/octet-stream"
        }
    }
}

@MainActor
final class MarkLiteWebView: WKWebView {
    static let supportedDocExtensions: Set<String> = [
        "md", "markdown", "mdx", "mdown", "mkd",
        "txt", "json", "jsonc", "log", "csv", "tsv", "ini", "conf",
        "html", "htm",
        "chm",
        "js", "mjs", "cjs", "ts", "jsx", "tsx",
        "yaml", "yml", "toml", "xml", "css", "scss",
        "sh", "bash", "zsh", "py", "sql", "java", "swift", "go", "rs"
    ]

    static let supportedImageExtensions: Set<String> = [
        "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"
    ]

    private static let legacyFilenamesType = NSPasteboard.PasteboardType("NSFilenamesPboardType")

    var onDropPaths: (([String]) -> Void)?
    var onDragHoverChanged: ((Bool) -> Void)?
    private(set) var lastMouseDownEvent: NSEvent?

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        var types = Set(registeredDraggedTypes)
        types.insert(.fileURL)
        types.insert(Self.legacyFilenamesType)
        types.insert(.URL)
        types.insert(.string)
        registerForDraggedTypes(Array(types))
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) not implemented") }

    override func mouseDown(with event: NSEvent) {
        lastMouseDownEvent = event
        super.mouseDown(with: event)
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        if !extractDroppedPaths(sender).isEmpty {
            onDragHoverChanged?(true)
            return .copy
        }
        return super.draggingEntered(sender)
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        if !extractDroppedPaths(sender).isEmpty {
            return .copy
        }
        return super.draggingUpdated(sender)
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        onDragHoverChanged?(false)
        super.draggingExited(sender)
    }

    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if !extractDroppedPaths(sender).isEmpty {
            return true
        }
        return super.prepareForDragOperation(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        onDragHoverChanged?(false)
        let paths = extractDroppedPaths(sender)
        if !paths.isEmpty {
            onDropPaths?(paths)
            return true
        }
        return super.performDragOperation(sender)
    }

    private func extractDroppedPaths(_ sender: NSDraggingInfo) -> [String] {
        let pb = sender.draggingPasteboard
        var candidates: [URL] = []

        // 1. Modern fileURL objects (resolving macOS file reference URLs like file:///.file/id=...)
        if let nsUrls = pb.readObjects(
            forClasses: [NSURL.self],
            options: [.urlReadingFileURLsOnly: true]
        ) as? [URL] {
            for u in nsUrls {
                let resolved = (u as NSURL).filePathURL ?? u
                candidates.append(resolved)
            }
        }

        // 2. Legacy NSFilenamesPboardType (used by Finder & many Electron/IDE file trees)
        if candidates.isEmpty,
           let list = pb.propertyList(forType: Self.legacyFilenamesType) as? [String] {
            for p in list {
                candidates.append(URL(fileURLWithPath: p))
            }
        }

        // 3. Text URI list / plain file paths dragged from terminal or IDE sidebars
        if candidates.isEmpty, let rawStr = pb.string(forType: .string) {
            let lines = rawStr
                .components(separatedBy: .newlines)
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty && !$0.hasPrefix("#") }
            for line in lines {
                if line.hasPrefix("file://"), let u = URL(string: line) {
                    candidates.append((u as NSURL).filePathURL ?? u)
                } else if line.hasPrefix("/") && FileManager.default.fileExists(atPath: line) {
                    candidates.append(URL(fileURLWithPath: line))
                }
            }
        }

        var result: [String] = []
        let fm = FileManager.default
        for url in candidates {
            let path = url.standardizedFileURL.path
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: path, isDirectory: &isDir) else { continue }
            if isDir.boolValue {
                if !result.contains(path) { result.append(path) }
            } else {
                let ext = url.pathExtension.lowercased()
                if (Self.supportedDocExtensions.contains(ext) || Self.supportedImageExtensions.contains(ext)),
                   !result.contains(path) {
                    result.append(path)
                }
            }
        }
        return result
    }
}

@MainActor
final class MainWindowController: NSWindowController, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    let webView: MarkLiteWebView
    let bridge = WebBridge()
    private var pendingFilePaths: [String] = []
    private var isWebReady = false
    private var allowImmediateClose = false

    init() {
        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1240, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        win.title = "MarkLite"
        win.titleVisibility = .hidden
        win.titlebarAppearsTransparent = true
        win.isMovableByWindowBackground = false
        win.minSize = NSSize(width: 740, height: 500)
        win.center()

        // Native macOS frosted glass vibrancy backdrop
        let vibrancy = NSVisualEffectView(frame: win.contentView!.bounds)
        vibrancy.autoresizingMask = [.width, .height]
        vibrancy.material = .sidebar
        vibrancy.blendingMode = .behindWindow
        vibrancy.state = .active

        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(bridge, name: "marklite")
        cfg.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let webRoot = MainWindowController.resolveWebRoot()
        cfg.setURLSchemeHandler(LocalWebSchemeHandler(webRoot: webRoot), forURLScheme: "marklite")
        let chmHandler = ChmSchemeHandler()
        cfg.setURLSchemeHandler(chmHandler, forURLScheme: ChmBookshelf.scheme)

        let wv = MarkLiteWebView(frame: vibrancy.bounds, configuration: cfg)
        wv.autoresizingMask = [.width, .height]
        wv.setValue(false, forKey: "drawsBackground")
        vibrancy.addSubview(wv)
        win.contentView = vibrancy

        self.webView = wv
        super.init(window: win)

        win.delegate = self
        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.onDropPaths = { [weak self] paths in
            self?.openFiles(paths: paths)
        }
        wv.onDragHoverChanged = { [weak self] hovering in
            self?.bridge.emitEvent("dragHover", payload: ["active": hovering])
        }

        bridge.webView = wv
        bridge.window = win
        chmHandler.onPageShown = { [weak self] bookId, page in
            self?.bridge.emitEvent("chmNavigated", payload: ["id": bookId, "path": page])
        }
        bridge.onReady = { [weak self] in
            guard let self else { return }
            self.isWebReady = true
            if !self.pendingFilePaths.isEmpty {
                let queued = self.pendingFilePaths
                self.pendingFilePaths.removeAll()
                self.openFiles(paths: queued)
            }
        }
        bridge.onConfirmWindowClose = { [weak self] in
            guard let self else { return }
            self.allowImmediateClose = true
            self.window?.close()
        }

        if let startUrl = URL(string: "marklite://app/index.html") {
            wv.load(URLRequest(url: startUrl))
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if allowImmediateClose || !isWebReady {
            allowImmediateClose = false
            return true
        }
        bridge.emitEvent("requestWindowClose", payload: [:])
        return false
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        // "mlchm" pages live in a sandboxed frame and are served from an open help book.
        if url.scheme == "marklite" || url.scheme == "about" || url.scheme == ChmBookshelf.scheme {
            decisionHandler(.allow)
            return
        }
        if url.isFileURL {
            let ext = url.pathExtension.lowercased()
            if MarkLiteWebView.supportedDocExtensions.contains(ext) {
                openFile(path: url.path)
            }
            decisionHandler(.cancel)
            return
        }
        if url.scheme == "http" || url.scheme == "https" {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.cancel)
    }

    // Native macOS dialogs for JS prompt() / confirm() / alert()
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = prompt
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        input.stringValue = defaultText ?? ""
        alert.accessoryView = input
        alert.window.initialFirstResponder = input
        let resp = alert.runModal()
        completionHandler(resp == .alertFirstButtonReturn ? input.stringValue : nil)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "好")
        alert.runModal()
        completionHandler()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) not implemented") }

    func openFile(path: String) {
        openFiles(paths: [path])
    }

    func openFiles(paths: [String]) {
        let fm = FileManager.default
        for path in paths {
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: path, isDirectory: &isDir) else { continue }
            if isDir.boolValue {
                LocalDocAccessRegistry.shared.authorizeDirectory(path: path)
                if isWebReady {
                    bridge.emitEvent("openFolder", payload: ["path": path])
                } else if !pendingFilePaths.contains(path) {
                    pendingFilePaths.append(path)
                }
                continue
            }
            let ext = URL(fileURLWithPath: path).pathExtension.lowercased()
            if MarkLiteWebView.supportedImageExtensions.contains(ext) {
                if isWebReady {
                    bridge.emitEvent("dropImage", payload: ["path": path])
                } else if !pendingFilePaths.contains(path) {
                    pendingFilePaths.append(path)
                }
                continue
            }
            guard ext.isEmpty || MarkLiteWebView.supportedDocExtensions.contains(ext) else { continue }
            LocalDocAccessRegistry.shared.authorizeHtmlDocumentParent(path: path)
            if isWebReady {
                bridge.emitEvent("openFile", payload: ["path": path])
            } else if !pendingFilePaths.contains(path) {
                pendingFilePaths.append(path)
            }
        }
        window?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func sendMenuAction(_ action: String) {
        bridge.emitEvent("menuAction", payload: ["action": action])
    }

    private static func resolveWebRoot() -> URL {
        if let res = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true),
           FileManager.default.fileExists(atPath: res.appendingPathComponent("index.html").path) {
            return res
        }
        return URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("web/dist", isDirectory: true)
    }
}
