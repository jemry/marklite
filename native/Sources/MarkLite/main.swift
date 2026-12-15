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

        // Support launching with a .md file argument from terminal
        let args = CommandLine.arguments.dropFirst()
        if let first = args.first, !first.hasPrefix("-"), FileManager.default.fileExists(atPath: first) {
            controller.openFile(path: URL(fileURLWithPath: first).path)
        }
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        guard let url = urls.first else { return }
        let controller = ensureMainController()
        controller.openFile(path: url.path)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { mainController?.showWindow(nil) }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    @objc private func menuNew() { mainController?.sendMenuAction("new") }
    @objc private func menuOpen() { mainController?.sendMenuAction("open") }
    @objc private func menuSave() { mainController?.sendMenuAction("save") }
    @objc private func menuExportPDF() { mainController?.sendMenuAction("exportPDF") }
    @objc private func menuToggleSource() { mainController?.sendMenuAction("toggleSource") }
    @objc private func menuSettings() { mainController?.sendMenuAction("settings") }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appMenuItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于 MarkLite", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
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
        fileMenu.addItem(withTitle: "新建", action: #selector(menuNew), keyEquivalent: "n")
        fileMenu.addItem(withTitle: "打开...", action: #selector(menuOpen), keyEquivalent: "o")
        fileMenu.addItem(.separator())
        fileMenu.addItem(withTitle: "保存", action: #selector(menuSave), keyEquivalent: "s")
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
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu
        mainMenu.addItem(editMenuItem)

        // View Menu
        let viewMenuItem = NSMenuItem()
        let viewMenu = NSMenu(title: "视图")
        viewMenu.addItem(withTitle: "切换源码模式", action: #selector(menuToggleSource), keyEquivalent: "/")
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
