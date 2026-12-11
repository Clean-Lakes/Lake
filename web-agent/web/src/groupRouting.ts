import type {Message, SessionSnapshot, SpecialistReplyAuthor, SuperWorkspace} from '../../shared/contracts';
import type {CrewStatus} from './components/ui/agent-crew-clean';

type BranchIdentity = Pick<SpecialistReplyAuthor, 'workerId' | 'sessionId' | 'roleId' | 'taskId'>;
type DispatchReceipt = NonNullable<Message['dispatch']> & {targetGroupSessionId?: string};
type BranchState = {status: CrewStatus; label: string};
export type GroupRouteBranch = BranchIdentity & BranchState & {
  name: string;
  avatarId?: SpecialistReplyAuthor['avatarId'];
  conversationId?: string;
  rootTurnId?: string;
};
export type GroupRoute = {sourceId: string; branches: Map<string, GroupRouteBranch>};

export function groupRoutePopoverPosition(
  anchor: Pick<DOMRectReadOnly, 'top' | 'bottom' | 'left'>,
  bounds: Pick<DOMRectReadOnly, 'top' | 'bottom' | 'left' | 'right'>,
  graph: {width: number; height: number},
) {
  if (anchor.bottom <= bounds.top || anchor.top >= bounds.bottom) return;
  const gap = 8;
  const heightLimit = 340;
  const below = Math.max(0, bounds.bottom - anchor.bottom - gap);
  const above = Math.max(0, anchor.top - gap - bounds.top);
  const naturalHeight = Math.min(heightLimit, graph.height);
  const openAbove = below < naturalHeight && above > below;
  const maxHeight = Math.min(heightLimit, openAbove ? above : below);
  if (maxHeight === 0) return;
  return {
    left: Math.max(bounds.left, Math.min(anchor.left, bounds.right - graph.width)),
    top: openAbove ? anchor.top - gap - Math.min(naturalHeight, maxHeight) : anchor.bottom + gap,
    maxHeight,
  };
}

const branchKey = ({workerId, sessionId}: BranchIdentity) => JSON.stringify([workerId, sessionId]);
const assigned: BranchState = {status: 'idle', label: '已派单'};
const reported: BranchState = {status: 'idle', label: '已回复'};
const paused: BranchState = {status: 'paused', label: '已暂停'};
const failed: BranchState = {status: 'failed', label: '执行失败'};
const stopped: BranchState = {status: 'paused', label: '已停止'};
const working: BranchState = {status: 'active', label: '执行中'};
const queued: BranchState = {status: 'waiting', label: '排队中'};
const workerState: Record<SuperWorkspace['workers'][number]['task']['state'], BranchState> = {
  queued, running: working, paused, failed, cancelled: stopped,
  waiting_external: {status: 'waiting', label: '等待外部结果'},
  waiting_user: {status: 'waiting', label: '待你处理'},
  blocked: {status: 'waiting', label: '受阻'},
  completed: {status: 'done', label: '已完成'},
};
const memberState: Record<NonNullable<SessionSnapshot['chatGroupRounds']>[number]['members'][number]['state'], BranchState> = {
  queued, running: working, replied: {status: 'done', label: '已回复'}, failed, cancelled: stopped,
  timed_out: {status: 'failed', label: '回应超时'},
  interrupted: {status: 'paused', label: '回应中断'},
};

export function groupRouteBranch(route: GroupRoute | undefined, author: BranchIdentity) {
  const branch = route?.branches.get(branchKey(author));
  return branch && (!author.roleId || branch.roleId === author.roleId) &&
    (!author.taskId || !branch.taskId || branch.taskId === author.taskId) ? branch : undefined;
}

export function groupRoutes(snapshot: Pick<SessionSnapshot, 'session' | 'messages' | 'chatGroupRounds'>, workspace?: SuperWorkspace | null) {
  const {session} = snapshot;
  const routes = new Map<string, GroupRoute>();
  const replySources = new Map<string, string>();
  if (session.workspaceRole !== 'group') return {routes, replySources};

  const scoped = workspace?.project.routerSessionId === session.id && workspace.project.projectId === session.projectId ? workspace : undefined;
  const messages = snapshot.messages.filter(message => message.sessionId === session.id);
  const messagesById = new Map(messages.map(message => [message.id, message]));
  const sourcesByBranch = new Map<string, Set<string>>();

  function add(sourceId: string, branch: GroupRouteBranch) {
    const route = routes.get(sourceId) ?? {sourceId, branches: new Map<string, GroupRouteBranch>()};
    const key = branchKey(branch);
    route.branches.set(key, {...route.branches.get(key), ...branch});
    routes.set(sourceId, route);
    const sources = sourcesByBranch.get(key) ?? new Set<string>();
    sources.add(sourceId);
    sourcesByBranch.set(key, sources);
  }

  for (const {role, dispatch} of messages) {
    if (role !== 'assistant' || !dispatch?.sourceMessageId || !dispatch.roleId) continue;
    const destination = (dispatch as DispatchReceipt).targetGroupSessionId;
    if (destination && destination !== session.id) continue;
    add(dispatch.sourceMessageId, {...assigned, workerId: dispatch.workerId, sessionId: dispatch.sessionId,
      taskId: dispatch.taskId, roleId: dispatch.roleId, name: dispatch.roleName});
  }

  const rounds = new Map([...(snapshot.chatGroupRounds ?? []), ...(scoped?.conversations ?? [])].map(round => [round.id, round]));
  for (const round of rounds.values()) {
    if (round.kind !== 'group' || round.sessionId !== session.id || round.projectId !== session.projectId || !round.sourceMessageId) continue;
    for (const member of round.members) {
      add(round.sourceMessageId, {...memberState[member.state], workerId: member.id, sessionId: member.sessionId,
        roleId: member.roleId, name: member.roleName, avatarId: member.avatarId, conversationId: round.id});
    }
  }

  for (const worker of scoped?.workers ?? []) {
    if (worker.parentWorkerId || worker.task.sessionId !== worker.sessionId ||
        (worker.task.projectId && worker.task.projectId !== session.projectId)) continue;
    const origin = worker.activity?.sourceSessionId ?? worker.sourceSessionId ?? worker.pilotSessionId;
    if (origin !== session.id) continue;
    const key = branchKey({workerId: worker.id, sessionId: worker.sessionId});
    const recorded = sourcesByBranch.get(key);
    // Once a task has several inputs, only an explicit live source can place its current state.
    const liveSource = worker.activity?.sourceSessionId === session.id ? worker.activity.sourceMessageId : undefined;
    const sourceId = liveSource ?? (recorded?.size === 1 ? recorded.values().next().value : undefined)
      ?? (!recorded?.size ? worker.pilotSourceMessageId : undefined);
    if (!sourceId || (!routes.has(sourceId) && messagesById.get(sourceId)?.role !== 'user')) continue;
    const identity = {workerId: worker.id, sessionId: worker.sessionId, roleId: worker.roleId, taskId: worker.task.taskId};
    if (routes.get(sourceId)?.branches.has(key) && !groupRouteBranch(routes.get(sourceId), identity)) continue;
    add(sourceId, {...(worker.assignmentState === 'queued' ? queued : workerState[worker.task.state]),
      ...identity, name: worker.roleName, avatarId: worker.avatarId});
  }

  for (const message of messages) {
    const author = message.author;
    if (message.role !== 'assistant' || author?.kind !== 'specialist' || message.dispatch) continue;
    const candidates = sourcesByBranch.get(branchKey(author));
    // Legacy reports can be matched only if this worker and session prove one source.
    const sourceId = message.conversation?.sourceMessageId ?? message.replyToMessageId
      ?? (candidates?.size === 1 ? candidates.values().next().value : undefined);
    if (!sourceId) continue;
    const branch = groupRouteBranch(routes.get(sourceId), author);
    if (!branch || (message.conversation && (message.conversation.kind !== 'reply' || branch.conversationId !== message.conversation.id))) continue;
    replySources.set(message.id, sourceId);
    if (branch.status === 'idle') Object.assign(branch, reported);
    branch.avatarId = author.avatarId ?? branch.avatarId;
    branch.rootTurnId = author.rootTurnId;
  }
  return {routes, replySources};
}

/** Match the dispatched task and replying invocation before showing its execution data. */
export function groupRouteExecution(branch: BranchIdentity & {rootTurnId?: string}, snapshot: SessionSnapshot, projectId: string) {
  const task = snapshot.superagent?.task;
  const root = branch.rootTurnId;
  if (snapshot.session.id !== branch.sessionId || snapshot.session.projectId !== projectId ||
      !task || task.taskId !== branch.taskId || snapshot.superagent?.roleId !== branch.roleId || !root) return;
  const runs = (snapshot.ai?.agentRuns ?? []).filter(run => ['native_subagent', 'acp_subagent'].includes(run.source ?? '') &&
    run.sessionId === branch.sessionId && run.workerId === branch.workerId && run.rootTurnId === root &&
    run.taskId === (task.executionGoalId ?? task.taskId));
  const state = snapshot.ai?.rootTurnId === root ? workerState[task.state] : undefined;
  return {runs, state};
}
