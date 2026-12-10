import {lazy, Suspense, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {ChatGroupMember} from '../../shared/contracts';
import {Glyph} from './Icons';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import {groupRouterData, groupRoutes, type GroupRoute, type GroupRoutingSnapshot} from './groupRouting';
import {resetInspectorWindow} from './inspectorWindow';
import './groupRouting.css';

export type GroupRoutingView = 'graph' | 'list';

const AgentRouter = lazy(() => import('./components/ui/agent-router-clean').then(({AgentRouter}) => ({default: AgentRouter})));
const pageSize = 8;
const routeTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

function RouteRecipient({recipient, member}: {
  recipient: GroupRoute['recipients'][number];
  member?: ChatGroupMember;
}) {
  return <li className="group-routing-recipient" title={recipient.roleName}>
    <SuperRoleAvatar roleId={recipient.roleId} name={recipient.roleName} avatarId={recipient.avatarId ?? member?.avatarId} size={21} motion="still"/>
    <span>{recipient.roleName}</span>
  </li>;
}

function GroupRoutingHistory({snapshot, members, view}: {
  snapshot: GroupRoutingSnapshot;
  members?: readonly ChatGroupMember[];
  view: GroupRoutingView;
}) {
  const [page, setPage] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const routes = useMemo(() => groupRoutes(snapshot), [snapshot]);
  const roster = useMemo(() => new Map(members?.map(member => [member.roleId, member])), [members]);
  const lastPage = Math.max(0, Math.ceil(routes.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const offset = currentPage * pageSize;
  const visible = routes.slice(offset, offset + pageSize);
  const graph = view === 'graph' ? groupRouterData(visible, members, {groupModel: snapshot.model?.modelName ?? undefined}) : undefined;

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [currentPage, view]);

  if (!visible.length) return <p className="group-routing-empty">暂无派单记录</p>;
  return <>
    <div className="group-routing-scroll" ref={scroll}>
      {graph
        ? <Suspense fallback={<p className="group-routing-empty" role="status">正在加载流程图…</p>}>
          <AgentRouter key={currentPage} {...graph} title="派单流向" layout="lanes" max={graph.requests.length}/>
        </Suspense>
        : <ol className="group-routing-list" aria-label="群聊派单记录">
          {visible.map(route => <li className="group-routing-record" key={route.id}>
            <strong title={route.label}>{route.label}</strong>
            {route.recipients.length > 0
              ? <ul aria-label="接收专员">{route.recipients.map(recipient => <RouteRecipient key={recipient.roleId} recipient={recipient} member={roster.get(recipient.roleId)}/>)}</ul>
              : <small>分派中</small>}
            {Number.isFinite(Date.parse(route.createdAt)) && <time dateTime={route.createdAt}>{routeTime.format(new Date(route.createdAt))}</time>}
          </li>)}
        </ol>}
    </div>
    {lastPage > 0 && <nav className="group-routing-pages" aria-label="群聊路由分页">
      <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><Glyph name="previous" size={14}/>较新</button>
      <span aria-live="polite">{offset + 1}–{offset + visible.length} / 共 {routes.length} 条</span>
      <button type="button" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>更早<Glyph name="next" size={14}/></button>
    </nav>}
  </>;
}

export function GroupRoutingPanel({id, sessionId, title, snapshot, members, view, onView, onClose}: {
  id: string;
  sessionId: string;
  title: string;
  snapshot?: GroupRoutingSnapshot | null;
  members?: readonly ChatGroupMember[];
  view: GroupRoutingView;
  onView: (view: GroupRoutingView) => void;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { close.current?.focus({preventScroll: true}); }, []);
  // The group routing panel takes over the session inspector slot. Release a frozen
  // inspector viewport so the webview fills the window and the panel gets its full width.
  useLayoutEffect(() => { resetInspectorWindow(); }, []);
  return <aside className="group-routing-panel" id={id} aria-labelledby={`${id}-title`}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
    <header className="group-routing-heading">
      <div><h2 id={`${id}-title`}>群聊路由</h2><p title={title}>{title}</p></div>
      <button ref={close} className="icon-button" type="button" aria-label="关闭群聊路由" onClick={onClose}><Glyph name="close" size={16}/></button>
    </header>
    <div className="group-routing-views" role="group" aria-label="路由展示样式">
      <button type="button" aria-pressed={view === 'graph'} onClick={() => onView('graph')}><Glyph name="lakeWorkflow" size={15}/>流程图</button>
      <button type="button" aria-pressed={view === 'list'} onClick={() => onView('list')}><Glyph name="listTasks" size={15}/>列表</button>
    </div>
    {snapshot?.session.id === sessionId
      ? <GroupRoutingHistory key={sessionId} snapshot={snapshot} members={members} view={view}/>
      : <p className="group-routing-empty" role="status">正在加载群聊路由…</p>}
  </aside>;
}
