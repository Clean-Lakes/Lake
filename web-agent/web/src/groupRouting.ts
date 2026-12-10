import type {ChatGroupMember, Message, SessionSnapshot, SpecialistConversationMember} from '../../shared/contracts';
import {externalAgentName} from '../../shared/external-agents';
import type {AgentBackendRef} from '../../shared/external-agents';
import type {AgentRouterProps, RouterAgent, RouterRequest, RouterStatus} from './components/ui/agent-router-clean';

type Recipient = Pick<ChatGroupMember, 'roleId' | 'roleName' | 'avatarId'>;
type DispatchReceipt = NonNullable<Message['dispatch']> & {targetGroupSessionId?: string};
type MemberState = {state: SpecialistConversationMember['state']; execution?: AgentBackendRef};
type RouteEntry = {
  label: string;
  createdAt: string;
  recipients: Map<string, Recipient>;
  reason?: string;
  memberStates: Record<string, MemberState>;
};
const routeTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});
const clip = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
};
const memberStatus = (state?: MemberState['state']): RouterStatus | undefined => {
  if (state === 'running') return 'active';
  if (state === 'queued') return 'waiting';
  if (state === 'replied') return 'done';
  if (state === 'failed' || state === 'timed_out') return 'failed';
  if (state === 'cancelled' || state === 'interrupted') return 'paused';
  return undefined;
};
const memberActivity = (state?: MemberState['state']) =>
  state === 'running' ? '正在回复' : state === 'queued' ? '排队等待' : state === 'replied' ? '已回复'
    : state === 'failed' ? '执行失败' : state === 'timed_out' ? '回应超时' : state === 'cancelled' ? '已停止'
      : state === 'interrupted' ? '回应中断' : '等待任务';

export type GroupRoutingSnapshot = Pick<SessionSnapshot, 'session' | 'messages' | 'chatGroupRounds' | 'model'> & {
  groupRoutingMessageIds?: readonly string[];
};

export type GroupRoute = {
  id: string;
  label: string;
  createdAt: string;
  recipients: Recipient[];
  /** The dispatch instruction that produced this route, when one was recorded. */
  reason?: string;
  /** The latest recorded state of each recipient in the conversation round. */
  memberStates?: Record<string, MemberState>;
};

export function groupRoutes(snapshot: GroupRoutingSnapshot): GroupRoute[] {
  const {session, chatGroupRounds, groupRoutingMessageIds} = snapshot;
  if (session.workspaceRole !== 'group') return [];

  const messages = snapshot.messages.filter(message => message.sessionId === session.id);
  const requests = new Map(messages.filter(message => message.role === 'user').map(message => [message.id, message]));
  const routes = new Map<string, RouteEntry>();

  function routeFor(id: string, fallback: string, createdAt: string) {
    const existing = routes.get(id);
    if (existing) return existing;
    const source = requests.get(id);
    const label = (source?.text ?? fallback).replace(/\s+/g, ' ').trim() || '图片或附件';
    const route: RouteEntry = {
      label, createdAt: source?.createdAt ?? createdAt, recipients: new Map<string, Recipient>(), memberStates: {},
    };
    routes.set(id, route);
    return route;
  }

  for (const message of messages) {
    const receipt: DispatchReceipt | undefined = message.dispatch;
    if (!receipt?.sourceMessageId || !receipt.roleId) continue;
    if (receipt.targetGroupSessionId && receipt.targetGroupSessionId !== session.id) continue;
    // Older groups can retain the dispatch receipt after the original message is gone.
    const route = routeFor(receipt.sourceMessageId, receipt.instruction || '历史派单', message.createdAt);
    if (!route.reason && receipt.instruction.trim()) route.reason = receipt.instruction.trim();
    route.recipients.set(receipt.roleId, {roleId: receipt.roleId, roleName: receipt.roleName});
  }

  for (const round of chatGroupRounds ?? []) {
    if (round.kind !== 'group' || round.sessionId !== session.id || round.projectId !== session.projectId ||
        !round.sourceMessageId || !round.members.length) continue;
    const route = routeFor(round.sourceMessageId, round.title, round.createdAt);
    for (const {roleId, roleName, avatarId, state, execution} of round.members) {
      route.recipients.set(roleId, {roleId, roleName, avatarId});
      route.memberStates[roleId] = {state, execution};
    }
  }

  for (const id of groupRoutingMessageIds ?? []) {
    const message = requests.get(id);
    if (message) routeFor(id, '', message.createdAt);
  }

  return [...routes.entries()].map(([id, {label, createdAt, recipients, reason, memberStates}]) => ({
    id, label, createdAt, reason, memberStates, recipients: [...recipients.values()],
  })).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function groupRouterData(
  routes: GroupRoute[],
  members: readonly ChatGroupMember[] = [],
  options: {groupModel?: string} = {},
): Pick<AgentRouterProps, 'router' | 'agents' | 'requests'> {
  const agents = new Map<string, RouterAgent>(members.map(member => [
    member.roleId, {id: member.roleId, name: member.roleName},
  ]));
  const requests: RouterRequest[] = [];
  for (const route of routes) {
    const text = route.label.replace(/\s+/g, ' ').trim() || '图片或附件';
    const base: Omit<RouterRequest, 'status'> = {
      id: JSON.stringify([route.id]),
      title: clip(text, 42),
      preview: text.length > 42 ? text : undefined,
      channel: 'chat',
      from: '你',
      time: Number.isFinite(Date.parse(route.createdAt)) ? routeTime.format(new Date(route.createdAt)) : undefined,
      reason: route.reason,
      tags: route.recipients.length > 1 ? [`${route.recipients.length} 位专员`] : undefined,
    };
    if (!route.recipients.length) {
      requests.push({...base, status: 'routing', tags: ['等待派单']});
      continue;
    }
    route.recipients.forEach((recipient, index) => {
      if (!agents.has(recipient.roleId)) {
        agents.set(recipient.roleId, {id: recipient.roleId, name: recipient.roleName});
      }
      // Agent Router accepts one destination per card. The first receipt
      // keeps the pending card's identity and parallel receipts get their own.
      requests.push({
        ...base,
        id: index === 0 ? base.id : JSON.stringify([route.id, recipient.roleId]),
        status: 'routed',
        to: recipient.roleId,
      });
    });
  }

  // Each agent's card carries its own queue, the way the original lanes do.
  const queued = new Map<string, number>();
  for (const request of requests) {
    if (request.to) queued.set(request.to, (queued.get(request.to) ?? 0) + 1);
  }
  const states: Record<string, MemberState> = {};
  for (const route of [...routes].reverse()) Object.assign(states, route.memberStates);
  for (const agent of agents.values()) {
    const state = states[agent.id];
    const queue = queued.get(agent.id) ?? 0;
    agent.status = memberStatus(state?.state);
    agent.activity = memberActivity(state?.state);
    if (state?.execution) agent.model = state.execution.kind === 'acp' ? externalAgentName(state.execution.agent) : 'Lake';
    agent.queue = queue;
    agent.load = Math.min(1, queue / 8);
  }

  const latest = routes[0];
  const routing = requests.some(request => request.status === 'routing');
  return {
    router: {
      id: 'lake-group-router',
      name: 'Lake',
      status: routing ? 'active' : 'idle',
      activity: routing ? '正在匹配专员…' : latest ? `最近派单：${clip(latest.label, 28)}` : '等待新的派单请求',
      model: options.groupModel || undefined,
    },
    agents: [...agents.values()],
    requests,
  };
}
