import {toolLabels} from './activity';
import {callSubstepLabel} from './CodexActivity';
import {AgentTrail, formatDuration, type AgentTrailLabels, type TrailStep, type TrailStepState, type TrailSubstep, type TrailSubstepState} from './components/ui/agent-trail-clean';
import type {CodexActivityItem} from '../../shared/codex-activity';
import type {AICard} from '../../shared/contracts';
import type {SpecialistSteps} from '../../shared/specialist-steps';

type OperationItem = Exclude<CodexActivityItem, {kind: 'text'}>;

const lakeTrailLabels: Partial<AgentTrailLabels> = {
  title: '任务步骤',
  running: '执行中',
  approval: '需审批',
  waiting: '需要你确认',
  failed: '失败',
  declined: '已拒绝',
  done: '已完成',
  pending: '待执行',
  empty: '暂无步骤',
  untitled: '未命名步骤',
  earlier: '更早',
  more: '更多',
  fewer: '收起',
  approve: '批准',
  decline: '拒绝',
};

const cardStatusLabel: Record<string, string> = {
  failed: '失败',
  stopped: '已停止',
  cancelled: '已停止',
  interrupted: '已停止',
  pending: '待确认',
  unknown: '待核查',
};

function parseTimestampMs(iso: string | undefined): number | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : undefined;
}

function stepDurationMs(calls: readonly OperationItem[], cards: readonly AICard[]): number | undefined {
  let minStart: number | undefined;
  let maxEnd: number | undefined;
  for (const call of calls) {
    const start = parseTimestampMs(call.at);
    const end = parseTimestampMs(call.endedAt);
    if (start !== undefined) minStart = minStart === undefined ? start : Math.min(minStart, start);
    if (end !== undefined) maxEnd = maxEnd === undefined ? end : Math.max(maxEnd, end);
  }
  for (const card of cards) {
    const start = parseTimestampMs(card.at);
    if (start !== undefined) minStart = minStart === undefined ? start : Math.min(minStart, start);
  }
  if (minStart !== undefined && maxEnd !== undefined && maxEnd >= minStart) {
    return maxEnd - minStart;
  }
  return undefined;
}

function callSubstep(call: OperationItem, live: boolean): TrailSubstep {
  const state: TrailSubstepState = call.status === 'running' && live ? 'running' : call.status === 'completed' || !live ? 'done' : 'done';
  const start = parseTimestampMs(call.at);
  const end = parseTimestampMs(call.endedAt);
  const elapsed = start !== undefined && end !== undefined && end >= start ? formatDuration(end - start) : '';
  const detail = call.status === 'running' && live
    ? undefined
    : cardStatusLabel[call.status] ?? (elapsed || undefined);
  return {
    id: call.id,
    title: callSubstepLabel(call, live),
    state,
    ...(detail ? {detail} : {}),
  };
}

function nativeSubstep(card: AICard, live: boolean): TrailSubstep {
  const name = card.title ?? '';
  const title = toolLabels[name] ?? (name || '执行操作');
  const active = live && card.status === 'running';
  const state: TrailSubstepState = active ? 'running' : card.status === 'pending' ? 'pending' : 'done';
  const detail = cardStatusLabel[card.status];
  return {
    id: card.id,
    title,
    state,
    ...(detail ? {detail} : {}),
  };
}

/** Projects Lake specialist steps and their linked activity/cards into affectUI AgentTrail steps. */
export function buildLakeTrailSteps(
  progress: SpecialistSteps | undefined,
  {
    activeId,
    activity = [],
    nativeCalls = [],
    live = false,
  }: {
    activeId?: string;
    activity?: readonly CodexActivityItem[];
    nativeCalls?: readonly AICard[];
    live?: boolean;
  } = {},
): TrailStep[] {
  const steps = progress?.steps ?? [];
  if (!steps.length) return [];

  return steps.map((step) => {
    const calls = activity.filter((item): item is OperationItem => item.kind !== 'text' && item.stepId === step.id);
    const cards = nativeCalls.filter((card) => (card.data as {stepId?: string} | undefined)?.stepId === step.id);
    const substeps: TrailSubstep[] = [
      ...calls.map((call) => callSubstep(call, live)),
      ...cards.map((card) => nativeSubstep(card, live)),
    ];

    const hasPending = calls.some((call) => call.status === 'unknown') || cards.some((card) => card.status === 'pending');
    const hasFailed = calls.some((call) => call.status === 'failed') || cards.some((card) => card.status === 'failed');
    const isCurrent = step.status === 'in_progress' || (!!activeId && step.id === activeId);

    let state: TrailStepState;
    let gate = false;
    let startedAt: number | undefined;
    let duration: number | string | undefined;

    if (step.status === 'completed') {
      state = 'done';
      duration = stepDurationMs(calls, cards);
    } else if (isCurrent) {
      if (live && hasPending) {
        state = 'waiting';
        gate = true;
      } else if (live) {
        state = 'running';
        const starts = [
          ...calls.map((c) => parseTimestampMs(c.at)),
          ...cards.map((c) => parseTimestampMs(c.at)),
        ].filter((ms): ms is number => ms !== undefined);
        if (starts.length) startedAt = Math.min(...starts);
      } else if (hasFailed) {
        state = 'failed';
      } else {
        state = 'pending';
      }
    } else {
      state = 'pending';
    }

    return {
      id: step.id,
      title: step.title,
      state,
      ...(gate ? {gate: true} : {}),
      ...(state === 'running' ? {status: '执行中'} : {}),
      ...(startedAt !== undefined ? {startedAt} : {}),
      ...(duration !== undefined ? {duration} : {}),
      ...(substeps.length ? {substeps} : {}),
    };
  });
}

export function LakeAgentTrail({
  progress,
  activeId,
  activity,
  nativeCalls,
  live = false,
}: {
  progress?: SpecialistSteps;
  activeId?: string;
  activity?: readonly CodexActivityItem[];
  nativeCalls?: readonly AICard[];
  live?: boolean;
}) {
  const steps = buildLakeTrailSteps(progress, {activeId, activity, nativeCalls, live});
  return (
    <AgentTrail
      className="lake-agent-trail"
      steps={steps}
      labels={lakeTrailLabels}
      inlineStyles={false}
    />
  );
}
