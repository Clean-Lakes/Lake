import {lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject} from 'react';
import type {AgentRun} from '../../shared/contracts';
import {api} from './api';
import type {CrewAgent, CrewStatus} from './components/ui/agent-crew-clean';
import {findGroupRouteTrigger} from './GroupRoutingMark';
import {groupRouteExecution, groupRoutePopoverPosition, type GroupRoute, type GroupRouteBranch} from './groupRouting';
import {resetInspectorWindow} from './inspectorWindow';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import './groupRouting.css';

const AgentCrew = lazy(() => import('./components/ui/agent-crew-clean').then(({AgentCrew}) => ({default: AgentCrew})));

const runState: Record<AgentRun['status'], {status: CrewStatus; label: string}> = {
  queued: {status: 'waiting', label: '排队中'},
  running: {status: 'active', label: '执行中'},
  waiting_approval: {status: 'waiting', label: '待确认'},
  waiting_input: {status: 'waiting', label: '等待补充'},
  completed: {status: 'done', label: '已完成'},
  failed: {status: 'failed', label: '执行失败'},
  cancelled: {status: 'paused', label: '已停止'},
  interrupted: {status: 'paused', label: '已中断'},
  unknown: {status: 'idle', label: '状态未知'},
};

type RunTarget = Pick<GroupRouteBranch, 'sessionId' | 'workerId' | 'taskId' | 'roleId' | 'rootTurnId'>;
type BranchExecutions = {key: string; byBranch: Map<string, ReturnType<typeof groupRouteExecution>>};
function useBranchExecutions(route: GroupRoute, projectId: string) {
  const key = JSON.stringify([...route.branches].flatMap(([id, branch]) => {
    const {sessionId, workerId, taskId, roleId, rootTurnId} = branch;
    return taskId && rootTurnId ? [[id, {sessionId, workerId, taskId, roleId, rootTurnId}]] : [];
  }));
  const [result, setResult] = useState<BranchExecutions>();
  useEffect(() => {
    const targets = JSON.parse(key) as [string, RunTarget][];
    if (!targets.length) return;
    const controller = new AbortController();
    void Promise.all(targets.map(async ([id, target]) => {
      try {
        const snapshot = await api.snapshot(target.sessionId, controller.signal, target.taskId);
        return [id, groupRouteExecution(target, snapshot, projectId)] as const;
      } catch {
        return [id, undefined] as const;
      }
    })).then(entries => {
      if (!controller.signal.aborted) setResult({key, byBranch: new Map(entries)});
    });
    return () => controller.abort();
  }, [key, projectId]);
  return result?.key === key ? result.byBranch : undefined;
}

export function GroupRoutingPanel({id, projectId, route, opener, onClose}: {
  id: string;
  projectId: string;
  route: GroupRoute;
  opener: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const sourceId = route.sourceId;
  const executions = useBranchExecutions(route, projectId);
  useLayoutEffect(() => {
    resetInspectorWindow();
    const element = panel.current;
    const layout = element?.parentElement;
    const chat = layout?.querySelector<HTMLElement>('.conversation');
    const content = tree.current;
    const scroll = body.current;
    if (!element || !layout || !chat || !content || !scroll) return;
    scroll.scrollTo(0, 0);

    let pendingFocus = true;
    let frame = 0;
    function position() {
      if (!element || !layout || !chat || !content || !scroll) return;
      if (getComputedStyle(element).position === 'absolute') {
        const trigger = findGroupRouteTrigger(chat, sourceId, opener.current);
        const chatBounds = chat.getBoundingClientRect();
        const parentBounds = layout.getBoundingClientRect();
        const chatStyle = getComputedStyle(chat);
        const scrollStyle = getComputedStyle(scroll);
        const inset = 12;
        const height = content.offsetHeight + Number.parseFloat(scrollStyle.paddingTop) +
          Number.parseFloat(scrollStyle.paddingBottom) + element.offsetHeight - element.clientHeight;
        const placement = trigger && groupRoutePopoverPosition(trigger.getBoundingClientRect(), {
          left: parentBounds.left + inset,
          right: parentBounds.right - inset,
          top: chatBounds.top + (Number.parseFloat(chatStyle.scrollPaddingTop) || inset),
          bottom: chatBounds.bottom - inset,
        }, {width: element.offsetWidth, height});
        element.toggleAttribute('data-anchor-positioned', Boolean(placement));
        if (!placement) return;
        element.style.setProperty('--group-routing-left', `${placement.left - parentBounds.left}px`);
        element.style.setProperty('--group-routing-top', `${placement.top - parentBounds.top}px`);
        element.style.setProperty('--group-routing-max-height', `${placement.maxHeight}px`);
      }
      if (pendingFocus) {
        pendingFocus = false;
        element.focus({preventScroll: true});
      }
    }
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    }
    const observer = new ResizeObserver(schedule);
    [layout, chat, content].forEach(node => observer.observe(node));
    const timeline = chat.querySelector('.timeline-list');
    if (timeline) observer.observe(timeline);
    chat.addEventListener('scroll', schedule, {passive: true});
    window.addEventListener('lake-workbench-layout', schedule);
    position();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      chat.removeEventListener('scroll', schedule);
      window.removeEventListener('lake-workbench-layout', schedule);
    };
  }, [sourceId, opener]);

  const graph: CrewAgent = {
    id: 'lake', name: 'Lake', status: 'idle', statusLabel: '已派单', activity: '群聊调度',
    children: [...route.branches].map(([id, branch]) => {
      const execution = executions?.get(id);
      const state = execution?.state ?? branch;
      return {
        id, name: branch.name, status: state.status, statusLabel: state.label,
        logo: <SuperRoleAvatar roleId={branch.roleId} name={branch.name} avatarId={branch.avatarId} size={22} motion="still"/>,
        children: execution?.runs.map(run => ({
          id: JSON.stringify([id, run.id]), name: run.name ?? run.task, status: runState[run.status].status,
          statusLabel: runState[run.status].label,
        })),
      };
    }),
  };

  return <aside ref={panel} className="group-routing-panel" id={id} aria-label="本次派单路由" tabIndex={-1}
    style={{'--group-routing-branch-count': route.branches.size} as CSSProperties}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
    <div className="group-routing-scroll" ref={body}>
      <div className="group-routing-tree" ref={tree}>
        <Suspense fallback={<p className="group-routing-loading" role="status">正在加载路由图…</p>}>
          <AgentCrew key={sourceId} root={graph} title="派单流向" graphOnly/>
        </Suspense>
      </div>
    </div>
  </aside>;
}
