import AppKit
import LakeDesktopCore

@main struct WindowTests {
    static func checkGroupNotifications() {
        func event(_ id: String, _ kind: String, project: String = "project-1", session: String = "chat_1",
                   title: String = "运维群", author: String? = "运维专员") -> GroupNotificationEvent {
            GroupNotificationEvent(id: id, projectId: project, sessionId: session, groupTitle: title, author: author, kind: kind)
        }
        func banners(_ events: [GroupNotificationEvent]) -> [GroupNotificationBanner] {
            GroupNotificationPolicy.banners(for: events, visibleSessionID: nil)
        }
        let json = #"{"id":"alert_1","projectId":"project-1","sessionId":"chat_1","groupTitle":"运维群","kind":"alert","author":"运维专员","text":"私密告警内容"}"#
        let alert = try! JSONDecoder().decode(GroupNotificationEvent.self, from: Data(json.utf8))
        let single = banners([alert])
        precondition(single.count == 1 && single[0].title == "值守告警 · 运维群" && single[0].body == "运维专员")
        precondition(single[0].id == GroupNotificationPolicy.identifier(projectId: "project-1", sessionId: "chat_1"))
        precondition(single[0].id.utf8.count < 100)
        precondition(banners([alert, alert]) == single)

        let report = event("report_1", "report", title: "服务器\n运维群")
        let second = event("alert_1", "recovery", project: "project-2")
        let third = event("message_1", "message", session: "chat_2", author: nil)
        let batch = [alert, second, third, report, report]
        let groups = banners(batch)
        precondition(groups.count == 3 && groups[0].id == single[0].id && groups[1].id != groups[0].id)
        precondition(groups[0].title == "值守告警 · 服务器 运维群" && groups[0].body == "运维专员 · 另 1 条")
        precondition(groups[1].target.projectId == "project-2" && groups[1].title == "告警恢复 · 运维群")
        precondition(groups[2].target.sessionId == "chat_2" && groups[2].body == "有新的群消息")
        precondition(GroupNotificationPolicy.banners(for: batch, visibleSessionID: "chat_1") == [groups[2]])
        precondition(banners([report, event("report_2", "report", author: "数据库专员")]).first?.body == "2 条任务汇报")
        precondition(banners([event("f", "failure")]).first?.title == "自动排查异常 · 运维群")

        let invalid = [event("", "message"), event("a", "unknown"), event("b", "alert", session: "../other"),
                       event("c", "report", project: " "), event("d", "message", title: "\n\t"),
                       event("e", "message", session: String(repeating: "x", count: 201))]
        precondition(banners(invalid).isEmpty)
        precondition(GroupNotificationPolicy.identifier(projectId: "project-1", sessionId: "chat_1\n") == nil)
        let long = event("m", "message", title: String(repeating: "群", count: 80), author: "\t ")
        precondition(banners([long]).first?.title.count == 48 && banners([long]).first?.body == "有新的群消息")
    }

    static func checkDutyNotifications() {
        typealias Event = GroupNotificationEvent
        let json = #"{"id":"duty_notice_a","projectId":"p","sessionId":"g","groupTitle":"服务器运维群","author":"服务器运维排查专员","kind":"alert","noticeId":"duty_notice_a","metric":{"name":"memory","value":92,"threshold":85,"strict":true},"text":"私密内容","title":"原始告警","resourceName":"私密主机"}"#
        let alert = try! JSONDecoder().decode(Event.self, from: Data(json.utf8))
        func sample(_ kind: String, _ name: String, _ value: Double, strict: Bool = false) -> Event {
            Event(id: "duty_notice_b", projectId: "p", sessionId: "g", groupTitle: "服务器运维群", author: "专员",
                  kind: kind, noticeId: "duty_notice_b", metric: .init(name: name, value: value, threshold: 85, strict: strict))
        }
        func preview(_ events: Event...) -> GroupNotificationBanner {
            let banners = GroupNotificationPolicy.banners(for: events, visibleSessionID: nil, showMetrics: true)
            precondition(banners.count == 1)
            return banners[0]
        }
        let hidden = GroupNotificationPolicy.banners(for: [alert], visibleSessionID: nil).first!
        let shown = preview(alert)
        precondition(hidden.title == "值守告警 · 服务器运维群" && hidden.body == "服务器运维排查专员")
        precondition(shown.title == "内存超限 · 92%（阈值 85%）" && shown.body == "服务器运维排查专员 · 服务器运维群")
        precondition(hidden.target == shown.target && hidden.id == shown.id)
        precondition(preview(sample("recovery", "memory", 68)).title == "内存已恢复 · 68%")
        precondition(preview(sample("recovery", "memory", 85, strict: true)).title == "内存已恢复 · 85%")
        precondition(preview(sample("recovery", "memory", 85)).title == "告警恢复 · 服务器运维群")
        precondition(preview(sample("alert", "cpu", 95.124)).title == "CPU超限 · 95.12%（阈值 85%）")
        precondition(preview(sample("alert", "disk", 85)).title == "根分区达到阈值 · 85%（阈值 85%）")
        for invalid in [sample("alert", "memory", 85, strict: true), sample("alert", "raw-title", 95),
                        sample("alert", "memory", 101), sample("alert", "cpu", .nan)] {
            precondition(preview(invalid).title == hidden.title)
        }
        precondition(preview(sample("failure", "memory", 92)).title == "自动排查异常 · 服务器运维群")
        let critical = Event(id: "duty_notice_z", projectId: "p", sessionId: "g", groupTitle: "服务器运维群",
                             author: "值班专员", kind: "alert", noticeId: "duty_notice_z", critical: true)
        let report = Event(id: "report_c", projectId: "p", sessionId: "g", groupTitle: "服务器运维群",
                           author: "专员", kind: "report", noticeId: "duty_notice_b")
        let together = preview(alert, report)
        precondition(together.title == shown.title && together.body == shown.body + " · 另 1 条" && together.target == shown.target)
        let urgent = preview(critical, alert, report)
        precondition(urgent.title == "严重告警 · 服务器运维群" && urgent.target.noticeId == "duty_notice_z")
        precondition(urgent.body == "值班专员 · 另 2 条")
        precondition(preview(report).target.noticeId == "duty_notice_b")
        let message = Event(id: "reply_d", projectId: "p", sessionId: "g", groupTitle: "服务器运维群",
                            author: "其他人", kind: "message")
        let lateReport = preview(report, message)
        precondition(lateReport.title == "值守报告 · 服务器运维群" && lateReport.body == "专员 · 另 1 条")
        precondition(lateReport.target.noticeId == "duty_notice_b")
        precondition(preview(sample("recovery", "cpu", 66)).target.noticeId == "duty_notice_b")

        let info = shown.target.userInfo
        precondition(info == ["projectId": "p", "sessionId": "g", "noticeId": "duty_notice_a"])
        precondition(GroupNotificationPolicy.target(identifier: shown.id, userInfo: info) == shown.target)
        let old = ["projectId": "p", "sessionId": "g"]
        precondition(GroupNotificationPolicy.target(identifier: shown.id, userInfo: old)?.userInfo == old)
        for (key, value) in [("sessionId", "other"), ("projectId", "other"), ("noticeId", "report_a"),
                             ("noticeId", "duty_notice_"), ("noticeId", "duty_notice_../other")] {
            var bad = info
            bad[key] = value
            precondition(GroupNotificationPolicy.target(identifier: shown.id, userInfo: bad) == nil)
        }
    }

    @MainActor static func main() {
        checkGroupNotifications()
        checkDutyNotifications()
        print("Passed native group notification routing, deduplication, visibility, aggregation and privacy checks")
        _ = NSApplication.shared
        let visible = NSRect(x: 100, y: 50, width: 900, height: 650)
        let bottom = NSRect(x: 900, y: 70, width: 90, height: 28)
        let top = NSRect(x: 110, y: 630, width: 100, height: 28)
        let above = ModelPanelGeometry.frame(anchor: bottom, visible: visible, height: 210)
        precondition(above.minY == bottom.maxY + 6 && visible.insetBy(dx: 8, dy: 8).contains(above))
        precondition(above.width == 240 && above.maxX == bottom.maxX)
        let below = ModelPanelGeometry.frame(anchor: top, visible: visible, height: 420)
        precondition(below.maxY == top.minY - 6 && below.minX == visible.minX + 8 && below.width == 240)
        precondition(ModelPanelGeometry.revealBounds(panel: above, anchor: bottom, progress: 0) == CGRect(x: 150, y: 0, width: 90, height: 28))
        precondition(ModelPanelGeometry.revealBounds(panel: above, anchor: bottom, progress: 0.5) == CGRect(x: 75, y: 0, width: 165, height: 119))
        precondition(ModelPanelGeometry.revealBounds(panel: below, anchor: top, progress: 0) == CGRect(x: 2, y: 392, width: 100, height: 28))
        precondition(ModelPanelGeometry.revealBounds(panel: below, anchor: top, progress: 1) == CGRect(origin: .zero, size: below.size))
        let oversized = ModelPanelGeometry.frame(anchor: NSRect(x: 80, y: 200, width: 1200, height: 28), visible: visible, height: 300)
        precondition(oversized.width == visible.width - 16 && visible.insetBy(dx: 8, dy: 8).contains(oversized))
        let screen = CGRect(x: 0, y: 0, width: 1920, height: 1080)
        let base = CGRect(x: 100, y: 50, width: 1200, height: 800)
        let pane = InspectorWindowExpansion(frame: base, visible: screen)
        precondition(pane.expanded == CGRect(x: 100, y: 50, width: 1582, height: 800))
        precondition(pane.closing(current: pane.expanded, minimumWidth: 850) == base)
        let edge = InspectorWindowExpansion(frame: CGRect(x: 700, y: 50, width: 1200, height: 800), visible: screen)
        precondition(edge.expanded.minX == 338 && edge.addedWidth == 382)
        precondition(edge.closing(current: edge.expanded, minimumWidth: 850).minX == 700)
        let middle = InspectorWindowExpansion.frame(from: edge.original, to: edge.expanded, progress: 0.5)
        precondition(middle.minX == 519 && middle.width == 1391 && middle.height == edge.original.height)
        precondition(screen.contains(middle))
        precondition(InspectorWindowExpansion.frame(from: middle, to: edge.original, progress: 0) == middle)
        precondition(InspectorWindowExpansion.frame(from: middle, to: edge.original, progress: 1) == edge.original)
        let applied = edge.expanded.insetBy(dx: -0.5, dy: 0)
        let settled = InspectorWindowExpansion(original: edge.original, expanded: applied)
        precondition(settled.closing(current: applied, minimumWidth: 850) == edge.original)
        let wide = InspectorWindowExpansion(frame: CGRect(x: 0, y: 50, width: 1800, height: 800), visible: screen)
        precondition(wide.addedWidth == 120 && wide.expanded.width == 1920)
        let full = InspectorWindowExpansion(frame: screen, visible: screen, fullscreen: true)
        precondition(full.addedWidth == 0 && full.expanded == screen)
        let moved = CGRect(x: 50, y: 80, width: pane.expanded.width + 20, height: 820)
        precondition(pane.closing(current: moved, minimumWidth: 850) == CGRect(x: 50, y: 80, width: 1220, height: 820))
        let secondary = CGRect(x: -1920, y: 0, width: 1920, height: 1080)
        let otherScreen = InspectorWindowExpansion(frame: CGRect(x: -1400, y: 50, width: 1200, height: 800), visible: secondary)
        precondition(secondary.contains(otherScreen.expanded) && otherScreen.addedWidth == 382)
        let origin = URL(string: "http://127.0.0.1:8000/")!
        precondition(ModelPanelGeometry.sameOrigin(URL(string: "http://127.0.0.1:8000/?panel=1"), origin))
        for candidate in ["https://127.0.0.1:8000/", "http://127.0.0.1:8001/", "http://localhost:8000/", "https://example.com/"] {
            precondition(!ModelPanelGeometry.sameOrigin(URL(string: candidate), origin))
        }
        let window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 400, height: 260),
                              styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        let content = NSView()
        window.contentView = content
        window.makeKeyAndOrderFront(nil)
        for _ in 0..<3 {
            precondition(!BackgroundWindow.shouldClose(window, terminating: false))
            precondition(!window.isVisible && window.contentView === content)
            BackgroundWindow.show(window)
            precondition(window.isVisible && window.contentView === content)
        }
        window.miniaturize(nil)
        BackgroundWindow.show(window)
        precondition(window.isVisible && !window.isMiniaturized)
        precondition(BackgroundWindow.shouldClose(window, terminating: true))
        window.close()
        print("Passed native macOS inspector expansion/restoration/screen bounds, panel placement/origin checks, hide/reopen, retained content, minimized restore and explicit termination checks")
    }
}
