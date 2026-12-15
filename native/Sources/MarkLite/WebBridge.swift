import AppKit
import Foundation
import UniformTypeIdentifiers
import WebKit

@MainActor
final class WebBridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?
    weak var window: NSWindow?
    var onReady: (() -> Void)?

    private var streamTasks: [String: Task<Void, Never>] = [:]
    private let configDir: URL = {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".marklite", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let id = body["id"] as? String,
              let action = body["action"] as? String else { return }
        let payload = body["payload"] as? [String: Any] ?? [:]

        switch action {
        case "ready":
            resolve(id: id, ok: true, data: ["ok": true])
            onReady?()

        case "startDrag":
            if let win = window, let ev = NSApp.currentEvent {
                win.performDrag(with: ev)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "revealInFinder":
            guard let path = payload["path"] as? String else {
                resolve(id: id, ok: false, data: "Missing path")
                return
            }
            let url = URL(fileURLWithPath: path)
            var isDir: ObjCBool = false
            if FileManager.default.fileExists(atPath: path, isDirectory: &isDir) {
                if isDir.boolValue {
                    NSWorkspace.shared.open(url)
                } else {
                    NSWorkspace.shared.activateFileViewerSelecting([url])
                }
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "openExternal":
            if let raw = payload["url"] as? String, let url = URL(string: raw) {
                NSWorkspace.shared.open(url)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "saveImage":
            guard let dir = payload["dir"] as? String,
                  let base64 = payload["base64"] as? String,
                  let data = Data(base64Encoded: base64) else {
                resolve(id: id, ok: false, data: "Invalid image payload")
                return
            }
            let ext = (payload["ext"] as? String) ?? "png"
            let assetsDir = URL(fileURLWithPath: dir).appendingPathComponent("assets", isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: assetsDir, withIntermediateDirectories: true)
                let filename = "img-\(Int(Date().timeIntervalSince1970 * 1000)).\(ext)"
                let fileUrl = assetsDir.appendingPathComponent(filename)
                try data.write(to: fileUrl, options: .atomic)
                resolve(id: id, ok: true, data: [
                    "relPath": "./assets/\(filename)",
                    "absPath": fileUrl.path
                ])
            } catch {
                resolve(id: id, ok: false, data: error.localizedDescription)
            }

        case "readFile":
            guard let path = payload["path"] as? String else {
                resolve(id: id, ok: false, data: "Missing path")
                return
            }
            let url = URL(fileURLWithPath: path)
            do {
                let rawData = try Data(contentsOf: url)
                let gb18030 = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
                let content = String(data: rawData, encoding: .utf8)
                    ?? String(data: rawData, encoding: gb18030)
                    ?? String(decoding: rawData, as: UTF8.self)
                resolve(id: id, ok: true, data: [
                    "content": content,
                    "name": url.lastPathComponent,
                    "dir": url.deletingLastPathComponent().path
                ])
            } catch {
                resolve(id: id, ok: false, data: error.localizedDescription)
            }

        case "writeFile":
            guard let path = payload["path"] as? String,
                  let content = payload["content"] as? String else {
                resolve(id: id, ok: false, data: "Missing path or content")
                return
            }
            let url = URL(fileURLWithPath: path)
            do {
                try content.write(to: url, atomically: true, encoding: .utf8)
                resolve(id: id, ok: true, data: ["ok": true])
            } catch {
                resolve(id: id, ok: false, data: error.localizedDescription)
            }

        case "listDir":
            guard let path = payload["path"] as? String else {
                resolve(id: id, ok: true, data: [])
                return
            }
            let dirUrl = URL(fileURLWithPath: path)
            let fm = FileManager.default
            var entries: [[String: Any]] = []
            if let items = try? fm.contentsOfDirectory(at: dirUrl, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles]) {
                for item in items.sorted(by: { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }) {
                    let isDir = (try? item.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) ?? false
                    entries.append([
                        "name": item.lastPathComponent,
                        "path": item.path,
                        "isDir": isDir
                    ])
                }
            }
            resolve(id: id, ok: true, data: entries)

        case "openFileDialog":
            let panel = NSOpenPanel()
            panel.canChooseFiles = true
            panel.canChooseDirectories = false
            panel.allowsMultipleSelection = false
            panel.allowedContentTypes = [UTType.plainText, UTType(filenameExtension: "md") ?? .plainText, UTType(filenameExtension: "markdown") ?? .plainText]
            panel.beginSheetModal(for: window ?? NSApp.mainWindow ?? NSWindow()) { [weak self] resp in
                if resp == .OK, let url = panel.url {
                    self?.resolve(id: id, ok: true, data: ["path": url.path])
                } else {
                    self?.resolve(id: id, ok: true, data: [:])
                }
            }

        case "openFolderDialog":
            let panel = NSOpenPanel()
            panel.canChooseFiles = false
            panel.canChooseDirectories = true
            panel.allowsMultipleSelection = false
            panel.beginSheetModal(for: window ?? NSApp.mainWindow ?? NSWindow()) { [weak self] resp in
                if resp == .OK, let url = panel.url {
                    self?.resolve(id: id, ok: true, data: ["path": url.path])
                } else {
                    self?.resolve(id: id, ok: true, data: [:])
                }
            }

        case "saveFileDialog":
            let panel = NSSavePanel()
            panel.nameFieldStringValue = (payload["defaultName"] as? String) ?? "未命名.md"
            panel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
            panel.beginSheetModal(for: window ?? NSApp.mainWindow ?? NSWindow()) { [weak self] resp in
                if resp == .OK, let url = panel.url {
                    self?.resolve(id: id, ok: true, data: [
                        "path": url.path,
                        "name": url.lastPathComponent,
                        "dir": url.deletingLastPathComponent().path
                    ])
                } else {
                    self?.resolve(id: id, ok: true, data: [:])
                }
            }

        case "loadConfig":
            let cfgUrl = configDir.appendingPathComponent("config.json")
            if let data = try? Data(contentsOf: cfgUrl),
               let obj = try? JSONSerialization.jsonObject(with: data) {
                resolve(id: id, ok: true, data: obj)
            } else {
                resolve(id: id, ok: true, data: [:])
            }

        case "saveConfig":
            let cfgUrl = configDir.appendingPathComponent("config.json")
            if let cfg = payload["config"],
               let data = try? JSONSerialization.data(withJSONObject: cfg, options: [.prettyPrinted]) {
                try? data.write(to: cfgUrl, options: .atomic)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "loadSidecarAnnotations":
            let key = safeSidecarKey(path: (payload["path"] as? String) ?? "")
            let url = configDir.appendingPathComponent("annotations", isDirectory: true).appendingPathComponent("\(key).json")
            if let data = try? Data(contentsOf: url),
               let obj = try? JSONSerialization.jsonObject(with: data) {
                resolve(id: id, ok: true, data: obj)
            } else {
                resolve(id: id, ok: true, data: ["items": []])
            }

        case "saveSidecarAnnotations":
            let annDir = configDir.appendingPathComponent("annotations", isDirectory: true)
            try? FileManager.default.createDirectory(at: annDir, withIntermediateDirectories: true)
            let key = safeSidecarKey(path: (payload["path"] as? String) ?? "")
            let url = annDir.appendingPathComponent("\(key).json")
            let obj: [String: Any] = ["version": 1, "items": payload["items"] ?? []]
            if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]) {
                try? data.write(to: url, options: .atomic)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "exportPDF":
            let title = (payload["title"] as? String) ?? "document"
            let panel = NSSavePanel()
            panel.nameFieldStringValue = "\(title).pdf"
            panel.allowedContentTypes = [.pdf]
            panel.beginSheetModal(for: window ?? NSApp.mainWindow ?? NSWindow()) { [weak self] resp in
                guard resp == .OK, let url = panel.url, let wv = self?.webView else {
                    self?.resolve(id: id, ok: true, data: ["ok": false])
                    return
                }
                wv.createPDF { result in
                    switch result {
                    case .success(let pdfData):
                        try? pdfData.write(to: url, options: .atomic)
                        self?.resolve(id: id, ok: true, data: ["ok": true])
                    case .failure(let err):
                        self?.resolve(id: id, ok: false, data: err.localizedDescription)
                    }
                }
            }

        case "exportHTML":
            let title = (payload["title"] as? String) ?? "document"
            let html = (payload["html"] as? String) ?? ""
            let panel = NSSavePanel()
            panel.nameFieldStringValue = "\(title).html"
            panel.allowedContentTypes = [.html]
            panel.beginSheetModal(for: window ?? NSApp.mainWindow ?? NSWindow()) { [weak self] resp in
                if resp == .OK, let url = panel.url {
                    try? html.write(to: url, atomically: true, encoding: .utf8)
                    self?.resolve(id: id, ok: true, data: ["ok": true])
                } else {
                    self?.resolve(id: id, ok: true, data: ["ok": false])
                }
            }

        case "aiStream":
            startAiStream(id: id, payload: payload)

        case "aiCancel":
            if let streamId = payload["streamId"] as? String {
                streamTasks[streamId]?.cancel()
                streamTasks.removeValue(forKey: streamId)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        default:
            resolve(id: id, ok: false, data: "Unknown action: \(action)")
        }
    }

    private func startAiStream(id: String, payload: [String: Any]) {
        guard let streamId = payload["streamId"] as? String,
              let provider = payload["provider"] as? [String: Any],
              let baseUrl = provider["baseUrl"] as? String,
              let model = provider["model"] as? String,
              let messages = payload["messages"] as? [[String: Any]] else {
            resolve(id: id, ok: false, data: "Invalid AI stream payload")
            return
        }
        let apiKey = (provider["apiKey"] as? String) ?? ""
        resolve(id: id, ok: true, data: ["ok": true])

        if apiKey.isEmpty && !baseUrl.contains("127.0.0.1") && !baseUrl.contains("localhost") {
            emitEvent("aiChunk", payload: [
                "streamId": streamId,
                "delta": "请先点击右上角「⚙ 设置 → 模型池」填入对应模型的 API Key（本地 Ollama 无需真实 Key）。"
            ])
            emitEvent("aiDone", payload: ["streamId": streamId])
            return
        }

        let endpoint = baseUrl.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/chat/completions"
        guard let url = URL(string: endpoint) else {
            emitEvent("aiError", payload: ["streamId": streamId, "error": "无效的 Base URL: \(endpoint)"])
            return
        }

        let task = Task { [weak self] in
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if !apiKey.isEmpty {
                req.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
            }
            let bodyObj: [String: Any] = ["model": model, "messages": messages, "stream": true]
            req.httpBody = try? JSONSerialization.data(withJSONObject: bodyObj)

            do {
                let (bytes, response) = try await URLSession.shared.bytes(for: req)
                if let http = response as? HTTPURLResponse, http.statusCode >= 400 {
                    var errText = ""
                    for try await line in bytes.lines { errText += line }
                    await MainActor.run {
                        self?.emitEvent("aiError", payload: ["streamId": streamId, "error": "HTTP \(http.statusCode): \(errText.prefix(240))"])
                    }
                    return
                }
                for try await line in bytes.lines {
                    if Task.isCancelled { break }
                    let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard trimmed.hasPrefix("data:") else { continue }
                    let dataPart = trimmed.dropFirst(5).trimmingCharacters(in: .whitespaces)
                    if dataPart == "[DONE]" { break }
                    if let d = dataPart.data(using: .utf8),
                       let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                       let choices = obj["choices"] as? [[String: Any]],
                       let delta = choices.first?["delta"] as? [String: Any],
                       let content = delta["content"] as? String, !content.isEmpty {
                        await MainActor.run {
                            self?.emitEvent("aiChunk", payload: ["streamId": streamId, "delta": content])
                        }
                    }
                }
                await MainActor.run {
                    self?.streamTasks.removeValue(forKey: streamId)
                    self?.emitEvent("aiDone", payload: ["streamId": streamId])
                }
            } catch {
                if !Task.isCancelled {
                    await MainActor.run {
                        self?.streamTasks.removeValue(forKey: streamId)
                        self?.emitEvent("aiError", payload: ["streamId": streamId, "error": error.localizedDescription])
                    }
                }
            }
        }
        streamTasks[streamId] = task
    }

    func emitEvent(_ event: String, payload: Any) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "window.__mlEvent && window.__mlEvent(\(quoteJS(event)), \(json));"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    private func resolve(id: String, ok: Bool, data: Any) {
        let json: String
        if let str = data as? String {
            json = quoteJS(str)
        } else if let d = try? JSONSerialization.data(withJSONObject: data),
                  let s = String(data: d, encoding: .utf8) {
            json = s
        } else {
            json = "null"
        }
        let js = "window.__mlResolve && window.__mlResolve(\(quoteJS(id)), \(ok ? "true" : "false"), \(json));"
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    private func quoteJS(_ s: String) -> String {
        if let d = try? JSONSerialization.data(withJSONObject: [s]),
           let arr = String(data: d, encoding: .utf8) {
            return String(arr.dropFirst().dropLast())
        }
        return "\"\""
    }

    private func safeSidecarKey(path: String) -> String {
        let clean = path.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_")
        return String(clean.suffix(120))
    }
}
