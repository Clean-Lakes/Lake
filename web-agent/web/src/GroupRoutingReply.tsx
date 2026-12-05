import {useId, useLayoutEffect, useRef, useState} from 'react';
import {AgentTree, type TreeAgent, type TreeAgentStatus} from './components/ui/agent-tree-clean';
import type {GroupRoutingModel, GroupRoutingNode} from './groupRoutingModel';
import {Glyph} from './Icons';
import {ProviderIcon} from './ProviderIcon';
import {modelBrand} from './modelBrand';

const phaseLabels: Record<GroupRoutingModel['phase'], string> = {
  routing: '正在派发',
  working: '已派发',
  waiting: '等待处理',
  summarizing: '正在汇总',
  settled: '已结束',
};
const treeStatus: Record<GroupRoutingNode['state'], TreeAgentStatus> = {
  queued: 'queued', running: 'running', waiting: 'waiting', external: 'queued', paused: 'queued',
  done: 'done', failed: 'failed', stopped: 'stopped', unknown: 'queued',
};

type GroupRoutingReplyProps = {
  model: GroupRoutingModel;
  live: boolean;
  animateIntake: boolean;
};

function GroupRoutingTurn({model, live, animateIntake}: GroupRoutingReplyProps) {
  const regionId = useId();
  const group = useRef<HTMLElement>(null);
  const userToggled = useRef(false);
  const previous = useRef({phase: model.phase, live});
  const [open, setOpen] = useState(live || model.phase !== 'settled');
  const animate = live && open && previous.current.live;
  useLayoutEffect(() => {
    if (previous.current.live && previous.current.phase !== 'settled' && model.phase === 'settled'
        && !userToggled.current && !group.current?.contains(document.activeElement)) {
      setOpen(false);
    }
    previous.current = {phase: model.phase, live};
  }, [model.phase, live]);

  const byParent = new Map<string | undefined, GroupRoutingNode[]>();
  for (const node of model.nodes) {
    const siblings = byParent.get(node.parentId);
    if (siblings) siblings.push(node);
    else byParent.set(node.parentId, [node]);
  }
  const roots = byParent.get(undefined) ?? [];

  function branch(node: GroupRoutingNode): TreeAgent {
    const name = node.model?.modelId;
    const avatar = name
      ? <ProviderIcon brand={modelBrand(name, '', node.model?.providerId)} size={13}/>
      : <Glyph name="lakeSpecialists" size={14}/>;
    return {
      id: node.id, name: node.name, task: '', avatar, status: treeStatus[node.state], statusLabel: node.label,
      started: node.started, ended: node.ended, children: byParent.get(node.id)?.map(branch),
    };
  }

  const phaseLabel = phaseLabels[model.phase];
  const root: TreeAgent = {
    id: 'lake:super-agent', name: 'Super-agent', task: '', avatar: <Glyph name="lakeNetwork" size={14}/>,
    status: model.phase === 'settled' ? 'done' : model.phase === 'waiting' ? 'waiting' : 'running',
    statusLabel: phaseLabel,
    children: roots.map(branch),
  };

  return <section className="group-routing-reply" ref={group} data-phase={model.phase}
    data-live={live || undefined} aria-label="群组回答路由">
    {live && <span className="visually-hidden" role="status">{phaseLabel}{roots.length > 0 && `，${roots.length} 位专员`}</span>}
    {!live && roots.length > 0 && <button type="button" className="group-routing-toggle" aria-expanded={open}
      aria-controls={regionId} onClick={() => {userToggled.current = true; setOpen(current => !current);}}>
      <Glyph name={open ? 'chevron' : 'next'} size={12}/>
      <span>派发记录</span>
      <span>{roots.length} 位专员</span>
    </button>}
    <div id={regionId} className="group-routing-content" data-static={!animate || undefined} hidden={!open}>
      {(open || live) && <AgentTree root={root} title="本轮分工" className="group-routing-tree"
        showHeader={false} showCost={false} showDispatchMotion animate={animate}
        animateOnMount={animateIntake} onCollapsedChange={() => {userToggled.current = true;}}/>}
    </div>
  </section>;
}

export function GroupRoutingReply(props: GroupRoutingReplyProps) {
  return <GroupRoutingTurn key={props.model.turnId} {...props}/>;
}
