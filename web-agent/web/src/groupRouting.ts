import type {ChatGroupMember, Message, SessionSnapshot} from '../../shared/contracts';
import type {AgentRouterProps, RouterAgent, RouterRequest} from './components/ui/agent-router-clean';

type Recipient = Pick<ChatGroupMember, 'roleId' | 'roleName' | 'avatarId'>;
type DispatchReceipt = NonNullable<Message['dispatch']> & {targetGroupSessionId?: string};
const routeTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

export type GroupRoutingSnapshot = Pick<SessionSnapshot, 'session' | 'messages' | 'chatGroupRounds'> & {
  groupRoutingMessageIds?: readonly string[];
};

export type GroupRoute = {
  id: string;
  label: string;
  createdAt: string;
  recipients: Recipient[];
};

export function groupRoutes(snapshot: GroupRoutingSnapshot): GroupRoute[] {
  const {session, chatGroupRounds, groupRoutingMessageIds} = snapshot;
  if (session.workspaceRole !== 'group') return [];

  const messages = snapshot.messages.filter(message => message.sessionId === session.id);
  const requests = new Map(messages.filter(message => message.role === 'user').map(message => [message.id, message]));
  const routes = new Map<string, {label: string; createdAt: string; recipients: Map<string, Recipient>}>();

  function routeFor(id: string, fallback: string, createdAt: string) {
    const existing = routes.get(id);
    if (existing) return existing;
    const source = requests.get(id);
    const label = (source?.text ?? fallback).replace(/\s+/g, ' ').trim() || '图片或附件';
    const route = {label, createdAt: source?.createdAt ?? createdAt, recipients: new Map<string, Recipient>()};
    routes.set(id, route);
    return route;
  }

  for (const message of messages) {
    const receipt: DispatchReceipt | undefined = message.dispatch;
    if (!receipt?.sourceMessageId || !receipt.roleId) continue;
    if (receipt.targetGroupSessionId && receipt.targetGroupSessionId !== session.id) continue;
    // Older groups can retain the dispatch receipt after the original message is gone.
    const {recipients} = routeFor(receipt.sourceMessageId, receipt.instruction || '历史派单', message.createdAt);
    recipients.set(receipt.roleId, {roleId: receipt.roleId, roleName: receipt.roleName});
  }

  for (const round of chatGroupRounds ?? []) {
    if (round.kind !== 'group' || round.sessionId !== session.id || round.projectId !== session.projectId ||
        !round.sourceMessageId || !round.members.length) continue;
    const {recipients} = routeFor(round.sourceMessageId, round.title, round.createdAt);
    for (const {roleId, roleName, avatarId} of round.members) {
      recipients.set(roleId, {roleId, roleName, avatarId});
    }
  }

  for (const id of groupRoutingMessageIds ?? []) {
    const message = requests.get(id);
    if (message) routeFor(id, '', message.createdAt);
  }

  return [...routes.entries()].map(([id, {label, createdAt, recipients}]) => ({
    id, label, createdAt, recipients: [...recipients.values()],
  })).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function groupRouterData(routes: GroupRoute[], members: readonly ChatGroupMember[] = []):
    Pick<AgentRouterProps, 'router' | 'agents' | 'requests'> {
  const agents = new Map<string, RouterAgent>(members.map(member => [
    member.roleId, {id: member.roleId, name: member.roleName},
  ]));
  const requests: RouterRequest[] = [];
  for (const route of routes) {
    const request = {
      id: JSON.stringify([route.id]), title: route.label, channel: 'chat' as const,
      time: Number.isFinite(Date.parse(route.createdAt)) ? routeTime.format(new Date(route.createdAt)) : undefined,
    };
    if (!route.recipients.length) {
      requests.push({...request, status: 'routing'});
      continue;
    }
    route.recipients.forEach((recipient, index) => {
      if (!agents.has(recipient.roleId)) {
        agents.set(recipient.roleId, {id: recipient.roleId, name: recipient.roleName});
      }
      // Agent Router accepts one destination per card. The first receipt
      // keeps the pending card's identity and parallel receipts get their own.
      requests.push({
        ...request,
        id: index === 0 ? request.id : JSON.stringify([route.id, recipient.roleId]),
        status: 'routed',
        to: recipient.roleId,
      });
    });
  }
  return {router: {id: 'lake-group-router', name: 'Lake'}, agents: [...agents.values()], requests};
}
