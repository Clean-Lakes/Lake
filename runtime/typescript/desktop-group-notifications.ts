import {randomUUID} from 'node:crypto';
import type {ChatGroup, Message, WorkSession} from '../../web-agent/shared/contracts';
import type {LakeStore} from './store';

type Notification = {
  id: string;
  projectId: string;
  sessionId: string;
  groupTitle: string;
  author?: string;
  kind: 'message' | 'report' | 'alert' | 'recovery' | 'failure';
};

const validId = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}$/;
const dutyKinds = {triggered: 'alert', recovered: 'recovery', failed: 'failure'} as const;

// Index only new group message identities on this connection. An AFTER INSERT
// shares the message transaction (including rollbacks) and ignores UPSERT edits.
// Session events also contain streaming deltas, and records.rowid can be reused.
export class DesktopGroupNotifications {
  private readonly prefix = randomUUID() + '.';
  private readonly latest;
  private readonly page;

  constructor(private store: LakeStore, private redact: (value: string) => string) {
    store.db.exec(`CREATE TEMP TABLE desktop_group_messages(
        seq INTEGER PRIMARY KEY, id TEXT UNIQUE, sessionId TEXT, projectId TEXT
      );
      CREATE TEMP TRIGGER desktop_group_message_insert AFTER INSERT ON main.records
      WHEN NEW.kind='messages' AND json_extract(NEW.value,'$.deletedAt') IS NULL
        AND (json_extract(NEW.value,'$.role')='assistant'
          OR json_extract(NEW.value,'$.external.kind') IN ('web','mcp')
          OR json_extract(NEW.value,'$.dutyNotice') IS NOT NULL)
      BEGIN
        INSERT INTO desktop_group_messages(id,sessionId,projectId)
          SELECT NEW.id, g.id, json_extract(g.value,'$.projectId') FROM records g
          WHERE g.kind='superChatGroups' AND g.id=json_extract(NEW.value,'$.sessionId')
            AND NOT EXISTS (SELECT 1 FROM desktop_group_messages WHERE id=NEW.id);
        DELETE FROM desktop_group_messages WHERE seq <= (SELECT max(seq) FROM desktop_group_messages)-1024;
      END;`);
    this.latest = store.db.prepare('SELECT coalesce(max(seq),0) AS seq FROM desktop_group_messages');
    this.page = store.db.prepare('SELECT * FROM desktop_group_messages WHERE seq>? ORDER BY seq LIMIT 50');
  }

  read(after: string | null) {
    const latest = Number(this.latest.get()!.seq);
    const tail = after?.startsWith(this.prefix) ? after.slice(this.prefix.length) : '';
    const events: Notification[] = [];
    // Initial connection, runtime restart, and invalid cursors always baseline.
    let seq = /^\d{1,16}$/.test(tail) ? Math.min(Number(tail), latest) : latest;
    if (seq < latest) {
      for (const row of this.page.all(seq)) {
        seq = Number(row.seq);
        const event = this.notification(String(row.id), String(row.sessionId), String(row.projectId));
        if (event) events.push(event);
      }
    }
    return {cursor: this.prefix + seq, events};
  }

  private label(value?: string) {
    if (!value) return;
    const name = this.redact(value).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
    if (!name || /REDACTED|:\/\/|(?:\d{1,3}\.){3}\d{1,3}|(?:password|token|secret|api[_-]?key)\s*[:=]|bearer\s/i.test(name)) return;
    return Array.from(name).slice(0, 64).join('');
  }

  private notification(id: string, sessionId: string, projectId: string): Notification | undefined {
    if (![id, sessionId, projectId].every(value => validId.test(value))) return;
    const group = this.store.get<ChatGroup>('superChatGroups', sessionId);
    const session = this.store.get<WorkSession>('sessions', sessionId);
    if (group?.projectId !== projectId || group.sessionId !== sessionId ||
        session?.workspaceRole !== 'group' || session.projectId !== projectId || session.id !== sessionId ||
        !this.store.get('projects', projectId) || this.store.get('navigationTrash', 'project:' + projectId)) return;
    const message = this.store.get<Message & {deletedAt?: string}>('messages', id);
    if (!message || message.id !== id || message.sessionId !== sessionId || message.deletedAt != null ||
        message.dispatch || !message.text?.trim()) return;

    // Explicit allowlist for lock-screen content. Never copy text, task titles,
    // alert payloads, resource names, host details or connection metadata.
    const base = {id, projectId, sessionId, groupTitle: this.label(session.title) ?? '群聊'};
    if (message.role === 'system') {
      const notice = message.dutyNotice;
      if (!id.startsWith('duty_notice_') || !notice || !Object.hasOwn(dutyKinds, notice)) return;
      return {...base, kind: dutyKinds[notice], author: this.label(message.dutyCard?.roleName)};
    }
    if (message.role === 'user') {
      const source = message.external?.kind;
      if (source !== 'web' && source !== 'mcp') return;
      return {...base, kind: 'message', author: source === 'web' ? '浏览器访客' : '外部消息'};
    }
    if (message.role !== 'assistant') return;
    const specialist = message.author?.kind === 'specialist';
    const report = (specialist && message.author?.taskId && id.startsWith('report_')) ||
      (message.jointReport && message.jointReport.kind !== 'notice');
    return {...base, kind: report ? 'report' : 'message',
      author: specialist ? this.label(message.author?.name) ?? '专员' : 'Pilot'};
  }
}
