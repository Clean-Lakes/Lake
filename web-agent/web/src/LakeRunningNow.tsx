import {useEffect, useState} from 'react';
import {
  RunningNow,
  RunningNowList,
  RunningNowTriggerContent,
  type RunningNowLabels,
  type RunningTask,
  type RunningTaskState,
} from './components/ui/running-now-clean';
import type {SessionSnapshot, SuperWorker, SuperWorkspace} from '../../shared/contracts';

export const lakeRunningNowLabels: Partial<RunningNowLabels> = {
  title: '后台任务',
  running: '运行中',
  needsYou: '待确认',
  needsYouOne: '待确认',
  needsYouBadge: '待确认',
  paused: '已暂停',
  pausedCount: '已暂停',
  done: '已完成',
  pause: '暂停',
  resume: '继续',
  open: '打开',
  openAll: '打开全部任务',
  empty: '当前没有运行中的任务',
  idle: '暂无运行任务',
};

const finishedTaskStates = new Set<SuperWorker['task']['state']>(['completed', 'failed', 'cancelled']);

const fallbackPhaseLabels: Record<NonNullable<SuperWorker['activity']>['phase'], string> = {
  waiting_approval: '等待确认',
  waiting_input: '等待补充信息',
  tool: '正在执行操作',
  thinking: '正在分析',
  waiting_external: '等待外部结果',
  queued: '排队等待',
};

function workerStepCounts(worker: SuperWorker, workerSnapshots?: ReadonlyMap<string, SessionSnapshot>): {done: number; total: number} {
  const snapshot = workerSnapshots?.get(worker.sessionId);
  const progress = snapshot?.ai?.specialistSteps;
  const activeRoot = snapshot?.ai?.rootTurnId ?? worker.task.originRootTurnId;
  if (!progress || progress.taskId !== worker.task.taskId) return {done: 0, total: 0};
  if (activeRoot && progress.rootTurnId && progress.rootTurnId !== activeRoot) return {done: 0, total: 0};
  const steps = progress.steps ?? [];
  return {
    done: steps.filter((step) => step.status === 'completed').length,
    total: steps.length,
  };
}

function workerStepSummary(worker: SuperWorker): string {
  const activity = worker.activity;
  if (worker.task.state === 'paused') {
    const raw = activity?.label?.trim();
    return raw && raw !== '准备处理' ? `${worker.roleName} · ${raw}` : worker.roleName;
  }
  if (!activity) return worker.roleName;
  if (activity.phase === 'waiting_input') return `${worker.roleName} · 等待你补充信息`;
  if (activity.phase === 'waiting_approval') return `${worker.roleName} · ${activity.label?.trim() || '等待操作授权'}`;
  const raw = activity.label?.trim();
  const detail = raw && raw !== '准备处理' ? raw : fallbackPhaseLabels[activity.phase];
  return `${worker.roleName} · ${detail}`;
}

/** Projects active/waiting/paused project workers into affectUI RunningNow items. */
export function buildLakeRunningTasks(
  workspace: SuperWorkspace | null | undefined,
  {
    projectId,
    workerSnapshots,
  }: {
    projectId?: string;
    workerSnapshots?: ReadonlyMap<string, SessionSnapshot>;
  } = {},
): RunningTask[] {
  if (!workspace?.active) return [];
  const workers = workspace.workers.filter((worker) => {
    if (worker.parentWorkerId) return false;
    if (worker.assignmentState === 'archived' || worker.assignmentState === 'stopped') return false;
    if (worker.task.sessionId !== worker.sessionId) return false;
    if (projectId && worker.task.projectId && worker.task.projectId !== projectId) return false;
    if (worker.task.state === 'paused') return true;
    return !!worker.activity && !finishedTaskStates.has(worker.task.state);
  });

  return workers.map((worker) => {
    const state: RunningTaskState = worker.task.state === 'paused'
      ? 'paused'
      : worker.activity && ['waiting_approval', 'waiting_input'].includes(worker.activity.phase)
        ? 'needs-you'
        : 'running';
    const {done, total} = workerStepCounts(worker, workerSnapshots);
    return {
      id: worker.id,
      title: worker.task.title?.trim() || worker.roleName,
      step: workerStepSummary(worker),
      done,
      total,
      state,
    };
  });
}

export type LakeRunningNowData = {
  workspace?: SuperWorkspace | null;
  projectId?: string;
  workerSnapshots?: ReadonlyMap<string, SessionSnapshot>;
  onOpenTask?: (workerId: string) => void;
};

export function LakeRunningNowTriggerContent({tasks}: {tasks: RunningTask[]}) {
  return <RunningNowTriggerContent tasks={tasks} labels={lakeRunningNowLabels} />;
}

export function LakeRunningNowEmbedded({
  tasks,
  onOpenTask,
  onOpenAll,
}: {
  tasks: RunningTask[];
  onOpenTask?: (workerId: string) => void;
  onOpenAll?: () => void;
}) {
  return (
    <div className="ui-rnc lake-running-now lake-running-now-embedded">
      <RunningNowList
        tasks={tasks}
        labels={lakeRunningNowLabels}
        onOpen={onOpenTask}
        onOpenAll={onOpenAll}
      />
    </div>
  );
}

export function LakeRunningNow({
  workspace,
  projectId,
  workerSnapshots,
  onOpenTask,
  onOpenAll,
}: {
  workspace?: SuperWorkspace | null;
  projectId?: string;
  workerSnapshots?: ReadonlyMap<string, SessionSnapshot>;
  onOpenTask?: (workerId: string) => void;
  onOpenAll?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const tasks = buildLakeRunningTasks(workspace, {projectId, workerSnapshots});

  useEffect(() => {
    if (!tasks.length && open) setOpen(false);
  }, [tasks.length, open]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const frame = window.requestAnimationFrame(() => {
      window.dispatchEvent(new Event('lake-chrome-resize'));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, tasks.length]);

  if (!tasks.length) return null;
  return (
    <RunningNow
      className="lake-running-now"
      tasks={tasks}
      open={open}
      onOpenChange={setOpen}
      align="end"
      labels={lakeRunningNowLabels}
      onOpen={onOpenTask ? (workerId) => { setOpen(false); onOpenTask(workerId); } : undefined}
      onOpenAll={onOpenAll ? () => { setOpen(false); onOpenAll(); } : undefined}
      inlineStyles={false}
    />
  );
}
