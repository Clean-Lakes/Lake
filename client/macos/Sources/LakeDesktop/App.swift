import AppKit
import QuartzCore
import WebKit
import LakeUpdateCore
import LakeDesktopCore

@MainActor private final class WorkbenchWindow: NSWindow {
    var shouldStartDrag: (NSEvent) -> Bool = { _ in false }
    private var dragStart: (mouse: NSPoint, origin: NSPoint)?
    private var zoomingHeaderClick = false
    override func sendEvent(_ event: NSEvent) {
        // Consume header drags before WKContentView turns them into web selection gestures.
        if event.type == .leftMouseDown { dragStart = nil; zoomingHeaderClick = false }
        if event.type == .leftMouseDown, isMovable, !styleMask.contains(.fullScreen), shouldStartDrag(event) {
            makeKeyAndOrderFront(nil)
            if event.clickCount == 2 {
                zoomingHeaderClick = true
                performZoom(nil)
                return
            }
            dragStart = (convertPoint(toScreen: event.locationInWindow), frame.origin)
            return
        }
        if zoomingHeaderClick {
            if event.type == .leftMouseUp { zoomingHeaderClick = false; return }
            if event.type == .leftMouseDragged { return }
        }
        if let start = dragStart {
            if event.type == .leftMouseDragged {
                let mouse = convertPoint(toScreen: event.locationInWindow)
                setFrameOrigin(NSPoint(x: start.origin.x + mouse.x - start.mouse.x,
                                       y: start.origin.y + mouse.y - start.mouse.y))
                return
            }
            if event.type == .leftMouseUp { dragStart = nil; return }
        }
        super.sendEvent(event)
    }
}

@MainActor private final class WorkbenchContentView: NSView {
    private let webView: WKWebView
    var inspectorViewportWidth: CGFloat? {
        didSet { resizeWebView() }
    }

    init(webView: WKWebView) {
        self.webView = webView
        super.init(frame: .zero)
        wantsLayer = true
        layer?.masksToBounds = true
        addSubview(webView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func resizeSubviews(withOldSize oldSize: NSSize) {
        resizeWebView()
    }

    private func resizeWebView() {
        let size = NSSize(width: inspectorViewportWidth ?? bounds.width, height: bounds.height)
        if webView.frame.size != size { webView.setFrameSize(size) }
    }
}

@MainActor final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var workbenchContent: WorkbenchContentView!
    private let backend = Backend()
    private var groupNotifications: GroupNotifications?
    private var notificationBridgeReady = false
    private var pendingGroup: GroupNotificationTarget?
    private let updater = Updater()
    private let profile = DesktopProfile(bundleIdentifier: Bundle.main.bundleIdentifier)
    private var modelPanel: ModelPanelHosting?
    private var origin: URL?
    private var terminating = false
    private var stopKernelRequested = false
    private var ready = false
    private var inspectorExpansion: InspectorWindowExpansion?
    private struct InspectorTransition {
        let id: Int
        let open: Bool
        let closed: NSRect
        let expanded: NSRect
        var target: NSRect { open ? expanded : closed }
    }
    private var inspectorTransition: InspectorTransition?
    private var inspectorRequestID = 0
    private var inspectorAnimation: WindowDisplayClock?
    private var inspectorAnimationReply: ((Any?, String?) -> Void)?
    private var dragRegions: [NSRect] = []
    private var dragExcluded: [NSRect] = []

    func applicationWillFinishLaunching(_ notification: Notification) {
        guard backend.backendRuntime == "typescript", Bundle.main.bundleIdentifier != nil else { return }
        let notifications = GroupNotifications()
        notifications.isVisible = { [weak self] in
            guard let window = self?.window else { return false }
            return NSApp.isActive && window.isKeyWindow && window.isVisible && !window.isMiniaturized
                && window.occlusionState.contains(.visible)
        }
        notifications.open = { [weak self] group in
            self?.pendingGroup = group
            self?.openPendingGroup()
        }
        groupNotifications = notifications
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // LaunchServices can open the app more than once. Keep one owner of the backend and updater.
        if let existing = NSRunningApplication.runningApplications(withBundleIdentifier: Bundle.main.bundleIdentifier ?? "com.cleanlakes.lake.desktop")
            .first(where: { $0.processIdentifier != getpid() }) {
            existing.activate(options: [.activateIgnoringOtherApps])
            NSApp.terminate(nil)
            return
        }
        refreshApplicationIcon()
        if profile.isDevelopment { NSApp.dockTile.badgeLabel = "DEV" }
        installMenu()
        let config = makeWorkbenchWebConfiguration()
        if let projectID = UserDefaults.standard.string(forKey: "LakeWorkspaceProjectId"),
           let data = try? JSONEncoder().encode(projectID), let json = String(data: data, encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(source: "window.lakeWorkspaceProjectId = \(json);", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        if let appearance = UserDefaults.standard.string(forKey: "LakeAppearance"),
           ["light", "dark", "system"].contains(appearance) {
            config.userContentController.addUserScript(WKUserScript(source: "window.lakeAppearance = '\(appearance)';", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        if let widths = UserDefaults.standard.dictionary(forKey: "LakeWorkbenchWidths"),
           JSONSerialization.isValidJSONObject(widths), let data = try? JSONSerialization.data(withJSONObject: widths),
           let json = String(data: data, encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(source: "window.lakeWorkbenchWidths = \(json);", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        // Native chrome applies even when attaching to an independently running older Go service.
        let headerControlsInset = 16
        let modernWindowCorners = ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 26
        let windowCornerRadius = modernWindowCorners ? 22 : 10
        let windowCornerShape = modernWindowCorners ? "superellipse(1.5)" : "round"
        let chrome = """
        document.documentElement.classList.add('lake-native');
        if (\(modernWindowCorners) && !CSS.supports('corner-shape', 'superellipse(1.5)')) {
          document.documentElement.classList.add('lake-corner-fallback');
        }
        const style = document.createElement('style');
        style.textContent = `
          html.lake-native { --lake-titlebar-height: 52px; --radius-window: \(windowCornerRadius)px; --corner-window: \(windowCornerShape); }
          .lake-native .sidebar { padding-top: var(--lake-titlebar-height); }
          .lake-native .workspace:not(.has-floating-header) .workspace-header { min-height: var(--lake-titlebar-height); padding-right: \(headerControlsInset)px; }
          /* Web update and terminal controls share the same header inset. */
          .lake-native .terminal-panel-header { min-height: var(--lake-titlebar-height); padding-right: \(headerControlsInset)px; }
          .lake-native .session-edit, .lake-native .session-more { background: transparent; }
        `;
        document.head.appendChild(style);
        // 已有独立 Go 服务可能仍提供旧页面；同样保留菜单焦点直到 click 完成。
        document.addEventListener('mousedown', event => {
          if (event.button === 0 && event.target instanceof Element && event.target.closest('.resource-add-menu [role="menuitem"]')) {
            event.preventDefault();
          }
        }, true);
        """
        config.userContentController.addUserScript(WKUserScript(source: chrome, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        if profile.isDevelopment {
            let developmentBadge = """
            document.documentElement.classList.add('lake-development');
            const badgeStyle = document.createElement('style');
            badgeStyle.textContent = '.lake-development .brand::after { content: "DEV"; font: 600 10px system-ui; padding: 3px 5px; border: 1px solid var(--border); border-radius: 4px; color: var(--text-secondary); }';
            document.head.appendChild(badgeStyle);
            document.title = 'Lake Dev';
            """
            config.userContentController.addUserScript(WKUserScript(source: developmentBadge, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        config.userContentController.add(self, name: "lakeChrome")
        if groupNotifications != nil { config.userContentController.add(self, name: "lakeGroupNotifications") }
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "lakeInspectorWindow")
        let inspectorBridge = """
        window.lakeInspectorWindow = {
          setOpen: open => window.webkit.messageHandlers.lakeInspectorWindow.postMessage({open}),
          prepare: (open, width, docked) => window.webkit.messageHandlers.lakeInspectorWindow.postMessage({action:'prepare', open, width, docked}),
          animate: (id, animate) => window.webkit.messageHandlers.lakeInspectorWindow.postMessage({action:'animate', id, animate})
        };
        """
        config.userContentController.addUserScript(WKUserScript(source: inspectorBridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "lakeWindowAttention")
        config.userContentController.addUserScript(WKUserScript(source: "window.lakeWindowAttention = {isReading: () => window.webkit.messageHandlers.lakeWindowAttention.postMessage({})};", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "lakeUpdates")
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "lakeModelPanel")
            config.userContentController.addUserScript(NativeModelPanel.bridge(role: "workbench"))
        }
        #endif
        let updateBridge = "window.lakeDesktopUpdates = {platform:'macOS', development:\(profile.isDevelopment ? "true" : "false"), command: action => window.webkit.messageHandlers.lakeUpdates.postMessage({action})};"
        config.userContentController.addUserScript(WKUserScript(source: updateBridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if let layoutURL = Bundle.main.url(forResource: "workbench-layout", withExtension: "js"),
           let layout = try? String(contentsOf: layoutURL, encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(source: layout, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        window = WorkbenchWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 840),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = backend.backendRuntime == "typescript" ? profile.name + " · TypeScript" : profile.name
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.toolbarStyle = .unified
        window.backgroundColor = NSColor(calibratedWhite: 252/255, alpha: 1)
        window.minSize = NSSize(width: 850, height: 600)
        workbenchContent = WorkbenchContentView(webView: webView)
        window.contentView = workbenchContent
        (window as? WorkbenchWindow)?.shouldStartDrag = { [weak self] event in
            guard let self, self.sameOrigin(self.webView.url) else { return false }
            let local = self.webView.convert(event.locationInWindow, from: nil)
            let point = NSPoint(x: local.x, y: self.webView.isFlipped ? local.y : self.webView.bounds.height - local.y)
            let height = max(40, self.window.frame.height - self.window.contentLayoutRect.height)
            return point.y >= 0 && point.y < height && point.x >= 96 && point.x <= self.webView.bounds.width - 72
                && self.dragRegions.contains(where: { $0.contains(point) })
                && !self.dragExcluded.contains(where: { $0.insetBy(dx: -2, dy: -2).contains(point) })
        }
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.setFrameAutosaveName("LakeWorkbench")
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        updater.changed = { [weak self] state in self?.renderUpdate(state) }
        renderUpdate(updater.state)
        updater.start()
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(updateAccessibilityChanged), name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
        updater.beforeInstall = { [weak self] in
            guard let self else { throw UpdateError.message("应用正在退出。") }
            let context = InstallContext(pid: self.backend.runtime?.pid ?? self.backend.process?.processIdentifier ?? 0, home: self.backend.home, data: self.backend.dataDirectory)
            guard await self.backend.stop() else { throw UpdateError.message("内核尚未排空退出，更新未安装，请稍后重试。") }
            return context
        }
        writeReceiptPID()
        Task {
            do {
                let url = try await backend.start { [weak self] pid in
                    if let receipt = self?.receiptURL() {
                        try? String(pid).data(using: .utf8)?.write(to: URL(fileURLWithPath: receipt.path + ".backend"), options: .atomic)
                    }
                }
                origin = backend.runtime?.url
                if let runtime = backend.runtime { groupNotifications?.connect(runtime) }
                webView.load(URLRequest(url: url))
            } catch {
                let alert = NSAlert()
                alert.messageText = "Lake 无法启动"
                alert.informativeText = error.localizedDescription
                alert.runModal()
                NSApp.terminate(nil)
            }
        }
    }
    private func refreshApplicationIcon() {
        // The updater replaces the bundle at the same path before relaunching. Load the
        // icon from this process's bundle so the Dock does not keep the previous one.
        guard let url = Bundle.main.url(forResource: "Lake", withExtension: "icns"),
              let icon = NSImage(contentsOf: url) else { return }
        NSApp.applicationIconImage = icon
        NSApp.dockTile.display()
    }
    private func installMenu() {
        let menu = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于 " + profile.name, action: #selector(about), keyEquivalent: "")
        if profile.allowsReleaseUpdates {
            appMenu.addItem(withTitle: "检测更新…", action: #selector(checkUpdates), keyEquivalent: "")
        }
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "显示工作台", action: #selector(showWorkbench), keyEquivalent: "")
        groupNotifications?.install(in: appMenu)
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出界面（后台继续）", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenu.addItem(withTitle: "停止内核并退出", action: #selector(stopKernelAndQuit), keyEquivalent: "")
        appItem.submenu = appMenu
        menu.addItem(appItem)
        let edit = NSMenuItem()
        let editMenu = NSMenu(title: "编辑")
        for (title, action, key) in [("撤销", Selector(("undo:")), "z"), ("剪切", #selector(NSText.cut(_:)), "x"),
                                     ("复制", #selector(NSText.copy(_:)), "c"), ("粘贴", #selector(NSText.paste(_:)), "v"),
                                     ("全选", #selector(NSText.selectAll(_:)), "a")] {
            editMenu.addItem(withTitle: title, action: action, keyEquivalent: key)
        }
        edit.submenu = editMenu
        menu.addItem(edit)
        NSApp.mainMenu = menu
    }
    @objc private func about() {
        NSApp.orderFrontStandardAboutPanel(options: [.applicationName: profile.name, .applicationVersion: updater.state.currentVersion])
    }
    @objc private func showWorkbench() {
        guard let window, !terminating else { return }
        BackgroundWindow.show(window)
    }
    private func openPendingGroup() {
        guard let group = pendingGroup, !terminating else { return }
        showWorkbench()
        guard notificationBridgeReady, sameOrigin(webView?.url) else { return }
        pendingGroup = nil
        webView.callAsyncJavaScript("return window.lakeOpenNotificationGroup?.(projectId, sessionId, noticeId) === true",
                                    arguments: ["projectId": group.projectId, "sessionId": group.sessionId,
                                                "noticeId": group.noticeId as Any? ?? NSNull()],
                                    in: nil, in: .page, completionHandler: nil)
    }
    @objc private func checkUpdates() {
        guard sameOrigin(webView?.url) else { return }
        showWorkbench()
        webView.evaluateJavaScript("window.dispatchEvent(new Event('lake-open-updates'));", completionHandler: nil)
    }
    private func renderUpdate(_ state: UpdateState) {
        guard sameOrigin(webView?.url), let data = try? JSONEncoder().encode(state),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('lake-desktop-update', {detail: \(json)}));", completionHandler: nil)
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        if message.name == "lakeWindowAttention" {
            guard message.webView === webView, message.frameInfo.isMainFrame,
                  sameOrigin(message.frameInfo.request.url) else { replyHandler(nil, "窗口状态不可用"); return }
            replyHandler(NSApp.isActive && window.isKeyWindow && window.occlusionState.contains(.visible), nil)
            return
        }
        if message.name == "lakeInspectorWindow" {
            guard message.webView === webView, message.frameInfo.isMainFrame,
                  sameOrigin(message.frameInfo.request.url), let body = message.body as? [String: Any] else {
                replyHandler(nil, "窗口请求不可用"); return
            }
            if body["action"] as? String == "animate" {
                guard let transition = inspectorTransition, body["id"] as? Int == transition.id,
                      inspectorAnimation == nil else { replyHandler(nil, "窗口请求已失效"); return }
                animateInspector(transition, animated: body["animate"] as? Bool == true, reply: replyHandler)
                return
            }
            guard let open = body["open"] as? Bool else { replyHandler(nil, "窗口请求不可用"); return }
            let width = body["width"] as? Double ?? 382
            let preparesViewport = body["action"] as? String == "prepare"
            let transition = prepareInspector(open, width: width.isFinite ? min(900, max(280, width)) : 382,
                preparesViewport: preparesViewport, docked: body["docked"] as? Bool == true)
            if preparesViewport {
                var result: [String: Any] = ["id": transition.id]
                if transition.expanded.width > transition.closed.width {
                    let viewport = inspectorViewport(transition.expanded)
                    workbenchContent.inspectorViewportWidth = viewport
                    result["pinnedViewportWidth"] = viewport
                }
                replyHandler(result, nil)
            } else {
                animateInspector(transition, animated: false, reply: replyHandler)
            }
            return
        }
        #if compiler(>=6.2)
        if message.name == "lakeModelPanel" {
            guard #available(macOS 26.0, *), message.webView === webView, message.frameInfo.isMainFrame,
                  sameOrigin(message.frameInfo.request.url), let body = message.body as? [String: Any], let action = body["action"] as? String,
                  let origin else { replyHandler(nil, "原生模型面板不可用"); return }
            if action == "close" { modelPanel?.close(notify: false, restoreFocus: false, animated: true); replyHandler(true, nil); return }
            guard action == "show", let state = body["state"] as? [String: Any] else { replyHandler(nil, "未知的面板请求"); return }
            if modelPanel == nil { modelPanel = NativeModelPanel(parent: window, webView: webView, origin: origin) }
            guard modelPanel?.show(state) == true else { replyHandler(nil, "模型面板位置不可用"); return }
            replyHandler(true, nil)
            return
        }
        #endif
        guard message.name == "lakeUpdates", message.frameInfo.isMainFrame,
              sameOrigin(message.frameInfo.request.url), let body = message.body as? [String: Any],
              let action = body["action"] as? String, ["state", "check", "install"].contains(action) else {
            replyHandler(nil, "更新请求不可用")
            return
        }
        Task {
            if action == "check" { await updater.check(preview: profile.isDevelopment) }
            if action == "install" { await updater.install() }
            guard let data = try? JSONEncoder().encode(updater.state),
                  let value = try? JSONSerialization.jsonObject(with: data) else {
                replyHandler(nil, "更新状态无法读取")
                return
            }
            replyHandler(value, nil)
        }
    }
    @objc private func updateAccessibilityChanged() {
        if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { finishPendingInspectorAnimation() }
        renderUpdate(updater.state)
    }
    func applicationDidBecomeActive(_ notification: Notification) {
        if window != nil && !window.isVisible { showWorkbench() }
        groupNotifications?.refreshPermission()
        groupNotifications?.focusChanged()
        guard ready else { return }
        renderUpdate(updater.state)
        Task { await updater.checkIfDue() }
    }
    func windowDidResize(_ notification: Notification) {
        guard inspectorAnimation == nil else { return }
        modelPanel?.close(notify: true)
        syncChromeHeight()
    }
    func windowDidMove(_ notification: Notification) {
        if inspectorAnimation == nil { modelPanel?.close(notify: true) }
    }
    func windowDidChangeScreen(_ notification: Notification) { updateInspectorAnimationScreen() }
    func applicationDidChangeScreenParameters(_ notification: Notification) { updateInspectorAnimationScreen() }
    func windowDidBecomeKey(_ notification: Notification) { groupNotifications?.focusChanged() }
    func windowDidChangeOcclusionState(_ notification: Notification) {
        groupNotifications?.focusChanged()
        if !window.occlusionState.contains(.visible) {
            finishPendingInspectorAnimation()
            modelPanel?.close(notify: true)
        }
    }
    func windowWillStartLiveResize(_ notification: Notification) { finishPendingInspectorAnimation() }
    func windowWillMiniaturize(_ notification: Notification) {
        finishPendingInspectorAnimation()
        modelPanel?.close(notify: true)
    }
    private func updateInspectorAnimationScreen() {
        if let clock = inspectorAnimation, !clock.followWindowScreen() {
            finishPendingInspectorAnimation()
        }
    }
    private func finishPendingInspectorAnimation() {
        guard let transition = inspectorTransition, let reply = inspectorAnimationReply else { return }
        cancelInspectorAnimation()
        finishInspector(transition, reply: reply)
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "lakeGroupNotifications" {
            guard message.webView === webView, message.frameInfo.isMainFrame, sameOrigin(message.frameInfo.request.url),
                  let body = message.body as? [String: String], body["kind"] == "view",
                  let project = body["projectId"], let session = body["sessionId"],
                  (project.isEmpty && session.isEmpty) || GroupNotificationPolicy.identifier(projectId: project, sessionId: session) != nil else { return }
            groupNotifications?.view(projectId: project, sessionId: session)
            notificationBridgeReady = true
            openPendingGroup()
            return
        }
        guard message.name == "lakeChrome", message.frameInfo.isMainFrame,
              sameOrigin(message.frameInfo.request.url), let body = message.body as? [String: Any] else { return }
        if body["workspaceProjectId"] != nil {
            if message.webView === webView, let projectID = body["workspaceProjectId"] as? String,
               !projectID.isEmpty, projectID.utf8.count <= 256,
               projectID.rangeOfCharacter(from: .whitespacesAndNewlines.union(.controlCharacters)) == nil {
                UserDefaults.standard.set(projectID, forKey: "LakeWorkspaceProjectId")
            }
            return
        }
        if let theme = body["theme"] as? String, theme == "light" || theme == "dark" {
            let dark = theme == "dark"
            // WebKit's prefers-color-scheme reflects this window's appearance. Pinning
            // the resolved system theme here would make it stop following macOS.
            window.appearance = body["appearance"] as? String == "system"
                ? nil : NSAppearance(named: dark ? .darkAqua : .aqua)
            window.backgroundColor = dark ? NSColor(calibratedWhite: 23/255, alpha: 1) : NSColor(calibratedWhite: 252/255, alpha: 1)
        }
        if let appearance = body["appearance"] as? String,
           ["light", "dark", "system"].contains(appearance) {
            UserDefaults.standard.set(appearance, forKey: "LakeAppearance")
        }
        if body["widths"] != nil {
            if let widths = body["widths"] as? [String: Double], let sidebar = widths["sidebar"], let terminal = widths["terminal"],
               sidebar.isFinite, terminal.isFinite, (200...420).contains(sidebar), (280...900).contains(terminal) {
                var saved = ["sidebar": sidebar, "terminal": terminal]
                if let inspector = widths["inspector"], inspector.isFinite, (280...900).contains(inspector) { saved["inspector"] = inspector }
                UserDefaults.standard.set(saved, forKey: "LakeWorkbenchWidths")
            }
            return
        }
        func rectangles(_ key: String) -> [NSRect] {
            guard let values = body[key] as? [[Double]], values.count <= 100 else { return [] }
            return values.compactMap { value in
                guard value.count == 4, value.allSatisfy({ $0.isFinite }), value[2] > 0, value[3] > 0 else { return nil }
                return NSRect(x: value[0], y: value[1], width: value[2], height: value[3])
            }
        }
        dragRegions = rectangles("regions")
        dragExcluded = rectangles("excluded")
    }
    private func inspectorViewport(_ frame: NSRect) -> Double {
        Double(window.contentRect(forFrameRect: frame).width)
    }
    private func cancelInspectorAnimation() {
        inspectorAnimation?.invalidate()
        inspectorAnimation = nil
        inspectorAnimationReply = nil
    }
    private func prepareInspector(_ open: Bool, width: CGFloat, preparesViewport: Bool, docked: Bool) -> InspectorTransition {
        let interrupted = inspectorTransition
        let cancelledReply = inspectorAnimationReply
        cancelInspectorAnimation()
        cancelledReply?(nil, "窗口操作已更新")
        let current = window.frame
        let closed: NSRect
        let expanded: NSRect
        if let interrupted {
            closed = interrupted.closed
            expanded = interrupted.expanded
        } else if let expansion = inspectorExpansion {
            closed = expansion.closing(current: current, minimumWidth: window.minSize.width)
            expanded = current
        } else if open {
            let visible = window.screen?.visibleFrame ?? current
            // Leave the viewport fixed when the screen cannot fit the entire pane alongside the chat.
            let fits = !preparesViewport || (docked && current.width + width <= visible.width)
            let expansion = InspectorWindowExpansion(frame: current, visible: visible,
                                                      width: fits ? width : 0, fullscreen: window.styleMask.contains(.fullScreen))
            inspectorExpansion = expansion
            closed = current
            expanded = expansion.expanded
        } else {
            closed = current
            expanded = current
        }
        inspectorRequestID += 1
        let transition = InspectorTransition(id: inspectorRequestID, open: open, closed: closed, expanded: expanded)
        inspectorTransition = transition
        return transition
    }
    private func animateInspector(_ transition: InspectorTransition, animated: Bool, reply: @escaping (Any?, String?) -> Void) {
        let from = window.frame
        let target = transition.target
        guard animated, from != target, window.isVisible, window.occlusionState.contains(.visible),
              !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else {
            finishInspector(transition, reply: reply)
            return
        }
        modelPanel?.close(notify: true)
        let duration = 0.18
        let started = CACurrentMediaTime()
        let clock = WindowDisplayClock(window: window) { [weak self] timestamp in
            guard let self, self.inspectorTransition?.id == transition.id else { return }
            let elapsed = (timestamp - started) / duration
            if elapsed >= 1 {
                self.finishPendingInspectorAnimation()
            } else {
                self.window.setFrame(InspectorWindowExpansion.frame(from: from, to: target, progress: elapsed), display: false)
            }
        }
        inspectorAnimation = clock
        inspectorAnimationReply = reply
        if !clock.start() { finishPendingInspectorAnimation() }
    }
    private func finishInspector(_ transition: InspectorTransition, reply: (Any?, String?) -> Void) {
        if window.frame != transition.target {
            modelPanel?.close(notify: true)
            window.setFrame(transition.target, display: true)
        }
        workbenchContent.inspectorViewportWidth = nil
        inspectorTransition = nil
        inspectorExpansion = transition.open ? InspectorWindowExpansion(original: transition.closed, expanded: window.frame) : nil
        let added = inspectorExpansion?.addedWidth ?? 0
        reply(["addedWidth": Double(added), "viewportWidth": inspectorViewport(window.frame)], nil)
    }
    private func restoreInspectorWindow(display: Bool) {
        let reply = inspectorAnimationReply
        cancelInspectorAnimation()
        reply?(nil, "窗口已切换")
        let closed = inspectorTransition?.closed ?? inspectorExpansion?.closing(current: window.frame, minimumWidth: window.minSize.width)
        inspectorTransition = nil
        inspectorExpansion = nil
        if let closed { window.setFrame(closed, display: display) }
        workbenchContent?.inspectorViewportWidth = nil
    }
    func applicationWillTerminate(_ notification: Notification) {
        groupNotifications?.stop()
        guard inspectorTransition != nil || inspectorExpansion != nil else { return }
        restoreInspectorWindow(display: false)
        window.saveFrame(usingName: "LakeWorkbench")
    }
    private func syncChromeHeight() {
        guard sameOrigin(webView?.url) else { return }
        let height = max(40, window.frame.height - window.contentLayoutRect.height)
        webView.evaluateJavaScript("document.documentElement.style.setProperty('--lake-titlebar-height', '\(height)px'); window.dispatchEvent(new Event('lake-chrome-resize'));", completionHandler: nil)
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        finishPendingInspectorAnimation()
        modelPanel?.close(notify: true)
        return BackgroundWindow.shouldClose(sender, terminating: terminating)
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showWorkbench()
        return false
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    @objc private func stopKernelAndQuit() {
        stopKernelRequested = true
        NSApp.terminate(nil)
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if !stopKernelRequested { backend.detach(); return .terminateNow }
        if terminating { return .terminateCancel }
        terminating = true
        // AppKit's terminateLater uses a modal run loop which can starve Swift actor tasks.
        // Cancel this request, finish shutdown on the normal run loop, then terminate synchronously.
        Task {
            let stopped = await backend.stop()
            terminating = false
            if stopped { stopKernelRequested = false; sender.terminate(nil) }
            else {
                showWorkbench()
                let alert = NSAlert()
                alert.messageText = "Lake 后端正在退出"
                alert.informativeText = "后台操作尚未结束，请稍后再退出。"
                alert.beginSheetModal(for: window, completionHandler: nil)
            }
        }
        return .terminateCancel
    }
    private func sameOrigin(_ url: URL?) -> Bool {
        guard let url, let origin else { return false }
        return url.scheme == origin.scheme && url.host == origin.host && url.port == origin.port
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        if sameOrigin(url) || url?.scheme == "blob" {
            decisionHandler(navigationAction.shouldPerformDownload ? .download : .allow)
        } else {
            decisionHandler(.cancel)
            if navigationAction.navigationType == .linkActivated, let url, ["https", "http"].contains(url.scheme ?? "") {
                NSWorkspace.shared.open(url)
            }
        }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let attachment = (navigationResponse.response as? HTTPURLResponse)?
            .value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") == true
        decisionHandler(sameOrigin(navigationResponse.response.url) && attachment ? .download : .allow)
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = URL(fileURLWithPath: suggestedFilename).lastPathComponent
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { result in completionHandler(result == .OK ? panel.url : nil) }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, ["https", "http"].contains(url.scheme ?? ""), !sameOrigin(url) {
            NSWorkspace.shared.open(url)
        }
        return nil
    }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard sameOrigin(frame.request.url) else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window) { result in completionHandler(result == .OK ? panel.urls : nil) }
    }
    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        notificationBridgeReady = false
        groupNotifications?.view(projectId: "", sessionId: "")
        restoreInspectorWindow(display: true)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard sameOrigin(webView.url) else { return }
        syncChromeHeight()
        if !ready { ready = true }
        if let receipt = receiptURL() {
            try? updater.state.currentVersion.data(using: .utf8)?.write(to: receipt, options: .atomic)
        }
    }
    private func receiptURL() -> URL? {
        let args = CommandLine.arguments
        guard let index = args.firstIndex(of: "--lake-update-receipt"), index + 1 < args.count else { return nil }
        let file = URL(fileURLWithPath: args[index + 1]).standardizedFileURL
        let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Lake/updates", isDirectory: true).standardizedFileURL
        guard file.lastPathComponent == "ready", file.deletingLastPathComponent().deletingLastPathComponent() == directory else { return nil }
        return file
    }
    private func writeReceiptPID() {
        if let receipt = receiptURL() {
            try? String(getpid()).data(using: .utf8)?.write(to: URL(fileURLWithPath: receipt.path + ".pid"), options: .atomic)
        }
    }
}

@main struct LakeLauncher {
    @MainActor static func main() {
        let application = NSApplication.shared
        let delegate = AppDelegate()
        application.delegate = delegate
        application.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { application.run() }
    }
}
