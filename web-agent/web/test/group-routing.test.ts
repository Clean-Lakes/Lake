import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement, createRef} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Message, SpecialistConversation, SuperWorker} from '../../shared/contracts';
import {ConversationDirectory} from '../src/ConversationDirectory';
import {groupRouterData, groupRoutes, groupRoutingTrace, type GroupRoutingSnapshot} from '../src/groupRouting';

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
  const data = groupRouterData(routes, [{roleId: 'ops', roleName: '运维专员'}], {groupModel: 'gpt-5', workers: []});
  assert.equal(data.requests[0]?.from, '你');
  assert.equal(data.requests[0]?.preview, undefined);
  assert.equal(data.requests[0]?.time, new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(round.createdAt)));
  assert.equal(data.agents[0]?.status, 'done');
  assert.equal(data.agents[0]?.activity, '已回复');
  assert.equal(data.agents[0]?.model, 'Claude Code');
  assert.equal(data.agents[0]?.queue, 0);
  assert.equal(data.router.status, 'idle');
  assert.equal(data.router.model, 'gpt-5');
  assert.equal(data.router.activity, '最近派单：请核对南京 k3 集群的 Pod 数量');
});

test('the detail binds the actual routing reason, instruction, score and execution to the right receipt', () => {
  const source = user('ask', '检查今天的告警。\n补一句监控范围。', '2026-11-01T01:00:00Z');
  const ops = receipt('work', 'ask', 'ops');
  const monitor = receipt('parallel', 'ask', 'monitor');
  const messages = [source, ops, {...monitor, dispatch: {...monitor.dispatch, routing: {
    reason: '监控专员负责查看告警规则', scores: [{roleId: 'monitor', score: 0.92}, {roleId: 'ops', score: 0.45}],
  }}}];
  const calls = [{
    id: 'call', type: 'operation', title: 'route_work', at: source.createdAt, status: 'completed',
    data: {arguments: {event_id: 'event', part_key: '1', action: 'create', role_id: 'ops', reason: '运维专员核对主机状态'}},
    content: JSON.stringify({id: ops.dispatch.id, eventId: 'event', partKey: '1', action: 'create', taskId: ops.dispatch.taskId,
      workerId: ops.dispatch.workerId, sessionId: ops.dispatch.sessionId, roleId: 'ops', dispatch: {state: 'queued'}}),
  }];
  const ai = {cards: calls} as GroupRoutingSnapshot['ai'];
  const worker = {id: 'work', sessionId: 'worker', roleId: 'ops', roleName: '运维', assignmentState: 'parked',
    task: {taskId: 'task', title: '检查主机状态', state: 'completed'},
    execution: {backend: {kind: 'acp', agent: 'claude-code', model: {modelId: 'claude-sonnet-4-6'}}},
  } as SuperWorker;
  const data = groupRouterData(groupRoutes({session, messages, ai}), [], {workers: [worker]});
  assert.equal(data.requests[0]?.title, '检查主机状态');
  assert.equal(data.requests[0]?.preview, source.text);
  assert.equal(data.requests[0]?.reason, '运维专员核对主机状态');
  assert.equal(data.requests[0]?.instruction, '历史派单原文');
  assert.equal(data.requests[0]?.confidence, undefined);
  assert.equal(data.requests[0]?.status, 'done');
  assert.deepEqual(data.requests[0]?.assignedRoleIds, ['ops']);
  assert.equal(data.requests[1]?.reason, '监控专员负责查看告警规则');
  assert.equal(data.requests[1]?.confidence, 0.92);
  assert.deepEqual(data.requests[1]?.scores, {ops: 0.45, monitor: 0.92});
  assert.equal(data.agents[0]?.model, 'claude-sonnet-4-6');
  assert.equal(data.agents[0]?.queue, 0);
  assert.equal(data.agents[0]?.loadLabel, '完成 1/1');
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

test('the selected dispatch follows its source and exact recipient across routing updates', () => {
  const latest = {id: 'latest', label: '再试试', createdAt: '', recipients: [{roleId: 'db', roleName: '数据库'}]};
  const running = {id: 'live', label: '再试试', createdAt: '', recipients: [], pending: true};
  const older = {
    id: 'older', label: '再试试', createdAt: '',
    recipients: [
      {roleId: 'ops', roleName: '运维', reason: '核对采样', member: {state: 'replied' as const}},
      {roleId: 'linux', roleName: 'Linux', reason: '核对回收计数', member: {state: 'interrupted' as const}},
    ],
  };
  const {requests} = groupRouterData([latest, running, older]);
  assert.equal(groupRoutingTrace(requests)?.request.sourceMessageId, running.id);
  assert.equal(groupRoutingTrace(requests.filter(request => request.sourceMessageId !== running.id))?.request.sourceMessageId, latest.id);

  const linux = requests.find(request => request.to === 'linux');
  assert.ok(linux);
  const trace = groupRoutingTrace(requests, linux);
  assert.ok(trace);
  assert.equal(trace.request.reason, '核对回收计数');
  assert.deepEqual([...trace.assignments].map(([id, request]) => [id, request.recipientState?.status]), [
    ['ops', 'done'], ['linux', 'paused'],
  ]);

  const pending = groupRouterData([latest, {...older, pending: true}]).requests.find(request => request.status === 'routing');
  assert.ok(pending);
  assert.equal(groupRoutingTrace(requests, pending)?.request.sourceMessageId, older.id);
});
