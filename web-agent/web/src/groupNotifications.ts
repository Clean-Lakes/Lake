import {useLayoutEffect, useRef} from 'react';
import type {Catalog, ChatGroup} from '../../shared/contracts';
import {api} from './api';

type Group = Pick<ChatGroup, 'projectId' | 'sessionId'>;
export type NotificationGroup = Group & {noticeId?: string};
type Host = {
  webkit?: {messageHandlers?: {lakeGroupNotifications?: {postMessage: (message: Group & {kind:'view'}) => void}}};
  lakeOpenNotificationGroup?: (projectId: string, sessionId: string, noticeId?: string | null) => boolean;
};
type Navigation = {
  confirmLeave: () => boolean | Promise<boolean>;
  open: (group: NotificationGroup, catalog: Catalog) => void;
  failed: (error: unknown) => void;
};

// Use the same ID grammar as the macOS host. A notification may outlive a
// project, so always recheck ownership with read-only endpoints before routing.
const validId = (value: unknown) => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}$/.test(value);

export function connectGroupNotifications(host: Host, navigation: Navigation, reader: Pick<typeof api, 'catalog' | 'superWorkspace'>) {
  const port = host.webkit?.messageHandlers?.lakeGroupNotifications;
  if (!port) return;
  let request: AbortController | undefined;
  let waiting: NotificationGroup | undefined;
  let blocked = false;
  let lastView: Group | undefined;

  async function route(group: NotificationGroup, signal: AbortSignal) {
    const {projectId, sessionId} = group;
    try {
      const catalog = await reader.catalog(signal);
      if (signal.aborted) return;
      if (!catalog.projects.some(p => p.id === projectId) ||
          !catalog.sessions.some(s => s.id === sessionId && s.projectId === projectId && s.workspaceRole === 'group')) {
        throw new Error('通知中的群组已不可用。');
      }
      const workspace = await reader.superWorkspace(projectId, signal);
      if (signal.aborted) return;
      if (!workspace.active || workspace.project.projectId !== projectId ||
          !workspace.chatGroups?.some(g => g.projectId === projectId && g.sessionId === sessionId)) {
        throw new Error('通知中的群组已不可用。');
      }
      if (blocked) { waiting = group; return; }
      if (await navigation.confirmLeave() && !signal.aborted) navigation.open(group, catalog);
    } catch (error) {
      if (!signal.aborted) navigation.failed(error);
    }
  }

  // Do not dismiss a dialog with unsaved edits. Only the most recent click
  // should navigate, even if the previous request returns after cancellation.
  const receive = (projectId: string, sessionId: string, noticeId?: string | null) => {
    if (host.lakeOpenNotificationGroup !== receive || !validId(projectId) || !validId(sessionId)) return false;
    if (noticeId != null && (typeof noticeId !== 'string' || !/^duty_notice_[a-zA-Z0-9][a-zA-Z0-9_.-]{0,187}$/.test(noticeId))) return false;
    request?.abort();
    request = new AbortController();
    const group = noticeId ? {projectId, sessionId, noticeId} : {projectId, sessionId};
    waiting = blocked ? group : undefined;
    if (!blocked) void route(group, request.signal);
    return true;
  };
  host.lakeOpenNotificationGroup = receive;

  const update = (visible: Group | undefined, modal: boolean) => {
    blocked = modal;
    if (!blocked && waiting) receive(waiting.projectId, waiting.sessionId, waiting.noticeId);
    const projectId = !blocked && visible ? visible.projectId : '';
    const sessionId = !blocked && visible ? visible.sessionId : '';
    if (lastView?.projectId === projectId && lastView.sessionId === sessionId) return;
    try {
      // This first post also tells the host it can deliver a cold-start click.
      port.postMessage({kind:'view', projectId, sessionId});
      lastView = {projectId, sessionId};
    } catch { /* The native window may already be closing. */ }
  };
  return {
    update,
    disconnect() {
      request?.abort();
      waiting = undefined;
      if (host.lakeOpenNotificationGroup !== receive) return;
      if (lastView?.sessionId) update(undefined, false);
      delete host.lakeOpenNotificationGroup;
    },
  };
}

// The workspace console has its own leave guard. Other editors and approvals
// must be dismissed by the user before switching conversations.
const modalSelector = 'dialog[open]:not(#workspace-console,#workspace-search-dialog),[aria-modal="true"]:not(dialog),.modal-scrim';
const panelSelector = '[role="dialog"]:not(dialog,[hidden],[inert],[aria-hidden="true"])';
const dialogSelector = 'dialog,[role="dialog"],[aria-modal="true"],.modal-scrim';

export function useGroupNotifications(ready: boolean, group: Group | undefined, {open, confirmLeave, failed}: Navigation) {
  const sync = useRef<() => void>(undefined);
  const latest = useRef(group);
  useLayoutEffect(() => {
    if (!ready || window.top !== window) return;
    const bridge = connectGroupNotifications(window as Window & Host, {open, confirmLeave, failed}, api);
    if (!bridge) return;
    const refresh = () => {
      const visible = !document.hidden && latest.current && !document.querySelector(panelSelector);
      bridge.update(visible ? latest.current : undefined, !!document.querySelector(modalSelector));
    };
    sync.current = refresh;
    // Child dialogs can be portals and can open without an App render.
    const observer = new MutationObserver(records => {
      if (records.some(r => r.type === 'attributes'
        ? r.target instanceof Element && r.target.matches(dialogSelector)
        : [...r.addedNodes, ...r.removedNodes].some(node =>
          node instanceof Element && (node.matches(dialogSelector) || node.querySelector(dialogSelector))))) refresh();
    });
    observer.observe(document.body, {childList:true, subtree:true, attributeFilter:['open','aria-modal','aria-hidden','inert']});
    document.addEventListener('visibilitychange', refresh);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', refresh);
      sync.current = undefined;
      bridge.disconnect();
    };
  }, [ready, open, confirmLeave, failed]);
  useLayoutEffect(() => {
    latest.current = group;
    sync.current?.();
  }, [ready, open, confirmLeave, failed, group?.projectId, group?.sessionId]);
}
