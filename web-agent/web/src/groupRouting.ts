import type {ChatGroupMember, Message, SessionSnapshot, SpecialistChannelInfo, SpecialistConversationMember, SuperWorker} from '../../shared/contracts';
import {agentBackendName, type AgentBackendRef} from '../../shared/external-agents';
import {record} from '../../shared/route-dispatch';
import type {AgentRouterProps, RouterAgent, RouterRequest, RouterStatus} from './components/ui/agent-router-clean';
import {confirmedRouteReceipt, matchesPilotForwarding} from './routeDispatchPresentation';
import {specialistTaskActivity} from './superAgentPresentation';

type DispatchReceipt = NonNullable<Message['dispatch']> & {targetGroupSessionId?: string; taskTitle?: string};
type Recipient = Pick<ChatGroupMember, 'roleId' | 'roleName' | 'avatarId'> & {
  dispatch?: DispatchReceipt;
  reason?: string;
  member?: Pick<SpecialistConversationMember, 'state' | 'execution'>;
};
export type GroupRoutingSnapshot = Pick<SessionSnapshot, 'session' | 'messages' | 'chatGroupRounds' | 'ai'> & {
  groupRoutingMessageIds?: readonly string[];
};
export type GroupRoute = {
  id: string;
  label: string;
  createdAt: string;
  recipients: Recipient[];
  text?: string;
  from?: string;
  subject?: string;
  pending?: boolean;
};
type RouteEntry = Omit<GroupRoute, 'recipients'> & {recipients: Map<string, Recipient>};
type GroupRoutingAgent = RouterAgent & {avatarId?: Recipient['avatarId']; backend?: AgentBackendRef};
type GroupRoutingRequest = RouterRequest & {
  sourceMessageId: string;
  recipientState?: {status: RouterStatus; label: string};
};
export type GroupRoutingSelection = Pick<GroupRoutingRequest, 'id' | 'sourceMessageId'>;
type GroupRoutingOptions = {
  groupModel?: string;
  workers?: readonly SuperWorker[];
  channels?: readonly SpecialistChannelInfo[];
};
const routeTime = new Intl.DateTimeFormat('zh-CN', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'});
const compact = (value: string) => value.replace(/\s+/g, ' ').trim();
const clip = (value: string, max: number) => value.length > max ? value.slice(0, max) + '…' : value;

const workerPresentation: Record<SuperWorker['task']['state'], {status: RouterStatus; label: string}> = {
  queued: {status: 'waiting', label: '排队中'},
  running: {status: 'active', label: '执行中'},
  waiting_external: {status: 'waiting', label: '等待外部结果'},
  waiting_user: {status: 'waiting', label: '待你处理'},
  paused: {status: 'paused', label: '已暂停'},
  blocked: {status: 'waiting', label: '受阻'},
  completed: {status: 'done', label: '已完成'},
  failed: {status: 'failed', label: '执行失败'},
  cancelled: {status: 'paused', label: '已停止'},
};
const memberPresentation: Record<SpecialistConversationMember['state'], {status: RouterStatus; label: string}> = {
  queued: workerPresentation.queued,
  running: {status: 'active', label: '正在回复'},
  replied: {status: 'done', label: '已回复'},
  failed: workerPresentation.failed,
  timed_out: {status: 'failed', label: '回应超时'},
  cancelled: workerPresentation.cancelled,
  interrupted: {status: 'paused', label: '回应中断'},
};

export function groupRoutes(snapshot: GroupRoutingSnapshot): GroupRoute[] {
  const {session, chatGroupRounds, groupRoutingMessageIds} = snapshot;
  if (session.workspaceRole !== 'group') return [];

  const messages = snapshot.messages.filter(message => message.sessionId === session.id);
  const requests = new Map(messages.filter(message => message.role === 'user').map(message => [message.id, message]));
  const routes = new Map<string, RouteEntry>();
  const decisions = new Map<string, {receipt: Record<string, unknown>; reason: string}>();
  for (const card of snapshot.ai?.cards ?? []) {
    const receipt = confirmedRouteReceipt(card, {allowRecordedHandoff: true});
    const args = record(record(card.data)?.arguments);
    const reason = args?.reason;
    if (typeof receipt?.id === 'string' && typeof reason === 'string' && reason.trim() && !decisions.has(receipt.id)) {
      decisions.set(receipt.id, {receipt, reason: reason.trim()});
    }
  }

  function routeFor(id: string, fallback: string, createdAt: string) {
    const existing = routes.get(id);
    if (existing) return existing;
    const source = requests.get(id);
    const text = source?.text.trim();
    const route: RouteEntry = {
      id, label: compact(text ?? fallback) || '图片或附件', text,
      from: source && 'groupKickoff' in source && source.groupKickoff ? 'Lake' : source?.external?.kind === 'web' ? '网页访客' : source?.external ? source.external.connectionName ?? '外部会话' : source ? '你' : undefined,
      subject: source?.taskReference?.title, createdAt: source?.createdAt ?? createdAt,
      recipients: new Map<string, Recipient>(),
    };
    routes.set(id, route);
    return route;
  }

  for (const message of messages) {
    const dispatch: DispatchReceipt | undefined = message.dispatch;
    if (!dispatch?.sourceMessageId || !dispatch.roleId || message.role !== 'assistant') continue;
    if (dispatch.targetGroupSessionId && dispatch.targetGroupSessionId !== session.id) continue;
    const route = routeFor(dispatch.sourceMessageId, dispatch.instruction || '历史派单', message.createdAt);
    const source = requests.get(dispatch.sourceMessageId);
    const decision = decisions.get(dispatch.id);
    const reason = dispatch.routing?.reason ?? (decision && source && matchesPilotForwarding(message, source, decision.receipt) ? decision.reason : undefined);
    route.recipients.set(dispatch.roleId, {roleId: dispatch.roleId, roleName: dispatch.roleName, dispatch, reason});
  }

  for (const round of chatGroupRounds ?? []) {
    if (round.kind !== 'group' || round.sessionId !== session.id || round.projectId !== session.projectId ||
        !round.sourceMessageId || !round.members.length) continue;
    const route = routeFor(round.sourceMessageId, round.title, round.createdAt);
    for (const {roleId, roleName, avatarId, state, execution} of round.members) {
      route.recipients.set(roleId, {...route.recipients.get(roleId), roleId, roleName, avatarId, member: {state, execution}});
    }
  }

  for (const id of groupRoutingMessageIds ?? []) {
    const message = requests.get(id);
    if (message) routeFor(id, '', message.createdAt).pending = true;
  }

  return [...routes.values()].map(({recipients, ...route}) => ({
    ...route, recipients: [...recipients.values()],
  })).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function groupRouterData(routes: GroupRoute[], members: readonly ChatGroupMember[] = [], options: GroupRoutingOptions = {}):
    Pick<AgentRouterProps, 'router'> & {agents: GroupRoutingAgent[]; requests: GroupRoutingRequest[]} {
  const agents = new Map<string, GroupRoutingAgent>(members.map(({roleId, roleName, avatarId}) => [
    roleId, {id: roleId, name: roleName, avatarId},
  ]));
  const lastMember = new Map<string, NonNullable<Recipient['member']>>();
  for (const route of routes) {
    for (const {roleId, roleName, avatarId, member} of route.recipients) {
      if (!agents.has(roleId)) agents.set(roleId, {id: roleId, name: roleName, avatarId});
      if (member && !lastMember.has(roleId)) lastMember.set(roleId, member);
    }
  }
  const channels = new Map(options.channels?.map(channel => [channel.roleId, channel.execution]));
  const workers = new Map(options.workers?.map(worker => [worker.id, worker]));
  const byRole = new Map<string, SuperWorker[]>();
  for (const worker of workers.values()) {
    const role = byRole.get(worker.roleId) ?? [];
    role.push(worker);
    byRole.set(worker.roleId, role);
  }
  for (const agent of agents.values()) {
    const tasks = byRole.get(agent.id) ?? [];
    const current = specialistTaskActivity(tasks);
    const worker = current.worker;
    const member = lastMember.get(agent.id);
    const state = worker?.assignmentState === 'queued' ? workerPresentation.queued
      : worker ? workerPresentation[worker.task.state] : member && memberPresentation[member.state];
    agent.status = current.waitingCount && !current.runningCount ? 'waiting' : state?.status;
    agent.activity = (worker?.assignmentState === 'active' ? worker.activity?.label.trim() : undefined)
      || worker?.task.title || state?.label || '等待任务';
    agent.backend = worker?.execution?.backend ?? member?.execution ?? channels.get(agent.id);
    agent.model = agent.backend && (agent.backend.model?.modelId || agentBackendName(agent.backend));
    if (options.workers) agent.queue = current.queuedCount;
    if (tasks.length) {
      const completed = tasks.filter(task => task.task.state === 'completed' && task.task.reportedOutcome !== 'partial').length;
      agent.load = completed / tasks.length;
      agent.loadLabel = `完成 ${completed}/${tasks.length}`;
    }
  }

  const requests: GroupRoutingRequest[] = routes.flatMap(route => {
    const id = JSON.stringify([route.id]);
    const text = route.text || route.label;
    const base = {
      sourceMessageId: route.id, channel: 'chat' as const, from: route.from,
      time: Number.isFinite(Date.parse(route.createdAt)) ? routeTime.format(new Date(route.createdAt)) : undefined,
    };
    const routed = route.recipients.map((recipient, index): GroupRoutingRequest => {
      const dispatch = recipient.dispatch;
      const candidate = dispatch ? workers.get(dispatch.workerId) : undefined;
      const worker = candidate && candidate.roleId === recipient.roleId && candidate.sessionId === dispatch?.sessionId &&
        candidate.task.taskId === dispatch.taskId ? candidate : undefined;
      const state = worker ? workerPresentation[worker.task.state] : recipient.member && memberPresentation[recipient.member.state];
      const title = clip(compact(dispatch?.taskTitle || worker?.task.title || route.subject || route.label), 42);
      const scores = Object.fromEntries((dispatch?.routing?.scores ?? []).flatMap(({roleId, score}) =>
        agents.has(roleId) && Number.isFinite(score) && score >= 0 && score <= 1 ? [[roleId, score] as const] : []));
      const recipients = route.recipients.filter(person => person.dispatch?.id === dispatch?.id).map(person => person.roleId);
      return {
        ...base, id: index === 0 ? id : JSON.stringify([route.id, recipient.roleId]),
        title, preview: text === title ? undefined : text, status: state?.status === 'done' ? 'done' : 'routed', to: recipient.roleId,
        recipientState: state,
        assignedRoleIds: recipients,
        reason: recipient.reason,
        ...(dispatch?.instruction?.trim() && {instruction: dispatch.instruction.trim()}),
        ...(Object.keys(scores).length && {scores, confidence: scores[recipient.roleId]}),
        tags: state ? [state.label] : undefined,
      };
    });
    if (!routed.length || route.pending) {
      const title = clip(route.label, 42);
      return [{...base, id: routed.length ? JSON.stringify([route.id, 'routing', 0]) : id,
        title, preview: text === title ? undefined : text, status: 'routing'}, ...routed];
    }
    return routed;
  });
  const pending = requests.find(request => request.status === 'routing');
  return {
    router: {id: 'lake-group-router', name: 'Lake', status: pending ? 'active' : 'idle', model: options.groupModel || undefined,
      activity: pending ? '正在匹配「' + clip(pending.title, 28) + '」' : requests[0] ? '最近派单：' + clip(requests[0].title, 28) : '等待新的派单请求'},
    agents: [...agents.values()],
    requests,
  };
}

export function groupRoutingTrace(requests: readonly GroupRoutingRequest[], selected?: GroupRoutingSelection) {
  const selection = selected && (requests.find(request => request.id === selected.id)
    ?? requests.find(request => request.sourceMessageId === selected.sourceMessageId));
  const request = selection ?? requests.find(candidate => candidate.status === 'routing') ?? requests[0];
  if (!request) return undefined;
  const assignments = new Map<string, GroupRoutingRequest>();
  for (const candidate of requests) {
    if (candidate.sourceMessageId === request.sourceMessageId && candidate.to) assignments.set(candidate.to, candidate);
  }
  return {request, assignments};
}
