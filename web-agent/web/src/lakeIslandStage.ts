import type {AIQuestionRequest,SpecialistQuestion,SpecialistReplyAuthor,SuperWorkspace,WorkSession} from '../../shared/contracts';
import type {AvatarMotion, ConversationActivity} from './superAgentPresentation';
import type {PilotParticipant, SuperPilotActivity} from './superPilotActivity';

export type LakeIslandStage = 'idle' | 'intake' | 'working' | 'choose' | 'waiting' | 'summarizing';
export type LakeIslandRosterMode = 'idle' | 'intake' | 'focus';

/** Use the actual request, never a progress label, tool outcome or refresh timestamp.
 * A second approval on the same worker must still open the island. */
export function islandApprovalKey(
  workspace: SuperWorkspace | null | undefined,
  sessionId: string | null | undefined,
  participants: readonly PilotParticipant[] | undefined,
) {
  if (!workspace?.active || !sessionId || workspace.project.routerSessionId !== sessionId) return;
  for (const person of participants ?? []) {
    if (person.phase !== 'waiting_approval' || !person.approvalWorkerId) continue;
    const worker = workspace.workers.find(row => row.id === person.approvalWorkerId && row.roleId === person.roleId);
    const activity = worker?.activity;
    if (worker && activity?.phase === 'waiting_approval' && activity.approvalId) {
      return JSON.stringify(['approval', sessionId, worker.id, activity.approvalId]);
    }
  }
}

export type IslandQuestionTarget = {
  key: string;
  sessionId: string;
  request: AIQuestionRequest;
  author?: SpecialistReplyAuthor;
  taskTitle?: string;
  isSpecialist: boolean;
};

/** Resolves the highest-priority pending question to host inside the floating island. */
export function resolveIslandQuestionTarget({
  selectedSuperPilot,
  specialistQuestions,
  sessionId,
  sessionQuestion,
}: {
  selectedSuperPilot: boolean;
  specialistQuestions?: readonly SpecialistQuestion[];
  sessionId?: string | null;
  sessionQuestion?: AIQuestionRequest;
}): IslandQuestionTarget | undefined {
  if (selectedSuperPilot && specialistQuestions?.length) {
    const first = specialistQuestions[0]!;
    return {
      key: `${first.author.sessionId}:${first.request.id}`,
      sessionId: first.author.sessionId,
      request: first.request,
      author: first.author,
      taskTitle: first.taskTitle,
      isSpecialist: true,
    };
  }
  if (sessionId && sessionQuestion) {
    return {
      key: `${sessionId}:${sessionQuestion.id}`,
      sessionId,
      request: sessionQuestion,
      isSpecialist: false,
    };
  }
  return undefined;
}

export type LakeIslandPresentation = {
  stage: LakeIslandStage;
  dropletLeading: boolean;
  dropletMotion: AvatarMotion;
  compactSummary?: string;
  rosterMode: LakeIslandRosterMode;
};

function cleanSpecialistDetail(detail?: string): string {
  const trimmed = detail?.trim() ?? '';
  if (!trimmed || trimmed === '准备处理') return '';
  return trimmed;
}

/** Derives Lake Island's first-response, handoff, choice, confirmation, and summary visual states. */
export function deriveLakeIslandPresentation({
  selectedSuperPilot,
  pilotHeaderActivity,
  avatarState,
  fallbackMotion,
  sessionStatus,
  participants = [],
  hasSpecialists = false,
  hasPendingQuestion = false,
  questionAuthorName,
}: {
  selectedSuperPilot: boolean;
  pilotHeaderActivity: SuperPilotActivity | null;
  avatarState?: ConversationActivity;
  fallbackMotion: AvatarMotion;
  sessionStatus?: WorkSession['status'];
  participants?: readonly PilotParticipant[];
  hasSpecialists?: boolean;
  hasPendingQuestion?: boolean;
  questionAuthorName?: string;
}): LakeIslandPresentation {
  if (!selectedSuperPilot) {
    return {
      stage: 'idle',
      dropletLeading: false,
      dropletMotion: fallbackMotion,
      rosterMode: 'idle',
    };
  }

  if (hasPendingQuestion) {
    return {
      stage: 'choose',
      dropletLeading: false,
      dropletMotion: 'still',
      compactSummary: questionAuthorName ? `${questionAuthorName} · 待你选择` : '待你选择 · 点击展开',
      rosterMode: participants.length > 0 ? 'focus' : 'idle',
    };
  }

  const waiting =
    sessionStatus === 'waiting_approval' ||
    pilotHeaderActivity?.status === 'waiting_approval' ||
    pilotHeaderActivity?.phase === 'waiting_approval' ||
    pilotHeaderActivity?.phase === 'waiting_input';
  if (waiting) {
    const waitingParticipant =
      participants.find(person => person.phase === 'waiting_approval' || person.phase === 'waiting_input') ??
      pilotHeaderActivity?.participants.find(person => person.phase === 'waiting_approval' || person.phase === 'waiting_input');
    const compactSummary = waitingParticipant
      ? `${waitingParticipant.name} · ${waitingParticipant.phase === 'waiting_input' ? '等待补充' : '待确认'}`
      : pilotHeaderActivity?.label || '等待确认';
    return {
      stage: 'waiting',
      dropletLeading: false,
      dropletMotion: 'still',
      compactSummary,
      rosterMode: participants.length > 0 ? 'focus' : 'idle',
    };
  }

  if (pilotHeaderActivity?.phase === 'summarizing') {
    return {
      stage: 'summarizing',
      dropletLeading: true,
      dropletMotion: 'working',
      compactSummary: '汇总结果…',
      rosterMode: 'idle',
    };
  }

  const hasMovingParticipant =
    participants.some(person => person.moving) ||
    !!pilotHeaderActivity?.participants.some(person => person.moving);
  const hasQueuedParticipant =
    participants.some(person => person.phase === 'queued') ||
    !!pilotHeaderActivity?.participants.some(person => person.phase === 'queued');
  const hasAssignedParticipant = hasMovingParticipant || hasQueuedParticipant;

  if (
    pilotHeaderActivity &&
    hasAssignedParticipant &&
    (pilotHeaderActivity.animated || pilotHeaderActivity.status === 'investigating' || pilotHeaderActivity.phase === 'queued')
  ) {
    const lead =
      participants.find(person => person.moving) ??
      pilotHeaderActivity.participants.find(person => person.moving) ??
      participants.find(person => person.phase === 'queued') ??
      pilotHeaderActivity.participants.find(person => person.phase === 'queued') ??
      pilotHeaderActivity.participants[0];
    const detail = cleanSpecialistDetail(lead?.detail);
    const compactSummary = lead
      ? `${lead.name} · ${detail || '处理中'}`
      : pilotHeaderActivity.label || '处理中';
    return {
      stage: 'working',
      dropletLeading: false,
      dropletMotion: 'still',
      compactSummary,
      rosterMode: 'focus',
    };
  }

  if (avatarState === 'running' || pilotHeaderActivity?.animated) {
    return {
      stage: 'intake',
      dropletLeading: true,
      dropletMotion: 'working',
      compactSummary: hasSpecialists ? '正在分派…' : '正在处理…',
      rosterMode: participants.length > 0 ? 'intake' : 'idle',
    };
  }

  return {
    stage: 'idle',
    dropletLeading: false,
    dropletMotion: fallbackMotion,
    rosterMode: 'idle',
  };
}
