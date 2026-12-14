import CryptoKit
import Foundation

/// Only routing and display metadata may reach Notification Center. Never use chat text as a preview.
public struct GroupNotificationEvent: Decodable, Equatable {
    public struct Metric: Decodable, Equatable {
        public let name: String
        public let value: Double
        public let threshold: Double?
        public let strict: Bool?

        public init(name: String, value: Double, threshold: Double? = nil, strict: Bool? = nil) {
            self.name = name
            self.value = value
            self.threshold = threshold
            self.strict = strict
        }

        fileprivate func headline(recovered: Bool) -> String? {
            guard let label = ["cpu": "CPU", "memory": "内存", "disk": "根分区"][name],
                  (0...100).contains(value) else { return nil }
            func percentage(_ number: Double) -> String {
                number.formatted(.number.locale(Locale(identifier: "en_US_POSIX")).precision(.fractionLength(0...2))) + "%"
            }
            if let threshold {
                let high = strict == true ? value > threshold : value >= threshold
                guard (1...100).contains(threshold), threshold.rounded() == threshold, high != recovered else { return nil }
            }
            if recovered { return "\(label)已恢复 · \(percentage(value))" }
            guard let threshold else { return "\(label)超限 · \(percentage(value))" }
            let state = value == threshold ? "达到阈值" : "超限"
            return "\(label)\(state) · \(percentage(value))（阈值 \(percentage(threshold))）"
        }
    }

    public let id: String
    public let projectId: String
    public let sessionId: String
    public let groupTitle: String
    public let author: String?
    public let kind: String
    public let noticeId: String?
    public let metric: Metric?
    public let critical: Bool?

    public init(id: String, projectId: String, sessionId: String, groupTitle: String, author: String? = nil, kind: String,
                noticeId: String? = nil, metric: Metric? = nil, critical: Bool? = nil) {
        self.id = id
        self.projectId = projectId
        self.sessionId = sessionId
        self.groupTitle = groupTitle
        self.author = author
        self.kind = kind
        self.noticeId = noticeId
        self.metric = metric
        self.critical = critical
    }
}

public struct GroupNotificationTarget: Equatable {
    public let projectId: String
    public let sessionId: String
    public let noticeId: String?

    // Keep the lock-screen payload free of chat content and preview data.
    public var userInfo: [String: String] {
        var info = ["projectId": projectId, "sessionId": sessionId]
        info["noticeId"] = noticeId
        return info
    }
}

public struct GroupNotificationBanner: Equatable {
    public let id: String
    public let target: GroupNotificationTarget
    public let title: String
    public let body: String
}

public enum GroupNotificationPolicy {
    // Keep important changes first in a mixed batch. An alert and a recovery may refer to different incidents.
    private static let kinds: [(key: String, label: String, single: String)] = [
        ("alert", "值守告警", "有新的值守告警"),
        ("failure", "自动排查异常", "自动排查暂不可用，请查看详情"),
        ("recovery", "告警恢复", "值守告警已恢复"),
        ("report", "任务汇报", "有新的任务汇报"),
        ("message", "群消息", "有新的群消息")
    ]

    public static func identifier(projectId: String, sessionId: String) -> String? {
        guard validID(projectId), validID(sessionId) else { return nil }
        let digest = SHA256.hash(data: Data("\(projectId)/\(sessionId)".utf8))
        return "lake.group." + digest.map { String(format: "%02x", $0) }.joined()
    }

    public static func target(identifier: String, userInfo: [AnyHashable: Any]) -> GroupNotificationTarget? {
        guard let project = userInfo["projectId"] as? String, let session = userInfo["sessionId"] as? String,
              self.identifier(projectId: project, sessionId: session) == identifier else { return nil }
        let notice = userInfo["noticeId"] as? String
        if userInfo["noticeId"] != nil && !validNotice(notice) { return nil }
        return GroupNotificationTarget(projectId: project, sessionId: session, noticeId: notice)
    }

    private static func validNotice(_ id: String?) -> Bool {
        guard let id else { return false }
        return id.wholeMatch(of: #/duty_notice_[a-zA-Z0-9][a-zA-Z0-9_.-]{0,187}/#) != nil
    }

    private static func noticeId(for event: GroupNotificationEvent) -> String? {
        if event.kind == "report" { return validNotice(event.noticeId) ? event.noticeId : nil }
        guard ["alert", "recovery", "failure"].contains(event.kind), validNotice(event.id),
              event.noticeId == nil || event.noticeId == event.id else { return nil }
        return event.id
    }

    /// Coalesce one delivery window. Preserve first-seen order and use the latest group name.
    public static func banners(for events: [GroupNotificationEvent], visibleSessionID: String?,
                               showMetrics: Bool = false) -> [GroupNotificationBanner] {
        var order: [String] = []
        var grouped: [String: [GroupNotificationEvent]] = [:]
        var seen = Set<String>()
        for event in events {
            guard event.sessionId != visibleSessionID, validID(event.id),
                  kinds.contains(where: { $0.key == event.kind }),
                  !label(event.groupTitle, limit: 48).isEmpty,
                  let id = identifier(projectId: event.projectId, sessionId: event.sessionId),
                  seen.insert(id + "/" + event.id).inserted else { continue }
            if grouped[id] == nil { order.append(id) }
            grouped[id, default: []].append(event)
        }
        return order.compactMap { id in
            guard let group = grouped[id], let last = group.last else { return nil }
            let updates = Set(group.map(\.kind))
            let matches = kinds.filter { updates.contains($0.key) }
            guard let first = matches.first else { return nil }
            let groupName = label(last.groupTitle, limit: 48)
            // A report often arrives in the same poll as its alert. Keep the
            // displayed metric, specialist and click destination together.
            let leads = group.filter { $0.kind == first.key }
            let priority = showMetrics && first.key == "alert" ? leads.last { $0.critical == true } : nil
            guard let lead = priority ?? leads.last(where: { noticeId(for: $0) != nil }) ?? leads.last else { return nil }
            let target = GroupNotificationTarget(projectId: last.projectId, sessionId: last.sessionId,
                                                 noticeId: noticeId(for: lead))
            let dutyReport = first.key == "report" && target.noticeId != nil
            if dutyReport || ["alert", "recovery", "failure"].contains(first.key) {
                let author = label(lead.author ?? "", limit: 28)
                let other = group.count > 1 ? " · 另 \(group.count - 1) 条" : ""
                if showMetrics, first.key == "alert" || first.key == "recovery",
                   let headline = lead.metric?.headline(recovered: first.key == "recovery") {
                    let context = author.isEmpty ? groupName : "\(author) · \(groupName)"
                    return GroupNotificationBanner(id: id, target: target, title: headline, body: context + other)
                }
                let urgent = showMetrics && lead.critical == true && first.key == "alert"
                let status = dutyReport ? "值守报告" : (urgent ? "严重告警" : first.label)
                return GroupNotificationBanner(id: id, target: target,
                                               title: author.isEmpty ? status : "\(status) · \(groupName)",
                                               body: (author.isEmpty ? groupName : author) + other)
            }
            let summary: String
            if group.count == 1 {
                summary = first.single
            } else if matches.count == 1 {
                summary = "\(group.count) 条\(first.label)"
            } else {
                summary = "\(group.count) 条更新 · " + matches.map(\.label).joined(separator: "、")
            }
            let authors = Set(group.map { label($0.author ?? "", limit: 28) })
            let author = authors.count == 1 ? authors.first ?? "" : ""
            return GroupNotificationBanner(id: id, target: target, title: groupName,
                                           body: author.isEmpty ? summary : "\(author) · \(summary)")
        }
    }

    private static func validID(_ value: String) -> Bool {
        value.wholeMatch(of: #/[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}/#) != nil
    }

    private static func label(_ value: String, limit: Int) -> String {
        let words = value.components(separatedBy: CharacterSet.whitespacesAndNewlines.union(.controlCharacters))
        let line = words.filter { !$0.isEmpty }.joined(separator: " ")
        return line.count > limit ? String(line.prefix(limit - 1)) + "…" : line
    }
}
