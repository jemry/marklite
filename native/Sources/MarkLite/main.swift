import AppKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    var mainController: MainWindowController?

    private func ensureMainController() -> MainWindowController {
        if let existing = mainController {
            return existing
        }
        let controller = MainWindowController()
        mainController = controller
        controller.showWindow(nil)
        return controller
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()
        let controller = ensureMainController()
        NSApp.activate(ignoringOtherApps: true)

        // Support launching with one or multiple supported document arguments from terminal
        let args = CommandLine.arguments.dropFirst()
        let validPaths = args
            .filter { !$0.hasPrefix("-") && FileManager.default.fileExists(atPath: $0) }
            .map { URL(fileURLWithPath: $0).path }
        if !validPaths.isEmpty {
            controller.openFiles(paths: validPaths)
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        let paths = urls.filter(\.isFileURL).map(\.path)
        guard !paths.isEmpty else { return }
        let controller = ensureMainController()
        controller.openFiles(paths: paths)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { ensureMainController().showWindow(nil) }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    @objc private func menuNewTab() { ensureMainController().sendMenuAction("newTab") }
    @objc private func menuNew() { ensureMainController().sendMenuAction("new") }
    @objc private func menuOpen() { ensureMainController().sendMenuAction("open") }
    @objc private func menuSave() { mainController?.sendMenuAction("save") }
    @objc private func menuHistory() { mainController?.sendMenuAction("history") }
    @objc private func menuCloseTab() { mainController?.sendMenuAction("closeTab") }
    @objc private func menuExportPDF() { mainController?.sendMenuAction("exportPDF") }
    @objc private func menuToggleSource() { mainController?.sendMenuAction("toggleSource") }
    @objc private func menuPrevTab() { mainController?.sendMenuAction("prevTab") }
    @objc private func menuNextTab() { mainController?.sendMenuAction("nextTab") }
    @objc private func menuNavBack() { mainController?.sendMenuAction("navBack") }
    @objc private func menuNavForward() { mainController?.sendMenuAction("navForward") }
    @objc private func menuSettings() { ensureMainController().sendMenuAction("settings") }
    @objc private func menuCheckForUpdates() { ensureMainController().sendMenuAction("checkForUpdates") }
    @objc private func menuSelectAll() {
        if let keyWin = NSApp.keyWindow,
           let mainWin = mainController?.window,
           keyWin === mainWin {
            mainController?.sendMenuAction("selectAll")
            return
        }
        NSApp.sendAction(#selector(NSText.selectAll(_:)), to: nil, from: nil)
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于 MarkLite", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(withTitle: "检查更新…", action: #selector(menuCheckForUpdates), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "AI 与偏好设置...", action: #selector(menuSettings), keyEquivalent: ",")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏 MarkLite", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "退出 MarkLite", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu
        mainMenu.addItem(appMenuItem)

        // File Menu
        let fileMenuItem = NSMenuItem()
        let fileMenu = NSMenu(title: "文件")
        fileMenu.addItem(withTitle: "新建文档", action: #selector(menuNew), keyEquivalent: "n")
        fileMenu.addItem(withTitle: "新建标签页", action: #selector(menuNewTab), keyEquivalent: "t")
        fileMenu.addItem(withTitle: "打开...", action: #selector(menuOpen), keyEquivalent: "o")
        fileMenu.addItem(.separator())
        fileMenu.addItem(withTitle: "保存", action: #selector(menuSave), keyEquivalent: "s")
        fileMenu.addItem(withTitle: "版本历史与回退...", action: #selector(menuHistory), keyEquivalent: "y")
        fileMenu.addItem(withTitle: "关闭标签页", action: #selector(menuCloseTab), keyEquivalent: "w")
        fileMenu.addItem(.separator())
        fileMenu.addItem(withTitle: "导出为 PDF...", action: #selector(menuExportPDF), keyEquivalent: "p")
        fileMenuItem.submenu = fileMenu
        mainMenu.addItem(fileMenuItem)

        // Edit Menu (ensures native macOS ⌘C/⌘V/⌘X/⌘A/⌘Z work in WKWebView)
        let editMenuItem = NSMenuItem()
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(menuSelectAll), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        // View Menu
        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "视图")
        viewMenu.addItem(withTitle: "切换源码模式", action: #selector(menuToggleSource), keyEquivalent: "/")
        viewMenu.addItem(.separator())
        let prevTabItem = NSMenuItem(title: "上一个标签页", action: #selector(menuPrevTab), keyEquivalent: "[")
        prevTabItem.keyEquivalentModifierMask = [.command, .shift]
        viewMenu.addItem(prevTabItem)
        let nextTabItem = NSMenuItem(title: "下一个标签页", action: #selector(menuNextTab), keyEquivalent: "]")
        nextTabItem.keyEquivalentModifierMask = [.command, .shift]
        viewMenu.addItem(nextTabItem)
        viewMenu.addItem(.separator())
        let navBackItem = NSMenuItem(title: "后退到上一个访问标签", action: #selector(menuNavBack), keyEquivalent: "[")
        navBackItem.keyEquivalentModifierMask = [.command]
        viewMenu.addItem(navBackItem)
        let navForwardItem = NSMenuItem(title: "前进到下一个访问标签", action: #selector(menuNavForward), keyEquivalent: "]")
        navForwardItem.keyEquivalentModifierMask = [.command]
        viewMenu.addItem(navForwardItem)
        viewMenuItem.submenu = viewMenu
        mainMenu.addItem(viewMenuItem)

        NSApp.mainMenu = mainMenu
    }
}

@main
struct MarkLiteApp {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let delegate = AppDelegate()
        app.delegate = delegate
        app.run()
    }
}
