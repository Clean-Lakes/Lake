import {lazy, Suspense, useLayoutEffect, useMemo, useRef, useState} from 'react';
import type {ChatGroupMember, ModelDisplayState, SuperWorkspace} from '../../shared/contracts';
import {AgentBackendLogo} from './AgentBackendLogo';
import {Glyph} from './Icons';
import {ProviderIcon} from './ProviderIcon';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import {groupRouterData, groupRoutes, type GroupRoutingSnapshot} from './groupRouting';
import {resetInspectorWindow} from './inspectorWindow';
import {modelBrand} from './modelBrand';
import './groupRouting.css';

const AgentRouter = lazy(() => import('./components/ui/agent-router-clean').then(({AgentRouter}) => ({default: AgentRouter})));
const pageSize = 8;

function GroupRoutingHistory({snapshot, members, workspace, model}: {
  snapshot: GroupRoutingSnapshot;
  members?: readonly ChatGroupMember[];
  workspace?: SuperWorkspace | null;
  model?: ModelDisplayState | null;
}) {
  const [page, setPage] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const routes = useMemo(() => groupRoutes(snapshot), [snapshot]);
  const lastPage = Math.max(0, Math.ceil(routes.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const offset = currentPage * pageSize;
  const visible = useMemo(() => routes.slice(offset, offset + pageSize), [routes, offset]);
  const live = workspace?.project.routerSessionId === snapshot.session.id && workspace.project.projectId === snapshot.session.projectId
    ? workspace : undefined;
  const groupModel = model?.modelConfigured ? model.modelName || model.modelId || undefined : undefined;
  const graph = useMemo(() => groupRouterData(visible, members, {
    groupModel, workers: live?.workers, channels: live?.channels,
  }), [visible, members, groupModel, live?.workers, live?.channels]);
  const routerModelBrand = groupModel && modelBrand(model?.modelId ?? groupModel, groupModel, model?.modelSelection?.providerName);

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [currentPage]);

  if (!visible.length) return <p className="group-routing-empty">暂无派单记录</p>;
  return <>
    <div className="group-routing-scroll" ref={scroll}>
      <Suspense fallback={<p className="group-routing-empty" role="status">正在加载流程图…</p>}>
        <AgentRouter key={currentPage} title="派单流向" layout="lanes" minLaneWidth={148} scrollLanes max={graph.requests.length} requests={graph.requests} detailBoundary={scroll}
          router={{...graph.router, modelLogo: routerModelBrand && <ProviderIcon brand={routerModelBrand} size={13}/>}}
          agents={graph.agents.map(({backend, avatarId, ...agent}) => ({
            ...agent,
            logo: <SuperRoleAvatar roleId={agent.id} name={agent.name} avatarId={avatarId} size={22} motion="still"/>,
            modelLogo: backend?.model?.modelId ? <ProviderIcon brand={modelBrand(backend.model.modelId)} size={13}/>
              : backend && <AgentBackendLogo backend={backend} size={13}/>,
          }))}/>
      </Suspense>
    </div>
    {lastPage > 0 && <nav className="group-routing-pages" aria-label="群聊路由分页">
      <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><Glyph name="previous" size={14}/>较新</button>
      <span aria-live="polite">{offset + 1}–{offset + visible.length} / 共 {routes.length} 条</span>
      <button type="button" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>更早<Glyph name="next" size={14}/></button>
    </nav>}
  </>;
}

export function GroupRoutingPanel({id, sessionId, title, snapshot, members, workspace, model, onClose}: {
  id: string;
  sessionId: string;
  title: string;
  snapshot?: GroupRoutingSnapshot | null;
  members?: readonly ChatGroupMember[];
  workspace?: SuperWorkspace | null;
  model?: ModelDisplayState | null;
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
    {snapshot?.session.id === sessionId
      ? <GroupRoutingHistory key={sessionId} snapshot={snapshot} members={members} workspace={workspace} model={model}/>
      : <p className="group-routing-empty" role="status">正在加载群聊路由…</p>}
  </aside>;
}
