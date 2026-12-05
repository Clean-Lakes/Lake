import {useCallback, useId, useLayoutEffect, useRef, useState} from 'react';
import {AgentRouter, type RouterAgent, type RouterRequest, type RouterStatus} from './components/ui/agent-router-clean';
import {AgentTree, type TreeAgent, type TreeAgentStatus} from './components/ui/agent-tree-clean';
import type {GroupRoutingModel, GroupRoutingNode} from './groupRoutingModel';
import {Glyph} from './Icons';
import {ProviderIcon} from './ProviderIcon';
import {modelBrand} from './modelBrand';

const routerId = 'lake:super-agent';
const incomingId = 'lake:incoming';
const phaseLabels: Record<GroupRoutingModel['phase'], string> = {
  routing: '正在分派',
  working: '专员处理中',
  waiting: '等待处理',
  summarizing: '正在汇总',
  settled: '本轮已结束',
};
const routerStatus: Record<GroupRoutingNode['state'], RouterStatus> = {
  queued: 'idle', running: 'active', waiting: 'waiting', external: 'paused', paused: 'paused',
  done: 'done', failed: 'failed', stopped: 'paused', unknown: 'idle',
};
const treeStatus: Record<GroupRoutingNode['state'], TreeAgentStatus> = {
  queued: 'queued', running: 'running', waiting: 'waiting', external: 'queued', paused: 'queued',
  done: 'done', failed: 'failed', stopped: 'stopped', unknown: 'queued',
};

function agentModel(node: GroupRoutingNode) {
  const model = node.model?.modelId;
  return model ? {
    model,
    modelLogo: <ProviderIcon brand={modelBrand(model, '', node.model?.providerId)} size={11}/>,
  } : undefined;
}

function GroupRoutingTurn({model, request, live, animateIntake}: {
  model: GroupRoutingModel;
  request: string;
  live: boolean;
  animateIntake: boolean;
}) {
  const regionId = useId();
  const group = useRef<HTMLElement>(null);
  const userToggled = useRef(false);
  const previous = useRef({phase: model.phase, live});
  const [open, setOpen] = useState(live || model.phase !== 'settled');

  // Restored deliveries already arrived. A new turn can receive dispatch in its first snapshot.
  const roots = model.nodes.filter(node => node.parentId === undefined);
  const [landed, setLanded] = useState<ReadonlySet<string>>(() =>
    new Set(live && animateIntake ? [] : roots.map(node => node.id)));
  const onRequestArrive = useCallback((id: string) => {
    setLanded(current => current.has(id) ? current : new Set([...current, id]));
  }, []);
  const resume = live && !previous.current.live;
  const animate = live && open && !resume;
  useLayoutEffect(() => {
    if (previous.current.live && previous.current.phase !== 'settled' && model.phase === 'settled'
        && !userToggled.current && !group.current?.contains(document.activeElement)) {
      setOpen(false);
    }
    previous.current = {phase: model.phase, live};
  }, [model.phase, live]);

  const trimmed = request.trim();
  const firstLine = trimmed.split('\n', 1)[0] ?? '';
  const title = Array.from(firstLine).slice(0, 120).join('').trim() || '群聊消息';
  const preview = trimmed.length > firstLine.length ? trimmed.slice(0, 320) : undefined;
  const phaseLabel = phaseLabels[model.phase];
  const requests: RouterRequest[] = roots.map(node => ({
    id: node.id, title, preview, channel: 'chat', status: 'routed', to: node.id,
  }));
  if (model.phase === 'routing') requests.unshift({id: incomingId, title, preview, channel: 'chat', status: 'routing'});
  const agents: RouterAgent[] = roots.map(node => ({
    id: node.id, name: node.name, status: routerStatus[node.state], activity: node.label, ...agentModel(node),
  }));
  const router: RouterAgent = {
    id: routerId, name: 'Super-agent', activity: phaseLabel,
    status: model.phase === 'routing' || model.phase === 'summarizing' ? 'active' : model.phase === 'settled' ? 'done' : 'idle',
  };

  const byParent = new Map<string, GroupRoutingNode[]>();
  for (const node of model.nodes) {
    if (node.parentId === undefined) continue;
    const siblings = byParent.get(node.parentId);
    if (siblings) siblings.push(node);
    else byParent.set(node.parentId, [node]);
  }
  function branch(node: GroupRoutingNode): TreeAgent {
    const display = agentModel(node);
    const status = treeStatus[node.state];
    return {
      id: node.id, name: node.name, task: '', status,
      model: display?.model, avatar: display?.modelLogo,
      statusLabel: status === 'queued' && node.state !== 'queued' ? node.label : undefined,
      ask: node.state === 'waiting' ? node.label : undefined,
      error: node.state === 'failed' ? node.label : undefined,
      started: node.started, ended: node.ended,
      children: byParent.get(node.id)?.map(branch),
    };
  }
  const root: TreeAgent = {
    id: routerId, name: router.name, task: title, avatar: <Glyph name="lakeNetwork" size={14}/>,
    status: model.phase === 'settled' ? 'done' : 'running',
    children: roots.filter(node => !animate || landed.has(node.id)).map(branch),
  };

  return <section className="group-routing-reply" ref={group} data-phase={model.phase}
    data-live={live || undefined} aria-label="群组回答路由">
    {(roots.length > 0 || !open) && <button type="button" className="group-routing-toggle" aria-expanded={open}
      aria-controls={regionId} onClick={() => {userToggled.current = true; setOpen(current => !current);}}>
      <Glyph name={open ? 'chevron' : 'next'} size={12}/>
      <span>派发记录</span>
      {roots.length > 0 && <span>{roots.length} 位专员</span>}
    </button>}
    <div id={regionId} className="group-routing-content" data-static={!animate || undefined} hidden={!open}>
      {(open || live) && <>
        <AgentRouter router={router} agents={agents} requests={requests} title="群组派发" max={requests.length}
          animate={animate} animateOnMount={animateIntake} onRequestArrive={onRequestArrive}/>
        {roots.length > 0 && <AgentTree root={root} title="执行树" showCost={false} animate={animate}
          animateOnMount={animateIntake} onCollapsedChange={() => {userToggled.current = true;}}/>}
      </>}
    </div>
  </section>;
}

export function GroupRoutingReply(props: Parameters<typeof GroupRoutingTurn>[0]) {
  return <GroupRoutingTurn key={props.model.turnId} {...props}/>;
}
