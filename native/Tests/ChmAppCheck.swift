import AppKit
import CryptoKit
import WebKit

// Drives the real MarkLite window against a CHM book: the web page, the bridge, the mlchm:// scheme
// and the viewer. scripts/test_chm_app.sh builds it with every app source but main.swift and runs
// it with MARKLITE_CONFIG_DIR pointing at a throwaway directory, so the user's own settings,
// sessions and history are never touched.
//
//   CHM_SAMPLE=/path/to/book.chm   the book to open
//   CHM_SHOT=/path/out.png         where to save a picture of the viewer (optional)
//   CHM_RESTORE=1                  do not open anything: expect the tab back from the saved session
@main
struct ChmAppCheck {
    static func main() {
        let app = NSApplication.shared
        // A background process: the test window appears, but the Dock and the keyboard are left alone.
        app.setActivationPolicy(.accessory)
        let runner = ChmAppRunner()
        app.delegate = runner
        app.run()
    }
}

@MainActor
final class ChmAppRunner: NSObject, NSApplicationDelegate {
    private var controller: MainWindowController!
    private var checks = 0
    private var failures = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        let env = ProcessInfo.processInfo.environment
        guard let isolated = env["MARKLITE_CONFIG_DIR"], !isolated.isEmpty else {
            FileHandle.standardError.write(Data("拒绝运行：未设置 MARKLITE_CONFIG_DIR，否则会碰到真实的配置和会话。\n".utf8))
            exit(2)
        }
        guard let sample = env["CHM_SAMPLE"], !sample.isEmpty, FileManager.default.fileExists(atPath: sample) else {
            FileHandle.standardError.write(Data("需要 CHM_SAMPLE=/path/to/book.chm\n".utf8))
            exit(2)
        }
        controller = MainWindowController()
        controller.showWindow(nil)
        Task { @MainActor in
            await self.run(sample: sample, isolated: isolated, restore: env["CHM_RESTORE"] == "1", shot: env["CHM_SHOT"] ?? "")
            self.controller.window?.orderOut(nil)
            if self.failures == 0 {
                print("✅ CHM 阅读器端到端检查通过（\(self.checks) 项断言）")
            } else {
                print("❌ CHM 阅读器端到端检查失败：\(self.failures) / \(self.checks) 项断言未通过")
            }
            exit(self.failures == 0 ? 0 : 1)
        }
    }

    // MARK: - The scenario

    private func run(sample: String, isolated: String, restore: Bool, shot: String) async {
        let webView = controller.webView
        var state = await waitFor(webView, timeout: 30, "网页加载完成") { $0.ready }
        // With a fresh configuration the app sees "version 0.0.0" and puts its update dialog up.
        // Wait for that dialog and dismiss it, or it would cover the reader in the screenshots.
        // (It is only waited for: not getting one is fine, so a timeout is not a failure.)
        let deadline = Date().addingTimeInterval(6)
        var now = await readState(webView)
        while !now.updateDialog && Date() < deadline {
            try? await Task.sleep(nanoseconds: 100_000_000)
            now = await readState(webView)
        }
        await dismissUpdateDialog(webView)

        if restore {
            // A fresh process with the same settings: the book must come back as a read-only tab.
            state = await waitFor(webView, timeout: 30, "会话恢复后 CHM 标签页重新出现") { !$0.viewerHidden && $0.links > 0 }
            if state.viewerHidden {
                // Why it did not come back: what is on screen.
                let tabs = (try? await webView.evaluateJavaScript("Array.from(document.querySelectorAll('.ml-tab-item')).map(t => t.textContent.trim()).join(' | ')")) as? String
                print("  观察｜恢复超时：界面上的标签页 \(tabs ?? "?")；当前高亮标签 \(state.activeTab)")
            }
            check(!state.viewerHidden && state.links > 0, "重启后 CHM 标签页从会话里恢复（\(state.links) 个目录项）")
            check(state.src.hasPrefix("mlchm://"), "恢复后的页面地址走 mlchm 协议：\(state.src)")
            check(state.pill == "CHM", "恢复后工具栏显示 CHM 而不是编辑器：\(state.pill)")
            await dismissUpdateDialog(webView)
            if !shot.isEmpty { await snapshot(webView, to: shot.replacingOccurrences(of: ".png", with: "-restored.png")) }

            // The last tab that used the book is closed: the book is handed back.
            let bookId = Self.bookId(fromUrl: state.src)
            controller.sendMenuAction("closeTab")
            let closed = await waitFor(webView, timeout: 10, "关闭 CHM 标签页") { $0.viewerHidden }
            check(closed.viewerHidden, "关闭标签页后 CHM 工作区隐藏")
            let released = await waitNative(timeout: 10, "释放帮助文档") { ChmBookshelf.shared.book(id: bookId) == nil }
            check(released, "没有标签页再用这本书后，它在内存里被释放")
        } else {
            let before = Self.digest(ofFile: sample)
            controller.bridge.emitEvent("openFile", payload: ["path": sample])
            state = await waitFor(webView, timeout: 30, "打开 CHM 并显示出目录") { !$0.viewerHidden && $0.links > 0 && $0.src.hasPrefix("mlchm://") }
            check(!state.viewerHidden, "CHM 工作区显示出来")
            check(state.links > 1, "目录渲染了多条：\(state.links)")
            check(state.pill == "CHM", "格式标签为 CHM：\(state.pill)")
            check(state.copyHidden, "「复制全文」按钮隐藏（没有全文可复制）")
            check(state.editorsHidden, "代码编辑器与 Markdown 编辑器都隐藏")
            check(state.active == 1, "目录里恰好一行高亮为当前页：\(state.active)")
            check(state.tabs == 1, "打开的第一个文件顶替了欢迎页：\(state.tabs) 个标签")
            check(Self.shows(state.src, page: state.first), "首屏是目录的第一页（书的默认页）：\(state.src)")

            // The page itself lives in a sandboxed frame the page script cannot look into;
            // a picture of the window is the evidence that it rendered.
            try? await Task.sleep(nanoseconds: 900_000_000)
            if !shot.isEmpty { await snapshot(webView, to: shot) }

            let firstPage = state.src
            _ = try? await webView.evaluateJavaScript(
                "document.querySelectorAll('#ml-chm-toc-tree .ml-chm-toc-link[data-page]')[1].click()")
            state = await waitFor(webView, timeout: 10, "点击目录第二项后换页") { $0.src != firstPage }
            let secondPage = state.src
            check(state.src != firstPage && Self.shows(state.src, page: state.second), "点击目录项后跳到对应页：\(state.src)")
            check(state.active == 1, "换页后高亮跟随：\(state.active)")

            _ = try? await webView.evaluateJavaScript(
                "(() => { const f = document.getElementById('ml-chm-toc-filter'); f.value = 'zz-no-such-topic'; f.dispatchEvent(new Event('input')); })()")
            state = await waitFor(webView, timeout: 10, "筛选无结果") { $0.links == 0 }
            check(state.links == 0, "筛选词无匹配时目录清空")
            _ = try? await webView.evaluateJavaScript(
                "(() => { const f = document.getElementById('ml-chm-toc-filter'); f.value = ''; f.dispatchEvent(new Event('input')); })()")
            state = await waitFor(webView, timeout: 10, "清除筛选") { $0.links > 1 }
            check(state.links > 1 && state.active == 1, "清除筛选后目录与高亮恢复")

            // A link inside the page loads another page into the frame. The frame cannot be scripted
            // from here (it is sandboxed), so the address is set for it the way such a navigation ends up.
            let bookId = Self.bookId(fromUrl: state.src)
            let inPageTarget = ChmBookshelf.url(bookId: bookId, path: state.fifth).absoluteString
            let quoted = (try? JSONSerialization.data(withJSONObject: [inPageTarget])).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
            _ = try? await webView.evaluateJavaScript("document.getElementById('ml-chm-frame').src = \(quoted)[0]")
            state = await waitFor(webView, timeout: 10, "页面内跳转后目录高亮跟随") { $0.activePage == $0.fifth }
            check(!state.fifth.isEmpty && state.activePage == state.fifth, "页面内跳到另一页后，目录高亮跟到那一页：\(state.activePage)")
            check(state.active == 1, "页面内跳转后仍只有一行高亮：\(state.active)")

            // The one thing that must never happen: a save reaching the help file.
            controller.sendMenuAction("save")
            state = await waitFor(webView, timeout: 10, "保存被拒绝并提示") { !$0.toast.isEmpty }
            check(state.toast.contains("只读"), "在 CHM 标签页按保存被拒绝：\(state.toast)")
            check(Self.digest(ofFile: sample) == before, "帮助文件的内容一字未变（保存前后哈希相同）")

            controller.sendMenuAction("newTab")
            state = await waitFor(webView, timeout: 10, "新建标签页") { $0.viewerHidden }
            check(state.viewerHidden, "切到别的标签页时 CHM 工作区隐藏")
            controller.sendMenuAction("prevTab")
            state = await waitFor(webView, timeout: 10, "切回 CHM 标签页") { !$0.viewerHidden && $0.links > 1 }
            check(!state.viewerHidden && state.links > 1 && state.active == 1, "切回后目录与高亮还在")
            check(state.src == inPageTarget, "切回后仍停在刚才读到的那一页：\(state.src)")

            _ = try? await webView.evaluateJavaScript("document.getElementById('btn-chm-toc-toggle').click()")
            let folded = (try? await webView.evaluateJavaScript(
                "document.getElementById('ml-chm-workspace').classList.contains('toc-hidden')")) as? Bool
            check(folded == true, "「目录」按钮能收起目录")
            _ = try? await webView.evaluateJavaScript("document.getElementById('btn-chm-toc-toggle').click()")

            // The tab has to survive a restart, so it must be in the saved session.
            let sessionFile = URL(fileURLWithPath: isolated).appendingPathComponent("session.json")
            let persisted = await waitNative(timeout: 10, "会话落盘") {
                let text = (try? String(contentsOf: sessionFile, encoding: .utf8)) ?? ""
                return text.contains("chm") && text.range(of: "\"format\"\\s*:\\s*\"chm\"", options: .regularExpression) != nil
            }
            check(persisted, "会话文件里记下了 CHM 标签页")
            await dismissUpdateDialog(webView)
            if !shot.isEmpty { await snapshot(webView, to: shot.replacingOccurrences(of: ".png", with: "-second.png")) }

            // Export: the whole book as ordinary files, every one identical to what the book yields.
            let exportRoot = ProcessInfo.processInfo.environment["MARKLITE_CHM_EXPORT_DIR"] ?? ""
            if !exportRoot.isEmpty {
                let book = ChmBookshelf.shared.book(id: Self.bookId(fromUrl: state.src))
                _ = try? await webView.evaluateJavaScript("document.getElementById('btn-chm-export').click()")
                state = await waitFor(webView, timeout: 30, "导出完成并提示") { $0.toast.contains("已导出") }
                check(state.toast.contains("已导出"), "导出完成后提示位置：\(state.toast)")
                let directory = ChmFile.exportDirectory(forBookAt: sample, below: exportRoot)
                var different: [String] = []
                var compared = 0
                var identical = 0
                var converted = 0
                if let book {
                    for name in book.fileNames {
                        let onDisk = FileManager.default.contents(atPath: (directory as NSString).appendingPathComponent(name)).map(Data.init)
                        let inBook = try? book.data(for: name)
                        compared += 1
                        if onDisk == inBook {
                            identical += 1
                        } else if let onDisk, let inBook, ChmFile.isEditableText(name), String(data: onDisk, encoding: .utf8) != nil,
                                  ChmFile.exportedBytes(of: inBook) == onDisk {
                            converted += 1
                        } else {
                            different.append(name)
                        }
                    }
                }
                check(compared > 0 && different.isEmpty, "导出的 \(compared) 个文件正确：\(identical) 个逐字节一致，\(converted) 个由 GB2312 转成 UTF-8（不一致：\(different.prefix(3))）")
                check(FileManager.default.fileExists(atPath: directory), "导出目录存在：\((directory as NSString).lastPathComponent)")

                // The book's first page is opened as a tab of its own, like any other HTML file.
                let homeName = ((book?.homeTopic() ?? "") as NSString).lastPathComponent
                state = await waitFor(webView, timeout: 15, "导出后打开首页") { $0.pill == "HTML" && $0.viewerHidden }
                check(state.pill == "HTML", "导出后书的首页以 HTML 标签页打开：\(state.activeTab)")
                check(state.activeTab.contains(homeName), "打开的是书的首页：\(homeName)")

                // Back on the book: the reader is as it was.
                let homePath = (directory as NSString).appendingPathComponent(book?.homeTopic() ?? "")
                await probeAnnotations(webView, isolated: isolated, pageFile: homePath)

                // The exported page is the last tab; the book is the first one.
                _ = try? await webView.evaluateJavaScript("document.querySelector('.ml-tab-item').click()")
                state = await waitFor(webView, timeout: 10, "切回 CHM 标签页") { !$0.viewerHidden && $0.links > 1 }
                check(!state.viewerHidden && state.links > 1 && state.pill == "CHM", "从导出的页面切回阅读器，目录还在")
                let settled = await waitNative(timeout: 10, "会话记下当前标签页") { Self.activeFormat(in: sessionFile) == "chm" }
                check(settled, "切回阅读器后，会话里当前标签页是 CHM")
            }

            // The tab is deliberately left open: the next launch has to bring it back from the session.
        }
    }

    // MARK: - What "adding a comment" does on an exported page today

    /// Tries to comment on the exported page the way a reader would, in the preview and in the
    /// source, and reports what happens. The source path is asserted: it is the one that works.
    private func probeAnnotations(_ webView: WKWebView, isolated: String, pageFile: String) async {
        let before = Self.digest(ofFile: pageFile)

        let commentShortcut = "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', shiftKey: true, metaKey: true, bubbles: true }))"

        // 1. Preview, which is how an HTML file opens: the rendered page.
        var found = false
        if #available(macOS 12.3, *), let result = try? await webView.find("隐私声明", configuration: WKFindConfiguration()) {
            found = result.matchFound
        }
        _ = try? await webView.evaluateJavaScript(commentShortcut)
        try? await Task.sleep(nanoseconds: 400_000_000)
        let composerShown = (try? await webView.evaluateJavaScript("!document.getElementById('ml-ann-composer').classList.contains('hidden')")) as? Bool
        let previewToast = await readState(webView).toast
        print("  观察｜预览模式：网页视图查找选中文字=\(found ? "成功" : "未找到")，按「添加评论」→ 弹出输入框=\(composerShown == true ? "是" : "否")，提示=「\(previewToast)」")

        // 2. Source: the same file as HTML source.
        _ = try? await webView.evaluateJavaScript("document.getElementById('btn-html-preview-toggle').click()")
        _ = await waitFor(webView, timeout: 10, "切到源码模式") { $0.sourceShown }
        let picked = (try? await webView.evaluateJavaScript(
            "(() => { const ta = document.getElementById('ml-code-editor'); ta.focus(); const i = ta.value.indexOf('隐私声明'); ta.setSelectionRange(i, i + 4); return i >= 0 ? '1' : '0'; })()")) as? String
        _ = try? await webView.evaluateJavaScript(commentShortcut)
        let composer = await waitFor(webView, timeout: 10, "源码模式下弹出评论输入框") { $0.composerShown }
        check(picked == "1" && composer.composerShown, "源码模式：在源码里选中文字后能弹出评论输入框")
        _ = try? await webView.evaluateJavaScript(
            "(() => { document.getElementById('ml-ann-composer').querySelector('textarea').value = '接口要在网关做鉴权'; document.getElementById('ml-comp-save').click(); })()")
        let saved = await waitFor(webView, timeout: 10, "评论出现在批注栏") { $0.marks == 1 }
        check(saved.marks == 1, "源码模式：评论保存后出现在批注栏：\(saved.markText)")
        let annotationsDir = URL(fileURLWithPath: isolated).appendingPathComponent("annotations", isDirectory: true)
        let persisted = await waitNative(timeout: 10, "评论侧存") {
            let files = (try? FileManager.default.contentsOfDirectory(at: annotationsDir, includingPropertiesForKeys: nil)) ?? []
            return files.contains { (try? String(contentsOf: $0, encoding: .utf8))?.contains("接口要在网关做鉴权") == true }
        }
        check(persisted, "源码模式：评论存在应用自己的批注目录里")
        let after = Self.digest(ofFile: pageFile)
        if after != before {
            let data = FileManager.default.contents(atPath: pageFile) ?? Data()
            let text = String(data: data, encoding: .utf8) ?? ""
            print("  观察｜加评论后文件被重写：现在是\(text.isEmpty ? "非 UTF-8" : "合法的 UTF-8")，\(text.range(of: "charset=gb2312") != nil ? "页面仍声明 gb2312" : "页面未声明 gb2312")")
        }
        check(after == before, "加评论不改动导出的 HTML 文件")
    }

    // MARK: - Reading the page

    private struct PageState {
        var ready = false
        var viewerHidden = true
        var links = 0
        var first = ""
        var second = ""
        var fifth = ""
        var activePage = ""
        var src = ""
        var pill = ""
        var copyHidden = false
        var editorsHidden = false
        var active = 0
        var tabs = 0
        var activeTab = ""
        var toast = ""
        var composerShown = false
        var sourceShown = false
        var marks = 0
        var markText = ""
        var updateDialog = false

        init(_ raw: [String: Any]) {
            ready = raw["ready"] as? Bool ?? false
            viewerHidden = raw["hidden"] as? Bool ?? true
            links = raw["links"] as? Int ?? 0
            first = raw["first"] as? String ?? ""
            second = raw["second"] as? String ?? ""
            fifth = raw["fifth"] as? String ?? ""
            activePage = raw["activePage"] as? String ?? ""
            src = raw["src"] as? String ?? ""
            pill = raw["pill"] as? String ?? ""
            copyHidden = raw["copyHidden"] as? Bool ?? false
            editorsHidden = raw["editorsHidden"] as? Bool ?? false
            active = raw["active"] as? Int ?? 0
            tabs = raw["tabs"] as? Int ?? 0
            activeTab = raw["activeTab"] as? String ?? ""
            composerShown = raw["composerShown"] as? Bool ?? false
            sourceShown = raw["sourceShown"] as? Bool ?? false
            marks = raw["marks"] as? Int ?? 0
            markText = raw["markText"] as? String ?? ""
            toast = raw["toast"] as? String ?? ""
            updateDialog = raw["updateDialog"] as? Bool ?? false
        }
    }

    private static let stateScript = """
    (function () {
      const byId = (id) => document.getElementById(id);
      const links = document.querySelectorAll('#ml-chm-toc-tree .ml-chm-toc-link[data-page]');
      const shown = (el) => el && !el.classList.contains('hidden');
      return JSON.stringify({
        ready: typeof window.__mlEvent === 'function' && Boolean(byId('ml-chm-frame')) && Boolean(byId('ml-toast')),
        hidden: byId('ml-chm-workspace').classList.contains('hidden'),
        links: links.length,
        first: links[0] ? links[0].dataset.page : '',
        second: links[1] ? links[1].dataset.page : '',
        fifth: links[4] ? links[4].dataset.page : '',
        activePage: (document.querySelector('#ml-chm-toc-tree .ml-chm-toc-row.active .ml-chm-toc-link[data-page]') || { dataset: {} }).dataset.page || '',
        src: byId('ml-chm-frame').getAttribute('src') || '',
        pill: byId('ml-format-pill').textContent,
        copyHidden: byId('btn-code-copy').classList.contains('hidden'),
        editorsHidden: byId('ml-code-workspace').classList.contains('hidden') && byId('ml-editor-mount').classList.contains('hidden'),
        active: document.querySelectorAll('#ml-chm-toc-tree .ml-chm-toc-row.active').length,
        tabs: document.querySelectorAll('.ml-tab-item').length,
        activeTab: (() => { const t = document.querySelector('.ml-tab-item.active'); return t ? t.textContent.trim() : ''; })(),
        composerShown: Boolean(byId('ml-ann-composer')) && !byId('ml-ann-composer').classList.contains('hidden'),
        sourceShown: Boolean(byId('ml-code-workspace')) && !byId('ml-code-workspace').classList.contains('hidden') && !byId('ml-code-editor').classList.contains('hidden'),
        marks: document.querySelectorAll('#marks-list .ml-mark-card').length,
        markText: (() => { const c = document.querySelector('#marks-list .ml-mark-card'); return c ? c.textContent.trim().slice(0, 60) : ''; })(),
        toast: shown(byId('ml-toast')) ? byId('ml-toast').textContent : '',
        updateDialog: shown(byId('ml-update-modal'))
      });
    })()
    """

    private func readState(_ webView: WKWebView) async -> PageState {
        let raw = (try? await webView.evaluateJavaScript(Self.stateScript)) as? String
        guard let raw, let data = raw.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return PageState([:]) }
        return PageState(object)
    }

    private func waitFor(_ webView: WKWebView, timeout: TimeInterval, _ what: String, until condition: @escaping (PageState) -> Bool) async -> PageState {
        let deadline = Date().addingTimeInterval(timeout)
        var state = await readState(webView)
        while !condition(state) && Date() < deadline {
            try? await Task.sleep(nanoseconds: 100_000_000)
            state = await readState(webView)
        }
        if !condition(state) { fail("等待超时：\(what)（状态：链接 \(state.links)，地址 \(state.src)）") }
        return state
    }

    private func waitNative(timeout: TimeInterval, _ what: String, until condition: @escaping @MainActor () -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if condition() { return true }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        return condition()
    }

    private func snapshot(_ webView: WKWebView, to path: String) async {
        let configuration = WKSnapshotConfiguration()
        let image: NSImage? = await withCheckedContinuation { continuation in
            webView.takeSnapshot(with: configuration) { image, _ in continuation.resume(returning: image) }
        }
        guard let image, let tiff = image.tiffRepresentation,
              let bitmap = NSBitmapImageRep(data: tiff),
              let png = bitmap.representation(using: .png, properties: [:]) else {
            fail("无法截取阅读器画面")
            return
        }
        do {
            try png.write(to: URL(fileURLWithPath: path))
            print("阅读器画面已保存：\(path)")
        } catch {
            fail("保存画面失败：\(error)")
        }
    }

    // MARK: - Assertions and helpers

    private func check(_ ok: Bool, _ what: String) {
        checks += 1
        if ok {
            print("  ✓ \(what)")
        } else {
            fail(what)
        }
    }

    private func fail(_ what: String) {
        checks += 1
        failures += 1
        FileHandle.standardError.write(Data("✗ \(what)\n".utf8))
    }

    /// The format of the tab a saved session would open on, wherever the sessions live in the file.
    private static func activeFormat(in sessionFile: URL) -> String {
        guard let data = try? Data(contentsOf: sessionFile),
              let object = try? JSONSerialization.jsonObject(with: data) else { return "" }
        func search(_ value: Any, depth: Int) -> String? {
            if depth > 6 { return nil }
            if let dict = value as? [String: Any], let tabs = dict["tabs"] as? [[String: Any]], !tabs.isEmpty {
                let index = (dict["activeIndex"] as? Int) ?? 0
                if tabs.indices.contains(index), let format = tabs[index]["format"] as? String { return format }
            }
            if let dict = value as? [String: Any] {
                for child in dict.values {
                    if let found = search(child, depth: depth + 1) { return found }
                }
                return nil
            }
            if let array = value as? [Any] {
                for child in array {
                    if let found = search(child, depth: depth + 1) { return found }
                }
            }
            return nil
        }
        return search(object, depth: 0) ?? ""
    }

    private static func digest(ofFile path: String) -> String {
        guard let data = FileManager.default.contents(atPath: path) else { return "" }
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    /// The book id is the host of a page address: `mlchm://<id>/<page>`.
    private static func bookId(fromUrl url: String) -> String {
        guard let components = URLComponents(string: url), let host = components.host else { return "" }
        return host
    }

    /// Whether an `mlchm://` address points at `page` (path names are percent-encoded in addresses).
    private static func shows(_ url: String, page: String) -> Bool {
        guard let decoded = url.removingPercentEncoding, !page.isEmpty else { return false }
        return decoded.hasSuffix("/" + page)
    }

    private func dismissUpdateDialog(_ webView: WKWebView) async {
        _ = try? await webView.evaluateJavaScript(
            "(() => { const m = document.getElementById('ml-update-modal'); if (m && !m.classList.contains('hidden')) document.getElementById('btn-update-later').click(); })()")
    }
}
