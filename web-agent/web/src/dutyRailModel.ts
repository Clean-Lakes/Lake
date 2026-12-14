import type {ChatGroup, SessionSnapshot, SuperWorker, SuperWorkspace} from '../../shared/contracts';
import type {LocalDuty, LocalDutyCase} from '../../shared/local-duty';
import type {RunningTask} from './components/ui/running-now-clean';
import {workerStepCounts} from './LakeRunningNow';
import {boundDutyGroup} from './localDutyModel';
import type {DutyWorkspace} from './useLocalDuties';

export type DutyRailEntry = {
  duty: LocalDuty;
  item: LocalDutyCase;
  worker: SuperWorker;
  group?: ChatGroup;
  reportId?: string;
  unread: boolean;
  task: RunningTask;
};

/** Only one live investigation already announced to this exact group may stand in for the roster. */
export function currentIslandDuty(
  entries: ReadonlyMap<string, readonly DutyRailEntry[]>,
  selectedChatGroup?: ChatGroup,
): DutyRailEntry | undefined {
  if (!selectedChatGroup) return;
  const {sessionId, projectId, revision = 1} = selectedChatGroup;
  let match: DutyRailEntry | undefined;
  for (const rows of entries.values()) {
    for (const row of rows) {
      const {group, duty, item, worker} = row;
      // Unlike the rail, don't expose work during the grace period or after a rebind.
      if (row.unread || !item.notifiedAt || group?.sessionId !== sessionId || group.projectId !== projectId ||
        duty.groupSessionId !== sessionId || duty.groupRevision !== revision ||
        !boundDutyGroup([selectedChatGroup], duty.roleId, item)) continue;
      const {activity, assignmentState, task} = worker;
      if (!activity || (worker.sourceSessionId && worker.sourceSessionId !== sessionId) ||
        (activity.sourceSessionId && activity.sourceSessionId !== sessionId) ||
        (assignmentState !== 'active' && assignmentState !== 'queued') ||
        (task.state !== 'queued' && task.state !== 'running') ||
        !['queued', 'thinking', 'tool'].includes(activity.phase)) continue;
      if (match) return;
      match = row;
    }
  }
  return match;
}

export function dutyRailEntries(
  local: DutyWorkspace | undefined,
  workspace: SuperWorkspace | null | undefined,
  seen: ReadonlySet<string>,
  workerSnapshots?: ReadonlyMap<string, SessionSnapshot>,
): Map<string, DutyRailEntry[]> {
  const entries = new Map<string, DutyRailEntry[]>();
  if (!local || !workspace?.active || local.projectId !== workspace.project.projectId) return entries;
  const {projectId} = local;
  const workers = new Map(workspace.workers.filter(w => w.localDuty && !w.parentWorkerId &&
    w.sessionId === w.task.sessionId && (!w.task.projectId || w.task.projectId === projectId) &&
    w.assignmentState !== 'archived' && w.assignmentState !== 'stopped').map(w => [w.task.taskId, w]));
  const resources = new Map(local.resources.filter(r => r.projectId === projectId).map(r => [r.id, r.name]));
  const included = new Set<string>();
  for (const duty of local.duties) {
    for (const item of duty.cases) {
      if (!item.taskId || included.has(item.id)) continue;
      const worker = workers.get(item.taskId);
      if (!worker || worker.roleId !== duty.roleId || worker.pilotSessionId !== item.groupSessionId) continue;
      const group = boundDutyGroup(local.groups, duty.roleId, item);
      if (item.groupSessionId && group?.projectId !== projectId) continue;

      const {task, activity} = worker;
      // A Grafana investigation can finish during the grace period. Only show a
      // report once its notice is due and the reviewed group actually received it.
      const reportId = task.state === 'completed' && item.notifiedAt ? worker.dutyReport?.messageId : undefined;
      if (reportId) {
        if (worker.dutyReport?.seen || seen.has(reportId) || (group && worker.pilotReport?.messageId !== reportId)) continue;
      } else if (!local.connected || local.error || !duty.enabled || duty.blocker || item.inactive ||
        item.takenAt || item.error || !['queued', 'running', 'waiting_external'].includes(task.state)) continue;

      const resource = resources.get(duty.resourceId);
      const title = resource ? resource + ' · ' + item.title : task.title;
      const counts = activity?.dutyProgress ?? workerStepCounts(worker, workerSnapshots);
      // Without a live checklist use the same stages as DutyInvestigation:
      // receipt and assignment are confirmed, investigation is still in progress.
      const phase = task.state === 'queued' ? '等待排查' : task.state === 'waiting_external' ? '等待外部结果' : '排查中';
      const step = activity?.label || phase;
      const row: RunningTask = reportId
        ? {id:worker.id, title, state:'done', done:0, total:0, step:task.reportedOutcome === 'partial' ? '部分报告未读' : '报告未读'}
        : {id:worker.id, title, state:'running', ...(counts.total
          ? {...counts, step} : {done:2, total:3, step:'排查阶段 · ' + step})};
      const rows = entries.get(duty.roleId) ?? [];
      rows.push({duty, item, worker, group, reportId, unread:!!reportId, task:row});
      entries.set(duty.roleId, rows);
      included.add(item.id);
    }
  }
  for (const rows of entries.values()) rows.sort((a,b) => Number(b.unread) - Number(a.unread) ||
    (b.worker.task.updatedAt ?? b.item.receivedAt).localeCompare(a.worker.task.updatedAt ?? a.item.receivedAt));
  return entries;
}
