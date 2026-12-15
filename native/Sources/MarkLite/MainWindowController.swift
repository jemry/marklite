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
        var relPath = url.path
        if relPath.isEmpty || relPath == "/" { relPath = "/index.html" }
        let fileUrl = webRoot.appendingPathComponent(String(relPath.dropFirst()))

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
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "json": return "application/json"
        default: return "application/octet-stream"
        }
    }
}

@MainActor
final class MainWindowController: NSWindowController {
    let webView: WKWebView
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

        let wv = WKWebView(frame: vibrancy.bounds, configuration: cfg)
        wv.autoresizingMask = [.width, .height]
        wv.setValue(false, forKey: "drawsBackground")
        vibrancy.addSubview(wv)
        win.contentView = vibrancy

        self.webView = wv
        super.init(window: win)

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
