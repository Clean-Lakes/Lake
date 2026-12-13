import AppKit
import LakeDesktopCore
import UserNotifications

// The native runtime credential must never follow a redirect or enter the web view.
private final class LocalNotificationTransport: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor final class GroupNotifications: NSObject, UNUserNotificationCenterDelegate {
    private struct Page: Decodable {
        let cursor: String
        let events: [GroupNotificationEvent]
    }

    private let center = UNUserNotificationCenter.current()
    private let preference = "LakeGroupNotificationsEnabled"
    private let toggle = NSMenuItem()
    private let test = NSMenuItem()
    private let session: URLSession
    private var runtime: RuntimeInfo?
    private var poller: Task<Void, Never>?
    private var authorized = false
    private var requesting = false
    private var permissionRevision = 0
    private var viewed: (id: String, sessionId: String)?
    private var pending: [GroupNotificationEvent] = []
    private var enabled: Bool { (UserDefaults.standard.object(forKey: preference) as? Bool) ?? true }
    private var receiving: Bool { enabled && authorized }
    var isVisible: () -> Bool = { false }
    var open: (String, String) -> Void = { _, _ in }

    override init() {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.timeoutIntervalForResource = 6
        session = URLSession(configuration: config, delegate: LocalNotificationTransport(), delegateQueue: nil)
        super.init()
        center.delegate = self
    }

    func install(in menu: NSMenu) {
        let item = menu.addItem(withTitle: "群聊通知", action: nil, keyEquivalent: "")
        let options = NSMenu(title: item.title)
        options.autoenablesItems = false
        toggle.target = self
        toggle.action = #selector(toggleNotifications)
        test.target = self
        test.title = "发送测试通知"
        test.action = #selector(sendTest)
        options.addItem(toggle)
        options.addItem(test)
        item.submenu = options
        update()
        refreshPermission()
    }

    func connect(_ runtime: RuntimeInfo) {
        self.runtime = runtime
        // The backend can become ready before the initial settings lookup.
        if receiving { update() }
    }

    func refreshPermission() {
        guard !requesting else { return }
        permissionRevision += 1
        let revision = permissionRevision
        Task {
            let status = await center.notificationSettings().authorizationStatus
            guard revision == permissionRevision else { return }
            authorized = status == .authorized || status == .provisional
            update()
        }
    }

    @objc private func toggleNotifications() {
        guard !requesting else { return }
        if receiving {
            UserDefaults.standard.set(false, forKey: preference)
            update()
            Task {
                let notifications = await center.deliveredNotifications()
                guard !enabled else { return }
                center.removeDeliveredNotifications(withIdentifiers: notifications.map(\.request.identifier)
                    .filter { $0.hasPrefix("lake.group.") })
            }
            return
        }
        permissionRevision += 1
        requesting = true
        toggle.isEnabled = false
        Task {
            // macOS may return an error when the consent banner closes, even
            // though the user has allowed alerts. Check the actual setting.
            var status = await center.notificationSettings().authorizationStatus
            if status == .notDetermined {
                _ = try? await center.requestAuthorization(options: [.alert])
                status = await center.notificationSettings().authorizationStatus
            }
            authorized = status == .authorized || status == .provisional
            UserDefaults.standard.set(true, forKey: preference)
            requesting = false
            toggle.isEnabled = true
            update()
            guard status == .denied else { return }
            let alert = NSAlert()
            alert.messageText = "群聊通知未获授权"
            let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "Lake"
            alert.informativeText = "请在「系统设置 → 通知」中允许 \(name) 发送通知，然后返回工作台。"
            alert.runModal()
        }
    }

    @objc private func sendTest() {
        guard receiving else { return }
        let content = UNMutableNotificationContent()
        content.title = "群聊通知已开启"
        content.body = "这是一条本机测试通知，不会发送到群聊。"
        center.add(UNNotificationRequest(identifier: "lake.group.test", content: content, trigger: nil))
    }

    private func update() {
        toggle.title = authorized ? "接收群聊通知" : "开启群聊通知…"
        toggle.state = receiving ? .on : .off
        test.isEnabled = receiving
        guard receiving else { stop(); return }
        guard poller == nil, let runtime, let origin = runtime.url else { return }
        let url = origin.appendingPathComponent("api/desktop/group-notifications")
        poller = Task { await poll(url, token: runtime.token) }
    }

    func stop() {
        permissionRevision += 1
        poller?.cancel()
        poller = nil
        pending.removeAll()
    }

    func view(projectId: String, sessionId: String) {
        viewed = GroupNotificationPolicy.identifier(projectId: projectId, sessionId: sessionId).map { ($0, sessionId) }
        focusChanged()
    }

    func focusChanged() {
        guard receiving, let viewed, isVisible() else { return }
        pending.removeAll { $0.sessionId == viewed.sessionId }
        Task {
            let delivered = await center.deliveredNotifications()
            guard self.viewed?.id == viewed.id, isVisible(),
                  delivered.contains(where: { $0.request.identifier == viewed.id }) else { return }
            center.removeDeliveredNotifications(withIdentifiers: [viewed.id])
        }
    }

    private var visibleSessionID: String? { isVisible() ? viewed?.sessionId : nil }

    // Read committed messages from the local runtime even while WebKit is suspended.
    // A first request only establishes a baseline. Keep the cursor on transient errors.
    private func poll(_ url: URL, token: String) async {
        var cursor: String?
        var delay = 2
        while !Task.isCancelled {
            let flush = !pending.isEmpty
            do {
                var request = URLRequest(url: cursor.map { url.appending(queryItems: [URLQueryItem(name: "after", value: $0)]) } ?? url)
                request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
                let (data, response) = try await session.data(for: request)
                try Task.checkCancellation()
                guard (response as? HTTPURLResponse)?.statusCode == 200, data.count <= 256 * 1024 else {
                    throw URLError(.badServerResponse)
                }
                let page = try JSONDecoder().decode(Page.self, from: data)
                guard !page.cursor.isEmpty, page.cursor.utf8.count <= 80, page.events.count <= 50 else {
                    throw URLError(.cannotParseResponse)
                }
                if let cursor, cursor != page.cursor {
                    let visible = visibleSessionID
                    pending.append(contentsOf: page.events.filter { $0.sessionId != visible })
                }
                cursor = page.cursor
                delay = 2
            } catch {
                if Task.isCancelled { return }
                delay = min(delay * 2, 30)
            }
            // Coalesce one extra poll, without indefinitely postponing busy groups.
            if flush { deliver() }
            try? await Task.sleep(for: .seconds(delay))
        }
    }

    private func deliver() {
        let banners = GroupNotificationPolicy.banners(for: pending, visibleSessionID: visibleSessionID)
        pending.removeAll()
        for banner in banners {
            let content = UNMutableNotificationContent()
            content.title = banner.title
            content.body = banner.body
            content.threadIdentifier = banner.id
            content.userInfo = ["projectId": banner.projectId, "sessionId": banner.sessionId]
            center.add(UNNotificationRequest(identifier: banner.id, content: content, trigger: nil))
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let id = notification.request.identifier
        Task { @MainActor in
            let reading = isVisible() && viewed?.id == id
            completionHandler(receiving && !reading ? [.banner, .list] : [])
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        let request = response.notification.request
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              let project = request.content.userInfo["projectId"] as? String,
              let session = request.content.userInfo["sessionId"] as? String,
              GroupNotificationPolicy.identifier(projectId: project, sessionId: session) == request.identifier else {
            completionHandler()
            return
        }
        Task { @MainActor in
            open(project, session)
            completionHandler()
        }
    }
}
