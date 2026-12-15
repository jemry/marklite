import AppKit
import Foundation
import WebKit

final class LocalWebSchemeHandler: NSObject, WKURLSchemeHandler {
    private let webRoot: URL

    init(webRoot: URL) {
        self.webRoot = webRoot
        super.init()
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(NSError(domain: "MarkLite", code: 400))
            return
        }

        // Serve local images/assets cleanly: marklite://local-file?path=<encoded-abs-path>
        let fileUrl: URL
        if url.host == "local-file",
           let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
           let rawPath = comps.queryItems?.first(where: { $0.name == "path" })?.value {
            fileUrl = URL(fileURLWithPath: rawPath)
        } else {
            var relPath = url.path
            if relPath.isEmpty || relPath == "/" { relPath = "/index.html" }
            fileUrl = webRoot.appendingPathComponent(String(relPath.dropFirst()))
        }

        guard let data = try? Data(contentsOf: fileUrl) else {
            urlSchemeTask.didFailWithError(NSError(domain: "MarkLite", code: 404))
            return
        }
        let mime = mimeType(for: fileUrl.pathExtension.lowercased())
        let response = URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: mime.hasPrefix("text/") ? "utf-8" : nil)
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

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
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "json": return "application/json"
        default: return "application/octet-stream"
        }
    }
}

@MainActor
final class MarkLiteWebView: WKWebView {
    var onDropFile: ((String) -> Void)?

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        registerForDraggedTypes([.fileURL])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) not implemented") }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        if extractDroppedFileURL(sender) != nil {
            return .copy
        }
        return super.draggingEntered(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if let url = extractDroppedFileURL(sender) {
            onDropFile?(url.path)
            return true
        }
        return super.performDragOperation(sender)
    }

    private func extractDroppedFileURL(_ sender: NSDraggingInfo) -> URL? {
        guard let urls = sender.draggingPasteboard.readObjects(
            forClasses: [NSURL.self],
            options: [.urlReadingFileURLsOnly: true]
        ) as? [URL], let first = urls.first else { return nil }
        let ext = first.pathExtension.lowercased()
        let allowed = ["md", "markdown", "mdx", "mdown", "mkd", "txt"]
        return allowed.contains(ext) ? first : nil
    }
}

@MainActor
final class MainWindowController: NSWindowController, WKNavigationDelegate, WKUIDelegate {
    let webView: MarkLiteWebView
    let bridge = WebBridge()
    private var pendingFilePath: String?
    private var isWebReady = false

    init() {
        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1220, height: 800),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        win.title = "MarkLite"
        win.titleVisibility = .hidden
        win.titlebarAppearsTransparent = true
        win.isMovableByWindowBackground = false
        win.minSize = NSSize(width: 720, height: 480)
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

        let wv = MarkLiteWebView(frame: vibrancy.bounds, configuration: cfg)
        wv.autoresizingMask = [.width, .height]
        wv.setValue(false, forKey: "drawsBackground")
        vibrancy.addSubview(wv)
        win.contentView = vibrancy

        self.webView = wv
        super.init(window: win)

        wv.navigationDelegate = self
        wv.uiDelegate = self
        wv.onDropFile = { [weak self] path in
            self?.openFile(path: path)
        }

        bridge.webView = wv
        bridge.window = win
        bridge.onReady = { [weak self] in
            guard let self else { return }
            self.isWebReady = true
            if let path = self.pendingFilePath {
                self.pendingFilePath = nil
                self.bridge.emitEvent("openFile", payload: ["path": path])
            }
        }

        if let startUrl = URL(string: "marklite://app/index.html") {
            wv.load(URLRequest(url: startUrl))
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        if url.scheme == "marklite" || url.scheme == "about" {
            decisionHandler(.allow)
            return
        }
        if url.isFileURL {
            openFile(path: url.path)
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

    // Native macOS dialogs for JS prompt() / confirm() / alert() so comment & tag inputs work natively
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
        if isWebReady {
            bridge.emitEvent("openFile", payload: ["path": path])
        } else {
            pendingFilePath = path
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
        // Dev fallback
        return URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("web/dist", isDirectory: true)
    }
}
