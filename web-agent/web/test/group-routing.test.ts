import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement, createRef} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Message, SpecialistConversation} from '../../shared/contracts';
import {ConversationDirectory} from '../src/ConversationDirectory';
import {groupRouterData, groupRoutes, type GroupRoutingSnapshot} from '../src/groupRouting';

const session = {id: 'group', projectId: 'project', workspaceRole: 'group'} as GroupRoutingSnapshot['session'];
const user = (id: string, text: string, createdAt: string, sessionId = session.id): Message =>
  ({id, text, role: 'user', createdAt, sessionId});
const receipt = (id: string, sourceMessageId: string, roleId: string, sessionId = session.id, targetGroupSessionId?: string) => ({
  id, sessionId, role: 'assistant' as const, text: '', createdAt: '2026-11-01T01:01:00Z',
  dispatch: {
    id, sourceMessageId, roleId, roleName: roleId.toUpperCase(),
    workerId: id, sessionId: 'worker', taskId: 'task', channelSessionId: 'channel',
    instruction: '历史派单原文', action: 'create' as const, targetGroupSessionId,
  },
});

test('group routing reads all receipt history and binds parallel dispatches to their original request', () => {
  const messages = [
    user('original', '检查\n内存', '2026-11-01T01:00:00Z'),
    receipt('first', 'original', 'ops'),
    user('unrelated', '普通问答', '2026-11-06T01:00:00Z'),
    receipt('parallel', 'original', 'monitor'),
    receipt('duplicate', 'original', 'ops'),
    receipt('historical', 'missing', 'ops'),
    receipt('outside', 'original', 'outside', 'other'),
    receipt('forwarded', 'original', 'foreign', 'group', 'other'),
    user('pending', '核对告警', '2026-11-07T01:00:00Z'),
  ];
  const routes = groupRoutes({session, messages, groupRoutingMessageIds: ['pending', 'missing-pending']});
  assert.deepEqual(routes.map(route => [route.id, route.label, route.recipients.map(recipient => recipient.roleId)]), [
    ['pending', '核对告警', []],
    ['missing', '历史派单原文', ['ops']],
    ['original', '检查 内存', ['ops', 'monitor']],
  ]);
  assert.equal(routes[2]?.createdAt, messages[0]?.createdAt);
  assert.deepEqual(groupRoutes({session: {...session, workspaceRole: 'router'}, messages}), []);
});

test('recorded group rounds include their enrolled specialists and exclude task-summary recipients', () => {
  const round: SpecialistConversation = {
    id: 'round', kind: 'group', sessionId: session.id, projectId: session.projectId,
    sourceMessageId: 'request', title: '原群消息', createdAt: '2026-11-01T01:00:00Z', deadlineAt: '', state: 'completed',
    members: [{id: 'member', roleId: 'ops', roleName: '运维专员', sessionId: 'child', channelSessionId: 'channel', state: 'replied'}],
  };
  const messages = [user('request', '', round.createdAt), receipt('sent', 'request', 'ops')];
  const routes = groupRoutes({session, messages, chatGroupRounds: [
    round,
    {...round, kind: 'task-summary', sourceMessageId: 'summary'},
    {...round, projectId: 'other', sourceMessageId: 'wrong-project'},
  ]});
  assert.equal(routes.length, 1);
  assert.equal(routes[0]?.label, '图片或附件');
  assert.deepEqual(routes[0]?.recipients.map(recipient => recipient.roleName), ['运维专员']);
});

test('group tasks and routing are adjacent controls even when the group is empty', () => {
  const html = renderToStaticMarkup(createElement(ConversationDirectory, {
    sessionId: 'group', items: [], onJump: () => {}, onLatest: () => {},
    groupRouting: {panelId: 'group-routes', open: true, trigger: createRef<HTMLButtonElement>(), onOpenChange: () => {}},
  }));
  assert.match(html, /aria-label="群聊任务"[^>]*>.*<\/button><button[^>]*aria-label="群聊路由"[^>]*aria-expanded="true" aria-controls="group-routes"/);
});

test('routing cards carry request details, agent queues and real member states', () => {
  const round: SpecialistConversation = {
    id: 'round', kind: 'group', sessionId: session.id, projectId: session.projectId,
    sourceMessageId: 'request', title: '原群消息', createdAt: '2026-11-01T01:00:00Z', deadlineAt: '', state: 'completed',
    members: [{
      id: 'member', roleId: 'ops', roleName: '运维专员', sessionId: 'child', channelSessionId: 'channel', state: 'replied',
      execution: {kind: 'acp', agent: 'claude-code'},
    }],
  };
  const messages = [user('request', '请核对南京 k3 集群的 Pod 数量', round.createdAt)];
  const routes = groupRoutes({session, messages, chatGroupRounds: [round]});
  const data = groupRouterData(routes, [{roleId: 'ops', roleName: '运维专员'}], {groupModel: 'gpt-5'});
  assert.equal(data.requests[0]?.from, '你');
  assert.equal(data.requests[0]?.preview, undefined);
  assert.equal(data.requests[0]?.time, '11/1 09:00');
  assert.equal(data.agents[0]?.status, 'done');
  assert.equal(data.agents[0]?.activity, '已回复');
  assert.equal(data.agents[0]?.model, 'Claude Code');
  assert.equal(data.agents[0]?.queue, 1);
  assert.equal(data.router.status, 'idle');
  assert.equal(data.router.model, 'gpt-5');
  assert.equal(data.router.activity, '最近派单：请核对南京 k3 集群的 Pod 数量');
});

test('the Pro router gets one card per real assignment and keeps its identity through dispatch', () => {
  const route = {id: 'request', label: '检查内存', createdAt: '', recipients: []};
  const pending = groupRouterData([route]);
  const finished = groupRouterData([{...route, recipients: [
    {roleId: 'ops', roleName: '运维'},
    {roleId: 'monitor', roleName: '监控'},
  ]}], [{roleId: 'idle', roleName: '本群专员'}]);
  assert.equal(pending.requests[0]?.status, 'routing');
  assert.equal(finished.requests[0]?.id, pending.requests[0]?.id);
  assert.deepEqual(finished.requests.map(r => [r.to, r.status]), [['ops', 'routed'], ['monitor', 'routed']]);
  assert.equal(new Set(finished.requests.map(r => r.id)).size, 2);
  assert.deepEqual(finished.agents.map(a => a.id), ['idle', 'ops', 'monitor']);
  assert.ok(finished.requests.every(r => r.confidence === undefined && r.scores === undefined && r.reason === undefined));
});
