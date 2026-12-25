import AppKit
import CoreServices
import CryptoKit
import Foundation
import UniformTypeIdentifiers
import WebKit

@MainActor
final class WebBridge: NSObject, WKScriptMessageHandler {
    /// FSEvents watcher for the active project root (P2): pushes changed directories to the web layer
    private lazy var fsWatcher = ProjectFSWatcher { [weak self] root, relPaths in
        Task { @MainActor in
            self?.emitEvent("fsChanged", payload: ["root": root, "paths": relPaths])
        }
    }

    weak var webView: WKWebView?
    weak var window: NSWindow?
    var onReady: (() -> Void)?
    var onConfirmWindowClose: (() -> Void)?

    private var streamTasks: [String: Task<Void, Never>] = [:]
    /// Settings, sessions and history live in ~/.marklite. MARKLITE_CONFIG_DIR points them
    /// somewhere else, which lets automated checks run the real window without touching them.
    private let configDir: URL = {
        let fm = FileManager.default
        let override = ProcessInfo.processInfo.environment["MARKLITE_CONFIG_DIR"] ?? ""
        let dir = override.isEmpty
            ? fm.homeDirectoryForCurrentUser.appendingPathComponent(".marklite", isDirectory: true)
            : URL(fileURLWithPath: override, isDirectory: true)
        try? fm.createDirectory(
            at: dir,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )
        try? fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: dir.path)
        return dir
    }()

    private static let allowedImageExtensions: Set<String> = [
        "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif", "ico"
    ]

    private var draftAssetsDir: URL {
        let dir = configDir.appendingPathComponent("draft-assets", isDirectory: true)
        try? FileManager.default.createDirectory(
            at: dir,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )
        return dir
    }

    private var historyDir: URL {
        let dir = configDir.appendingPathComponent("history", isDirectory: true)
        try? FileManager.default.createDirectory(
            at: dir,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )
        return dir
    }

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
            if let win = window {
                let current = NSApp.currentEvent
                let isMouseDragOrDown = current?.type == .leftMouseDown || current?.type == .leftMouseDragged
                if let dragEvent = (isMouseDragOrDown ? current : nil) ?? (webView as? MarkLiteWebView)?.lastMouseDownEvent {
                    win.performDrag(with: dragEvent)
                }
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "toggleWindowZoom":
            if let win = window {
                let action = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "Maximize"
                if action == "Minimize" {
                    win.performMiniaturize(nil)
                } else if action != "None" {
                    win.zoom(nil)
                }
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "confirmCloseWindow":
            resolve(id: id, ok: true, data: ["ok": true])
            onConfirmWindowClose?()

        case "revealInFinder":
            guard let path = payload["path"] as? String, !path.isEmpty else {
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

        case "openHtmlInBrowser":
            guard let path = payload["path"] as? String, !path.isEmpty else {
                resolve(id: id, ok: false, data: "Missing path")
                return
            }
            let url = URL(fileURLWithPath: path).standardizedFileURL
            let ext = url.pathExtension.lowercased()
            guard (ext == "html" || ext == "htm"), FileManager.default.fileExists(atPath: url.path) else {
                resolve(id: id, ok: false, data: "Only existing .html/.htm files can be opened in browser")
                return
            }
            NSWorkspace.shared.open(url)
            resolve(id: id, ok: true, data: ["ok": true])

        case "openExternal":
            guard let raw = payload["url"] as? String,
                  let url = URL(string: raw),
                  let scheme = url.scheme?.lowercased(),
                  scheme == "http" || scheme == "https" else {
                resolve(id: id, ok: false, data: "Blocked non-HTTP(S) external URL")
                return
            }
            NSWorkspace.shared.open(url)
            resolve(id: id, ok: true, data: ["ok": true])

        case "saveImage":
            guard let base64 = payload["base64"] as? String,
                  let data = Data(base64Encoded: base64) else {
                resolve(id: id, ok: false, data: "Invalid image payload")
                return
            }
            let dir = (payload["dir"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let rawExt = ((payload["ext"] as? String) ?? "png").lowercased()
            let ext = Self.allowedImageExtensions.contains(rawExt) ? rawExt : "png"
            let isDraft = dir.isEmpty
            let targetAssetsDir = isDraft
                ? draftAssetsDir
                : URL(fileURLWithPath: dir).appendingPathComponent("assets", isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: targetAssetsDir, withIntermediateDirectories: true)
                let filename = "img-\(Int(Date().timeIntervalSince1970 * 1000)).\(ext)"
                let fileUrl = targetAssetsDir.appendingPathComponent(filename)
                try data.write(to: fileUrl, options: .atomic)
                resolve(id: id, ok: true, data: [
                    "relPath": isDraft ? "./.draft-assets/\(filename)" : "./assets/\(filename)",
                    "absPath": fileUrl.path,
                    "filename": filename,
                    "isDraft": isDraft
                ])
            } catch {
                resolve(id: id, ok: false, data: error.localizedDescription)
            }

        case "importExternalImage":
            guard let sourcePath = payload["sourcePath"] as? String, !sourcePath.isEmpty else {
                resolve(id: id, ok: false, data: "Missing sourcePath")
                return
            }
            let dir = (payload["dir"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            do {
                let imported = try copyImageIntoAssets(sourceUrl: URL(fileURLWithPath: sourcePath), targetDocDir: dir)
                resolve(id: id, ok: true, data: imported)
            } catch {
                resolve(id: id, ok: false, data: error.localizedDescription)
            }

        case "readClipboardImage":
            let dir = (payload["dir"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            let pb = NSPasteboard.general
            // 1. Check if user copied an image file in Finder (⌘C on a .png/.jpg/.webp/.svg)
            if let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
               let firstImg = urls.first(where: { Self.allowedImageExtensions.contains((($0 as NSURL).filePathURL ?? $0).pathExtension.lowercased()) }) {
                let resolved = (firstImg as NSURL).filePathURL ?? firstImg
                if let imported = try? copyImageIntoAssets(sourceUrl: resolved, targetDocDir: dir) {
                    var resp = imported
                    resp["found"] = true
                    resolve(id: id, ok: true, data: resp)
                    return
                }
            }
            // 2. Fallback: raw bitmap data on pasteboard (PNG or TIFF screenshot)
            var pngData = pb.data(forType: .png)
            if pngData == nil, let tiffData = pb.data(forType: .tiff),
               let rep = NSBitmapImageRep(data: tiffData) {
                pngData = rep.representation(using: .png, properties: [:])
            }
            if let data = pngData {
                let isDraft = dir.isEmpty
                let targetAssetsDir = isDraft
                    ? draftAssetsDir
                    : URL(fileURLWithPath: dir).appendingPathComponent("assets", isDirectory: true)
                do {
                    try FileManager.default.createDirectory(at: targetAssetsDir, withIntermediateDirectories: true)
                    let filename = "img-\(Int(Date().timeIntervalSince1970 * 1000)).png"
                    let fileUrl = targetAssetsDir.appendingPathComponent(filename)
                    try data.write(to: fileUrl, options: .atomic)
                    resolve(id: id, ok: true, data: [
                        "found": true,
                        "relPath": isDraft ? "./.draft-assets/\(filename)" : "./assets/\(filename)",
                        "absPath": fileUrl.path,
                        "filename": filename,
                        "isDraft": isDraft
                    ])
                } catch {
                    resolve(id: id, ok: true, data: ["found": false])
                }
                return
            }
            resolve(id: id, ok: true, data: ["found": false])

        case "migrateDraftImages":
            guard let targetDir = payload["targetDir"] as? String, !targetDir.isEmpty,
                  let filenames = payload["filenames"] as? [String] else {
                resolve(id: id, ok: true, data: ["migrated": []])
                return
            }
            let destAssets = URL(fileURLWithPath: targetDir).appendingPathComponent("assets", isDirectory: true)
            try? FileManager.default.createDirectory(at: destAssets, withIntermediateDirectories: true)
            var migrated: [String] = []
            for rawName in filenames {
                let safeName = URL(fileURLWithPath: rawName).lastPathComponent
                guard !safeName.isEmpty else { continue }
                let srcUrl = draftAssetsDir.appendingPathComponent(safeName)
                let dstUrl = destAssets.appendingPathComponent(safeName)
                if FileManager.default.fileExists(atPath: srcUrl.path) {
                    if !FileManager.default.fileExists(atPath: dstUrl.path) {
                        try? FileManager.default.copyItem(at: srcUrl, to: dstUrl)
                    }
                    try? FileManager.default.removeItem(at: srcUrl)
                    migrated.append(safeName)
                }
            }
            resolve(id: id, ok: true, data: ["migrated": migrated])

        case "chmOpen":
            // Opens a CHM help book; its pages are served afterwards through the mlchm:// scheme.
            guard let path = payload["path"] as? String, !path.isEmpty else {
                resolve(id: id, ok: false, data: "Missing path")
                return
            }
            Task.detached(priority: .userInitiated) { [weak self] in
                let result = Result { try ChmBookshelf.shared.open(path: path) }.map { opened -> [String: Any] in
                    let (bookId, book) = opened
                    return [
                        "id": bookId,
                        "pageCount": book.fileNames.filter(ChmFile.isPage).count,
                        "pages": book.fileNames.filter(ChmFile.isPage),
                        "defaultTopic": book.homeTopic()
                    ]
                }
                WebBridge.deliver(result, id: id, to: self)
            }

        case "chmToc":
            // The sitemap sits anywhere in the book, so reading it may mean decompressing part of it.
            guard let bookId = payload["id"] as? String, let book = ChmBookshelf.shared.book(id: bookId) else {
                resolve(id: id, ok: false, data: "Unknown book")
                return
            }
            Task.detached(priority: .userInitiated) { [weak self] in
                WebBridge.deliver(Result { try ["nodes": ChmBookshelf.plain(book.tableOfContents())] }, id: id, to: self)
            }

        case "chmExport":
            // Writes a whole book out as ordinary HTML files. The destination root is either
            // given (a project is open) or picked by the user; MARKLITE_CHM_EXPORT_DIR stands in
            // for the picker in automated runs.
            guard let bookId = payload["id"] as? String, let book = ChmBookshelf.shared.book(id: bookId) else {
                resolve(id: id, ok: false, data: "Unknown book")
                return
            }
            let chosen = (payload["destDir"] as? String) ?? ""
            let scripted = ProcessInfo.processInfo.environment["MARKLITE_CHM_EXPORT_DIR"] ?? ""
            if !chosen.isEmpty || !scripted.isEmpty {
                exportBook(book, belowRoot: chosen.isEmpty ? scripted : chosen, id: id)
            } else {
                let panel = NSOpenPanel()
                panel.canChooseFiles = false
                panel.canChooseDirectories = true
                panel.allowsMultipleSelection = false
                panel.message = "选择一个位置，帮助文档会导出到其中的新文件夹"
                panel.beginSheetModal(for: window ?? NSApp.mainWindow ?? NSWindow()) { [weak self] resp in
                    guard let self, resp == .OK, let url = panel.url else {
                        self?.resolve(id: id, ok: true, data: [:])
                        return
                    }
                    self.exportBook(book, belowRoot: url.path, id: id)
                }
            }

        case "chmRelease":
            if let bookId = payload["id"] as? String {
                ChmBookshelf.shared.release(id: bookId)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "readFile":
            guard let path = payload["path"] as? String, !path.isEmpty else {
                resolve(id: id, ok: false, data: "Missing path")
                return
            }
            let url = URL(fileURLWithPath: path)
            // A CHM book is binary and has its own viewer: never hand it out as text.
            if url.pathExtension.lowercased() == "chm" {
                resolve(id: id, ok: false, data: "CHM 帮助文档是二进制文件，请在 CHM 阅读器标签页中打开")
                return
            }
            do {
                let rawData = try Data(contentsOf: url)
                LocalDocAccessRegistry.shared.authorizeHtmlDocumentParent(url: url)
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
            guard let path = payload["path"] as? String, !path.isEmpty,
                  let content = payload["content"] as? String else {
                resolve(id: id, ok: false, data: "Missing path or content")
                return
            }
            let url = URL(fileURLWithPath: path)
            do {
                try FileTimes.writePreservingCreationDate(content, to: url)
                LocalDocAccessRegistry.shared.authorizeHtmlDocumentParent(url: url)
                var result: [String: Any] = ["ok": true]
                result.merge(FileTimes.times(atPath: path)) { _, new in new }
                resolve(id: id, ok: true, data: result)
            } catch {
                resolve(id: id, ok: false, data: error.localizedDescription)
            }

        case "statPath":
            guard let path = payload["path"] as? String, !path.isEmpty else {
                resolve(id: id, ok: false, data: "Missing path")
                return
            }
            let times = FileTimes.times(atPath: path)
            if times.isEmpty {
                resolve(id: id, ok: false, data: "无法读取文件信息")
            } else {
                resolve(id: id, ok: true, data: times)
            }

        case "listDir":
            guard let path = payload["path"] as? String, !path.isEmpty else {
                resolve(id: id, ok: true, data: [])
                return
            }
            let dirUrl = URL(fileURLWithPath: path)
            let fm = FileManager.default
            var entries: [[String: Any]] = []
            if let items = try? fm.contentsOfDirectory(at: dirUrl, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles]) {
                LocalDocAccessRegistry.shared.authorizeDirectory(url: dirUrl)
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
            panel.allowsMultipleSelection = true
            var types: [UTType] = [.plainText, .json, .html, .sourceCode, .xml, .yaml]
            for ext in ["md", "markdown", "mdx", "mdown", "mkd", "jsonc", "log", "html", "htm", "js", "mjs", "ts", "tsx", "jsx", "yaml", "yml", "toml", "sh", "py", "sql", "css"] {
                if let t = UTType(filenameExtension: ext), !types.contains(t) {
                    types.append(t)
                }
            }
            panel.allowedContentTypes = types
            panel.beginSheetModal(for: window ?? NSApp.mainWindow ?? NSWindow()) { [weak self] resp in
                if resp == .OK, !panel.urls.isEmpty {
                    for url in panel.urls {
                        LocalDocAccessRegistry.shared.authorizeHtmlDocumentParent(url: url)
                    }
                    let paths = panel.urls.map(\.path)
                    self?.resolve(id: id, ok: true, data: [
                        "path": paths[0],
                        "paths": paths
                    ])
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
                    LocalDocAccessRegistry.shared.authorizeDirectory(url: url)
                    self?.resolve(id: id, ok: true, data: ["path": url.path])
                } else {
                    self?.resolve(id: id, ok: true, data: [:])
                }
            }

        case "saveFileDialog":
            let defaultName = (payload["defaultName"] as? String) ?? "未命名.md"
            let panel = NSSavePanel()
            panel.nameFieldStringValue = defaultName
            panel.allowsOtherFileTypes = true
            let ext = URL(fileURLWithPath: defaultName).pathExtension.lowercased()
            if ext == "json" || ext == "jsonc" {
                panel.allowedContentTypes = [.json, .plainText]
            } else if ext == "txt" || ext == "log" {
                panel.allowedContentTypes = [.plainText]
            } else {
                panel.allowedContentTypes = [
                    UTType(filenameExtension: "md") ?? .plainText,
                    .plainText,
                    .json
                ]
            }
            panel.beginSheetModal(for: window ?? NSApp.mainWindow ?? NSWindow()) { [weak self] resp in
                if resp == .OK, let url = panel.url {
                    LocalDocAccessRegistry.shared.authorizeHtmlDocumentParent(url: url)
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
                writeRestrictedFile(data: data, to: cfgUrl)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "loadSession":
            let sessionUrl = configDir.appendingPathComponent("session.json")
            if let data = try? Data(contentsOf: sessionUrl),
               let obj = try? JSONSerialization.jsonObject(with: data) {
                resolve(id: id, ok: true, data: obj)
            } else {
                resolve(id: id, ok: true, data: [:])
            }

        case "saveSession":
            let sessionUrl = configDir.appendingPathComponent("session.json")
            if let session = payload["session"],
               let data = try? JSONSerialization.data(withJSONObject: session, options: [.prettyPrinted]) {
                writeRestrictedFile(data: data, to: sessionUrl)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "loadProjects":
            let projectsUrl = configDir.appendingPathComponent("projects.json")
            if let data = try? Data(contentsOf: projectsUrl),
               let obj = try? JSONSerialization.jsonObject(with: data) {
                resolve(id: id, ok: true, data: obj)
            } else {
                resolve(id: id, ok: true, data: [:])
            }

        case "saveProjects":
            let projectsUrl = configDir.appendingPathComponent("projects.json")
            if let registry = payload["registry"],
               let data = try? JSONSerialization.data(withJSONObject: registry, options: [.prettyPrinted]) {
                writeRestrictedFile(data: data, to: projectsUrl)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "createEntry":
            let fm = FileManager.default
            guard let root = payload["root"] as? String,
                  let path = payload["path"] as? String,
                  let kind = payload["kind"] as? String,
                  isStrictlyInsideRoot(root: root, path: path) else {
                resolve(id: id, ok: false, data: "目标路径不在当前项目内")
                return
            }
            if fm.fileExists(atPath: path) {
                resolve(id: id, ok: false, data: "同名文件或文件夹已存在")
                return
            }
            do {
                if kind == "dir" {
                    try fm.createDirectory(atPath: path, withIntermediateDirectories: false)
                } else {
                    let content = (payload["content"] as? String) ?? ""
                    // .withoutOverwriting: never clobber a file created between the check above and this write
                    try Data(content.utf8).write(to: URL(fileURLWithPath: path), options: .withoutOverwriting)
                }
                resolve(id: id, ok: true, data: ["ok": true, "path": path])
            } catch {
                resolve(id: id, ok: false, data: "新建失败：\(error.localizedDescription)")
            }

        case "renamePath":
            let fm = FileManager.default
            guard let root = payload["root"] as? String,
                  let from = payload["from"] as? String,
                  let to = payload["to"] as? String,
                  isStrictlyInsideRoot(root: root, path: from),
                  isStrictlyInsideRoot(root: root, path: to) else {
                resolve(id: id, ok: false, data: "只能重命名当前项目内的文件或文件夹")
                return
            }
            // Compare canonical parents: standardizedFileURL strips /private only for paths that exist,
            // so an existing `from` and a not-yet-existing `to` would otherwise disagree (/tmp vs /private/tmp)
            let fromParent = (canonicalEntryPath(from) as NSString).deletingLastPathComponent
            let toParent = (canonicalEntryPath(to) as NSString).deletingLastPathComponent
            guard fromParent == toParent else {
                resolve(id: id, ok: false, data: "只能在同一目录内重命名")
                return
            }
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: from, isDirectory: &isDir) else {
                resolve(id: id, ok: false, data: "原文件不存在，可能已被移动或删除")
                return
            }
            // Case-only rename (a.md -> A.md) on case-insensitive APFS reports the target as existing
            let caseOnly = from != to && from.lowercased() == to.lowercased()
            if fm.fileExists(atPath: to) && !caseOnly {
                resolve(id: id, ok: false, data: "同名文件或文件夹已存在")
                return
            }
            // Metadata keys depend on path standardization, which differs once a path stops existing:
            // capture every old key BEFORE moving, while the files are still there
            var relFiles: [String] = [""]
            if isDir.boolValue {
                relFiles = []
                if let walker = fm.enumerator(atPath: from) {
                    while let rel = walker.nextObject() as? String {
                        var childIsDir: ObjCBool = false
                        if fm.fileExists(atPath: (from as NSString).appendingPathComponent(rel), isDirectory: &childIsDir),
                           !childIsDir.boolValue {
                            relFiles.append(rel)
                        }
                    }
                }
            }
            let join = { (base: String, rel: String) in rel.isEmpty ? base : (base as NSString).appendingPathComponent(rel) }
            let oldKeys = relFiles.map { metadataKeys(for: join(from, $0)) }
            do {
                if caseOnly {
                    let tmp = from + ".marklite-rename-\(UUID().uuidString.prefix(8))"
                    try fm.moveItem(atPath: from, toPath: tmp)
                    try fm.moveItem(atPath: tmp, toPath: to)
                } else {
                    try fm.moveItem(atPath: from, toPath: to)
                }
            } catch {
                resolve(id: id, ok: false, data: "重命名失败：\(error.localizedDescription)")
                return
            }
            // Version history & sidecar annotations are keyed by path: carry them over to the new path(s)
            for (i, rel) in relFiles.enumerated() {
                migratePathKeyedMetadata(old: oldKeys[i], new: metadataKeys(for: join(to, rel)))
            }
            resolve(id: id, ok: true, data: ["ok": true, "path": to])

        case "trashPath":
            guard let root = payload["root"] as? String,
                  let path = payload["path"] as? String,
                  isStrictlyInsideRoot(root: root, path: path) else {
                resolve(id: id, ok: false, data: "只能删除当前项目内的文件或文件夹")
                return
            }
            do {
                try FileManager.default.trashItem(at: URL(fileURLWithPath: path), resultingItemURL: nil)
                resolve(id: id, ok: true, data: ["ok": true])
            } catch {
                resolve(id: id, ok: false, data: "移到废纸篓失败：\(error.localizedDescription)")
            }

        case "searchProject":
            guard let root = payload["root"] as? String, !root.isEmpty,
                  let query = payload["query"] as? String, !query.isEmpty else {
                resolve(id: id, ok: false, data: "缺少搜索参数")
                return
            }
            var rootIsDir: ObjCBool = false
            guard FileManager.default.fileExists(atPath: root, isDirectory: &rootIsDir), rootIsDir.boolValue else {
                resolve(id: id, ok: false, data: "项目目录不存在")
                return
            }
            let limits = payload["limits"] as? [String: Any] ?? [:]
            let params = ProjectSearchParams(
                root: root,
                query: query,
                caseSensitive: (payload["caseSensitive"] as? Bool) ?? false,
                exts: Set(((payload["exts"] as? [String]) ?? []).map { $0.lowercased() }),
                ignoredDirs: Set((payload["ignoredDirs"] as? [String]) ?? []),
                maxMatches: (limits["maxMatches"] as? Int) ?? 500,
                maxFiles: (limits["maxFiles"] as? Int) ?? 200,
                maxFileBytes: (limits["maxFileBytes"] as? Int) ?? 2 * 1024 * 1024
            )
            // Scan off the main thread so a large project never freezes the UI
            Task.detached(priority: .userInitiated) { [weak self] in
                let result = ProjectSearcher.run(params)
                guard let bridge = self else { return }
                await bridge.deliverSearchResult(id: id, result: result)
            }

        case "watchProject":
            var rootIsDir: ObjCBool = false
            guard let root = payload["root"] as? String,
                  FileManager.default.fileExists(atPath: root, isDirectory: &rootIsDir), rootIsDir.boolValue else {
                fsWatcher.stop()
                resolve(id: id, ok: false, data: "项目目录不存在")
                return
            }
            LocalDocAccessRegistry.shared.authorizeDirectory(path: root)
            fsWatcher.start(root: root)
            resolve(id: id, ok: true, data: ["ok": true])

        case "unwatchProject":
            fsWatcher.stop()
            resolve(id: id, ok: true, data: ["ok": true])

        case "loadSidecarAnnotations":
            let rawPath = (payload["path"] as? String) ?? ""
            let annDir = configDir.appendingPathComponent("annotations", isDirectory: true)
            let primaryUrl = annDir.appendingPathComponent("\(safeSidecarKey(path: rawPath)).json")
            let legacyUrl = annDir.appendingPathComponent("\(legacySidecarKey(path: rawPath)).json")
            if let data = try? Data(contentsOf: primaryUrl),
               let obj = try? JSONSerialization.jsonObject(with: data) {
                resolve(id: id, ok: true, data: obj)
            } else if let data = try? Data(contentsOf: legacyUrl),
                      let obj = try? JSONSerialization.jsonObject(with: data) {
                resolve(id: id, ok: true, data: obj)
            } else {
                resolve(id: id, ok: true, data: ["items": []])
            }

        case "saveSidecarAnnotations":
            let annDir = configDir.appendingPathComponent("annotations", isDirectory: true)
            try? FileManager.default.createDirectory(
                at: annDir,
                withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700]
            )
            let rawPath = (payload["path"] as? String) ?? ""
            let url = annDir.appendingPathComponent("\(safeSidecarKey(path: rawPath)).json")
            let obj: [String: Any] = ["version": 1, "items": payload["items"] ?? []]
            if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]) {
                writeRestrictedFile(data: data, to: url)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "loadVersionHistory":
            let rawKey = (payload["key"] as? String) ?? ""
            let url = historyDir.appendingPathComponent("\(resolveHistoryFileKey(rawKey)).json")
            if let data = try? Data(contentsOf: url),
               let obj = try? JSONSerialization.jsonObject(with: data) {
                resolve(id: id, ok: true, data: obj)
            } else {
                resolve(id: id, ok: true, data: ["snapshots": []])
            }

        case "saveVersionHistory":
            let rawKey = (payload["key"] as? String) ?? ""
            let url = historyDir.appendingPathComponent("\(resolveHistoryFileKey(rawKey)).json")
            let obj: [String: Any] = ["version": 1, "snapshots": payload["snapshots"] ?? []]
            if let data = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]) {
                writeRestrictedFile(data: data, to: url)
            }
            resolve(id: id, ok: true, data: ["ok": true])

        case "migrateVersionHistory":
            let fromKey = (payload["fromKey"] as? String) ?? ""
            let toKey = (payload["toKey"] as? String) ?? ""
            if !fromKey.isEmpty, !toKey.isEmpty {
                let srcUrl = historyDir.appendingPathComponent("\(resolveHistoryFileKey(fromKey)).json")
                let dstUrl = historyDir.appendingPathComponent("\(resolveHistoryFileKey(toKey)).json")
                if FileManager.default.fileExists(atPath: srcUrl.path) {
                    if FileManager.default.fileExists(atPath: dstUrl.path) {
                        try? FileManager.default.removeItem(at: dstUrl)
                    }
                    try? FileManager.default.moveItem(at: srcUrl, to: dstUrl)
                }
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
                    LocalDocAccessRegistry.shared.authorizeHtmlDocumentParent(url: url)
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

        case "getAppVersion":
            resolve(id: id, ok: true, data: ["version": UpdateChecker.currentVersion])

        case "checkForUpdates":
            UpdateChecker.checkLatestRelease { [weak self] result in
                Task { @MainActor [weak self] in
                    switch result {
                    case .success(let info):
                        self?.resolve(id: id, ok: true, data: info.toDictionary())
                    case .failure(let err):
                        self?.resolve(id: id, ok: false, data: err.localizedDescription)
                    }
                }
            }

        default:
            resolve(id: id, ok: false, data: "Unknown action: \(action)")
        }
    }

    private func copyImageIntoAssets(sourceUrl: URL, targetDocDir: String) throws -> [String: Any] {
        let stdSource = sourceUrl.standardizedFileURL
        let ext = stdSource.pathExtension.lowercased()
        guard Self.allowedImageExtensions.contains(ext),
              FileManager.default.fileExists(atPath: stdSource.path) else {
            throw NSError(domain: "MarkLite", code: 415, userInfo: [NSLocalizedDescriptionKey: "不支持的图片格式"])
        }
        let isDraft = targetDocDir.isEmpty
        let targetAssetsDir = isDraft
            ? draftAssetsDir
            : URL(fileURLWithPath: targetDocDir).appendingPathComponent("assets", isDirectory: true)
        try FileManager.default.createDirectory(at: targetAssetsDir, withIntermediateDirectories: true)

        // If the image already sits inside targetDocDir/assets, reuse it directly without duplicating!
        if !isDraft, stdSource.deletingLastPathComponent().standardizedFileURL.path == targetAssetsDir.standardizedFileURL.path {
            let existingName = stdSource.lastPathComponent
            return [
                "relPath": "./assets/\(existingName)",
                "absPath": stdSource.path,
                "filename": existingName,
                "isDraft": false
            ]
        }

        let stem = stdSource.deletingPathExtension().lastPathComponent
            .replacingOccurrences(of: "[^A-Za-z0-9._\\-\\u4e00-\\u9fa5]", with: "-", options: .regularExpression)
            .prefix(32)
        let suffix = Int(Date().timeIntervalSince1970 * 1000) % 100000
        let filename = "\(stem.isEmpty ? "img" : String(stem))-\(suffix).\(ext)"
        let dstUrl = targetAssetsDir.appendingPathComponent(filename)
        try FileManager.default.copyItem(at: stdSource, to: dstUrl)
        return [
            "relPath": isDraft ? "./.draft-assets/\(filename)" : "./assets/\(filename)",
            "absPath": dstUrl.path,
            "filename": filename,
            "isDraft": isDraft
        ]
    }

    private func deliverSearchResult(id: String, result: ProjectSearchResult) {
        resolve(id: id, ok: true, data: [
            "matches": result.hits.map {
                ["path": $0.path, "line": $0.line, "column": $0.column,
                 "length": $0.length, "occurrence": $0.occurrence, "text": $0.text] as [String: Any]
            },
            "fileCount": result.fileCount,
            "truncated": result.truncated
        ])
    }

    /// Canonical form of `path`: symlinks resolved in the parent only, so a not-yet-existing leaf still
    /// canonicalizes and a symlink leaf itself (rather than its target) is what gets renamed/trashed.
    private func canonicalEntryPath(_ path: String) -> String {
        let url = URL(fileURLWithPath: path).standardizedFileURL
        let parent = url.deletingLastPathComponent().resolvingSymlinksInPath().path
        return (parent as NSString).appendingPathComponent(url.lastPathComponent)
    }

    /// True when `path` lies strictly inside `root` (never the root itself), after resolving symlinks.
    private func isStrictlyInsideRoot(root: String, path: String) -> Bool {
        guard !root.isEmpty, !path.isEmpty else { return false }
        let r = URL(fileURLWithPath: root).standardizedFileURL.resolvingSymlinksInPath().path
        let p = canonicalEntryPath(path)
        guard p != r else { return false }
        let prefix = r.hasSuffix("/") ? r : r + "/"
        return p.hasPrefix(prefix)
    }

    private func metadataKeys(for path: String) -> (history: String, sidecar: String) {
        (resolveHistoryFileKey(path), safeSidecarKey(path: path))
    }

    private func migratePathKeyedMetadata(old: (history: String, sidecar: String), new: (history: String, sidecar: String)) {
        let fm = FileManager.default
        let annDir = configDir.appendingPathComponent("annotations", isDirectory: true)
        let pairs: [(URL, URL)] = [
            (historyDir.appendingPathComponent("\(old.history).json"),
             historyDir.appendingPathComponent("\(new.history).json")),
            (annDir.appendingPathComponent("\(old.sidecar).json"),
             annDir.appendingPathComponent("\(new.sidecar).json"))
        ]
        for (src, dst) in pairs where fm.fileExists(atPath: src.path) {
            if fm.fileExists(atPath: dst.path) { try? fm.removeItem(at: dst) }
            try? fm.moveItem(at: src, to: dst)
        }
    }

    private func resolveHistoryFileKey(_ rawKey: String) -> String {
        if rawKey.hasPrefix("draft_") {
            let safe = rawKey.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
            return String(safe.prefix(80))
        }
        return safeSidecarKey(path: rawKey)
    }

    private func writeRestrictedFile(data: Data, to url: URL) {
        try? data.write(to: url, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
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
        guard let url = URL(string: endpoint),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else {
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
                        self?.streamTasks.removeValue(forKey: streamId)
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

    /// Unpacks a book in the background into a new folder below `root`, named after the book file.
    private func exportBook(_ book: ChmFile, belowRoot root: String, id: String) {
        Task.detached(priority: .userInitiated) { [weak self] in
            WebBridge.deliver(
                Result { () -> [String: Any] in
                    let directory = ChmFile.exportDirectory(forBookAt: book.filePath, below: root)
                    let count = try book.exportFiles(to: URL(fileURLWithPath: directory, isDirectory: true))
                    LocalDocAccessRegistry.shared.authorizeDirectory(path: directory)
                    return ["dir": directory, "count": count]
                },
                id: id,
                to: self
            )
        }
    }

    /// Answers a request whose work was done off the main actor.
    nonisolated private static func deliver<T>(_ result: Result<T, Error>, id: String, to bridge: WebBridge?) {
        Task { @MainActor in
            switch result {
            case .success(let data):
                bridge?.resolve(id: id, ok: true, data: data)
            case .failure(let error):
                bridge?.resolve(id: id, ok: false, data: (error as? ChmError)?.errorDescription ?? error.localizedDescription)
            }
        }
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
        let normalized = URL(fileURLWithPath: path).standardizedFileURL.path
        let digest = SHA256.hash(data: Data(normalized.utf8))
        let hex = digest.prefix(16).map { String(format: "%02x", $0) }.joined()
        let baseName = URL(fileURLWithPath: normalized)
            .lastPathComponent
            .replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
            .prefix(40)
        return "\(baseName)_\(hex)"
    }

    private func legacySidecarKey(path: String) -> String {
        let clean = path.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_")
        return String(clean.suffix(120))
    }
}


// MARK: - Project full-text search (P2)

struct ProjectSearchParams: Sendable {
    let root: String
    let query: String
    let caseSensitive: Bool
    let exts: Set<String>
    let ignoredDirs: Set<String>
    let maxMatches: Int
    let maxFiles: Int
    let maxFileBytes: Int
}

struct ProjectSearchHit: Sendable {
    let path: String
    let line: Int
    /// UTF-16 offset within `text`, matching JavaScript string indices
    let column: Int
    let length: Int
    let occurrence: Int
    let text: String
}

struct ProjectSearchResult: Sendable {
    var hits: [ProjectSearchHit] = []
    var fileCount = 0
    var truncated = false
}

enum ProjectSearcher {
    static let maxLineUnits = 500

    static func run(_ p: ProjectSearchParams) -> ProjectSearchResult {
        var result = ProjectSearchResult()
        let keys: [URLResourceKey] = [.isDirectoryKey, .isRegularFileKey, .fileSizeKey]
        guard let walker = FileManager.default.enumerator(
            at: URL(fileURLWithPath: p.root),
            includingPropertiesForKeys: keys,
            options: [.skipsHiddenFiles, .skipsPackageDescendants]
        ) else { return result }
        let options: NSString.CompareOptions = p.caseSensitive ? [] : [.caseInsensitive]

        while let url = walker.nextObject() as? URL {
            let values = try? url.resourceValues(forKeys: Set(keys))
            if values?.isDirectory == true {
                if p.ignoredDirs.contains(url.lastPathComponent) { walker.skipDescendants() }
                continue
            }
            guard values?.isRegularFile == true,
                  p.exts.contains(url.pathExtension.lowercased()),
                  (values?.fileSize ?? 0) <= p.maxFileBytes,
                  let content = try? String(contentsOf: url, encoding: .utf8) else { continue }

            var occurrence = 0
            var countedFile = false
            for (idx, raw) in content.components(separatedBy: "\n").enumerated() {
                var line = raw as NSString
                if line.hasSuffix("\r") { line = line.substring(to: line.length - 1) as NSString }
                var location = 0
                while location < line.length {
                    let found = line.range(of: p.query, options: options,
                                           range: NSRange(location: location, length: line.length - location))
                    if found.location == NSNotFound { break }
                    if !countedFile {
                        if result.fileCount >= p.maxFiles {
                            result.truncated = true
                            return result
                        }
                        countedFile = true
                        result.fileCount += 1
                    }
                    let (text, column) = clip(line, found)
                    result.hits.append(ProjectSearchHit(path: url.path, line: idx + 1, column: column,
                                                        length: found.length, occurrence: occurrence, text: text))
                    occurrence += 1
                    if result.hits.count >= p.maxMatches {
                        result.truncated = true
                        return result
                    }
                    location = found.location + max(found.length, 1)
                }
            }
        }
        return result
    }

    /// Cap very long lines around the match without splitting a composed character (e.g. emoji)
    private static func clip(_ line: NSString, _ r: NSRange) -> (String, Int) {
        if line.length <= maxLineUnits { return (line as String, r.location) }
        let start = line.rangeOfComposedCharacterSequence(at: max(0, r.location - 100)).location
        var end = min(line.length, max(start + maxLineUnits, r.location + r.length))
        if end < line.length { end = line.rangeOfComposedCharacterSequence(at: end).location }
        return (line.substring(with: NSRange(location: start, length: end - start)), r.location - start)
    }
}

// MARK: - FSEvents watcher (P2)

final class ProjectFSWatcher {
    private var stream: FSEventStreamRef?
    /// Root exactly as the web layer registered it (echoed back so stale events can be told apart)
    private var root = ""
    /// realpath(3) of the root: FSEvents reports resolved paths (e.g. /private/tmp, not /tmp)
    private var realRoot = ""
    private let onChange: (String, [String]) -> Void

    init(onChange: @escaping (String, [String]) -> Void) {
        self.onChange = onChange
    }

    private static func realPath(_ path: String) -> String {
        guard let resolved = realpath(path, nil) else { return path }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    /// Event paths relative to the watched root ("" for the root itself); paths outside it are dropped
    fileprivate func relativize(_ paths: [String]) -> [String] {
        let base = realRoot.hasSuffix("/") ? realRoot : realRoot + "/"
        return paths.compactMap { raw in
            let p = raw.hasSuffix("/") ? String(raw.dropLast()) : raw
            if p == realRoot { return "" }
            return p.hasPrefix(base) ? String(p.dropFirst(base.count)) : nil
        }
    }

    deinit {
        stop()
    }

    func start(root: String) {
        stop()
        self.root = root
        self.realRoot = Self.realPath(root)
        var context = FSEventStreamContext(
            version: 0,
            info: Unmanaged.passUnretained(self).toOpaque(),
            retain: nil, release: nil, copyDescription: nil
        )
        let callback: FSEventStreamCallback = { _, info, count, eventPaths, _, _ in
            guard let info else { return }
            let watcher = Unmanaged<ProjectFSWatcher>.fromOpaque(info).takeUnretainedValue()
            let paths = (unsafeBitCast(eventPaths, to: NSArray.self) as? [String]) ?? []
            let rels = watcher.relativize(Array(paths.prefix(count)))
            if !rels.isEmpty { watcher.onChange(watcher.root, rels) }
        }
        guard let created = FSEventStreamCreate(
            kCFAllocatorDefault, callback, &context, [realRoot] as CFArray,
            FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.3,
            FSEventStreamCreateFlags(kFSEventStreamCreateFlagUseCFTypes | kFSEventStreamCreateFlagNoDefer)
        ) else { return }
        FSEventStreamSetDispatchQueue(created, DispatchQueue.main)
        FSEventStreamStart(created)
        stream = created
    }

    func stop() {
        guard let s = stream else { return }
        FSEventStreamStop(s)
        FSEventStreamInvalidate(s)
        FSEventStreamRelease(s)
        stream = nil
    }
}
