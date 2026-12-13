import CryptoKit
import Foundation

/// Only routing and display metadata may reach Notification Center. Never use chat text as a preview.
public struct GroupNotificationEvent: Decodable, Equatable {
    public let id: String
    public let projectId: String
    public let sessionId: String
    public let groupTitle: String
    public let author: String?
    public let kind: String

    public init(id: String, projectId: String, sessionId: String, groupTitle: String, author: String? = nil, kind: String) {
        self.id = id
        self.projectId = projectId
        self.sessionId = sessionId
        self.groupTitle = groupTitle
        self.author = author
        self.kind = kind
    }
}

public struct GroupNotificationBanner: Equatable {
    public let id: String
    public let projectId: String
    public let sessionId: String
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

    /// Coalesce one delivery window. Preserve first-seen order and use the latest group name.
    public static func banners(for events: [GroupNotificationEvent], visibleSessionID: String?) -> [GroupNotificationBanner] {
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
            return GroupNotificationBanner(id: id, projectId: last.projectId, sessionId: last.sessionId,
                                           title: label(last.groupTitle, limit: 48),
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
