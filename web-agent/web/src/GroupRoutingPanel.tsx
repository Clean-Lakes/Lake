import {lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties} from 'react';
import type {AgentRun} from '../../shared/contracts';
import {api} from './api';
import type {CrewAgent, CrewStatus} from './components/ui/agent-crew-clean';
import {groupRouteExecution, type GroupRoute, type GroupRouteBranch} from './groupRouting';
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

export function GroupRoutingPanel({id, projectId, route, onClose}: {
  id: string;
  projectId: string;
  route: GroupRoute;
  onClose: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const executions = useBranchExecutions(route, projectId);
  useLayoutEffect(() => {
    resetInspectorWindow();
    panel.current?.focus({preventScroll: true});
  }, [route.sourceId]);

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
    <div className="group-routing-scroll" key={route.sourceId}>
      <Suspense fallback={<p className="group-routing-loading" role="status">正在加载路由图…</p>}>
        <AgentCrew root={graph} title="派单流向" graphOnly/>
      </Suspense>
    </div>
  </aside>;
}
