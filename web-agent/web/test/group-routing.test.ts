import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {AgentRun, Message, SessionSnapshot, SpecialistConversation, SuperWorkspace} from '../../shared/contracts';
import {AITranscript} from '../src/AIPanel';
import {AgentCrew} from '../src/components/ui/agent-crew-clean';
import {groupRouteBranch, groupRouteExecution, groupRoutePopoverPosition, groupRoutes} from '../src/groupRouting';
import {groupRouteMark} from '../src/GroupRoutingMark';

const session = {id: 'group', projectId: 'project', workspaceRole: 'group'} as SessionSnapshot['session'];
const start = '2026-11-01T01:00:00Z';

test('routing floats by its icon at either width and flips inside the chat viewport when space runs out', () => {
  const bounds = {left: 18, right: 550, top: 76, bottom: 600};
  const graph = {width: 326, height: 180};
  assert.deepEqual(groupRoutePopoverPosition({left: 534, top: 448, bottom: 472},
    {left: 346, right: 1260, top: 76, bottom: 750}, graph),
    {left: 534, top: 480, maxHeight: 270});
  assert.deepEqual(groupRoutePopoverPosition({left: 320, top: 100, bottom: 124}, bounds, graph),
    {left: 224, top: 132, maxHeight: 340});
  assert.deepEqual(groupRoutePopoverPosition({left: 320, top: 508, bottom: 532}, bounds, graph),
    {left: 224, top: 320, maxHeight: 340});
  assert.equal(groupRoutePopoverPosition({left: 320, top: 36, bottom: 60}, bounds, graph), undefined);
});
const user = (id: string): Message => ({id, text: '再试试', role: 'user', createdAt: start, sessionId: session.id});
const receipt = (id: string, sourceMessageId: string, roleId: string, workerId = id, targetGroupSessionId?: string) => ({
  id, sessionId: session.id, role: 'assistant' as const, text: '', createdAt: '2026-11-01T01:01:00Z',
  dispatch: {
    id, sourceMessageId, roleId, roleName: roleId.toUpperCase(),
    workerId, sessionId: 'worker-' + workerId, taskId: 'task-' + workerId, channelSessionId: 'channel',
    instruction: '执行指令', action: 'create' as const, targetGroupSessionId,
  },
});
const report = (id: string, dispatch: ReturnType<typeof receipt>['dispatch'], sourceId?: string): Message => ({
  id, sessionId: session.id, role: 'assistant', text: '核查结果', createdAt: '2026-11-01T01:02:00Z',
  replyToMessageId: sourceId,
  author: {kind: 'specialist', name: dispatch.roleName, roleId: dispatch.roleId, workerId: dispatch.workerId,
    sessionId: dispatch.sessionId, taskId: dispatch.taskId, rootTurnId: 'root-' + id},
});

test('replies with identical request text open their own dispatch and all of its real recipients', () => {
  const old = receipt('old-ops', 'original', 'ops');
  const peer = receipt('old-linux', 'original', 'linux');
  const newer = receipt('new-db', 'new', 'db');
  const messages = [user('original'), user('new'), old, peer, newer,
    receipt('foreign', 'original', 'other', 'foreign', 'different-group'),
    {...receipt('other', 'original', 'other'), sessionId: 'different-group'},
    report('old-report', old.dispatch, 'original'), report('new-report', newer.dispatch, 'new')];
  const {routes, replySources} = groupRoutes({session, messages});
  assert.deepEqual([...replySources], [['old-report', 'original'], ['new-report', 'new']]);
  assert.deepEqual([...routes.get('original')!.branches.values()].map(branch => branch.roleId), ['ops', 'linux']);
  assert.deepEqual([...routes.get('new')!.branches.values()].map(branch => branch.roleId), ['db']);
  assert.equal(groupRoutes({session: {...session, workspaceRole: 'router'}, messages}).routes.size, 0);
});

test('legacy replies require unique ownership and explicit replies retain their source across followups', () => {
  const original = receipt('first', 'old', 'ops');
  const followup = receipt('followup', 'new', 'ops', original.dispatch.workerId);
  const oldReport = report('old-report', original.dispatch, 'old');
  const legacy = report('legacy', original.dispatch);
  const wrongTask = {...oldReport, id: 'wrong-task', author: {...oldReport.author!, taskId: 'wrong-task'}};
  const wrongSource = {...oldReport, id: 'wrong-source', replyToMessageId: 'foreign'};
  const old = groupRoutes({session, messages: [original, legacy, wrongTask, wrongSource]});
  assert.equal(old.replySources.get('legacy'), 'old');
  assert.equal(old.replySources.has('wrong-task'), false);
  assert.equal(old.replySources.has('wrong-source'), false);
  const both = groupRoutes({session, messages: [original, followup, oldReport, legacy]});
  assert.equal(both.replySources.has('legacy'), false);
  assert.equal(both.replySources.get('old-report'), 'old');
  assert.equal(groupRouteBranch(both.routes.get('old'), oldReport.author!)?.rootTurnId, 'root-old-report');
  assert.equal(groupRouteBranch(both.routes.get('new'), oldReport.author!)?.label, '已派单');
});

test('direct group rounds preserve member identity and exclude summaries or a foreign project', () => {
  const round: SpecialistConversation = {
    id: 'round', kind: 'group', sessionId: session.id, projectId: session.projectId,
    sourceMessageId: 'request', title: '请求', createdAt: start, deadlineAt: '', state: 'completed',
    members: [
      {id: 'member', roleId: 'ops', roleName: '运维', sessionId: 'child', channelSessionId: 'channel', state: 'replied',
        execution: {kind: 'acp', agent: 'claude-code'}},
      {id: 'timeout', roleId: 'db', roleName: '数据库', sessionId: 'child-2', channelSessionId: 'channel-2', state: 'timed_out'},
    ],
  };
  const author = {kind: 'specialist' as const, name: '运维', roleId: 'ops', workerId: 'member', sessionId: 'child'};
  const reply: Message = {id: 'reply', sessionId: session.id, createdAt: start, role: 'assistant', text: '收到',
    author, conversation: {id: round.id, sourceMessageId: 'request', kind: 'reply'}};
  const {routes, replySources} = groupRoutes({session, messages: [reply,
    {...reply, id: 'wrong-round', conversation: {...reply.conversation!, id: 'something-else'}}],
    chatGroupRounds: [round, {...round, id: 'summary', kind: 'task-summary', sourceMessageId: 'summary'},
      {...round, id: 'foreign', projectId: 'other', sourceMessageId: 'foreign'}]});
  assert.deepEqual([...routes.keys()], ['request']);
  assert.deepEqual([...replySources], [['reply', 'request']]);
  assert.deepEqual([...routes.get('request')!.branches.values()].map(branch => [branch.name, branch.label]),
    [['运维', '已回复'], ['数据库', '回应超时']]);
});

test('live worker status is bound to its current request when a task has multiple dispatches', () => {
  const first = receipt('first', 'old', 'ops');
  const followup = receipt('next', 'new', 'ops', first.dispatch.workerId);
  const saved = report('saved', first.dispatch, 'old');
  const actor = saved.author!;
  const workspace = {project: {routerSessionId: 'group', projectId: 'project'}, workers: [{
    id: actor.workerId, roleId: actor.roleId, roleName: actor.name, sessionId: actor.sessionId, pilotSourceMessageId: 'old',
    pilotSessionId: 'group', assignmentState: 'active', activity: {sourceSessionId: 'group', sourceMessageId: 'new'},
    task: {taskId: actor.taskId, sessionId: actor.sessionId, projectId: 'project', state: 'running'},
  }]} as SuperWorkspace;
  const {routes} = groupRoutes({session, messages: [first, followup, saved]}, workspace);
  assert.equal(groupRouteBranch(routes.get('old'), actor)?.label, '已回复');
  assert.equal(groupRouteBranch(routes.get('new'), actor)?.status, 'active');
});

test('only child agent runs from the exact task, worker and replying invocation enter the graph', () => {
  const dispatched = receipt('sent', 'source', 'ops');
  const reply = report('result', dispatched.dispatch, 'source');
  const {routes} = groupRoutes({session, messages: [dispatched, reply]});
  const branch = groupRouteBranch(routes.get('source'), reply.author!)!;
  const run = {id: 'child', source: 'native_subagent', name: '采样', status: 'completed',
    taskId: 'execution-goal', sessionId: branch.sessionId, workerId: branch.workerId, rootTurnId: branch.rootTurnId} as AgentRun;
  const snapshot = {
    session: {...session, id: branch.sessionId}, superagent: {roleId: branch.roleId, task: {taskId: branch.taskId, executionGoalId: run.taskId, state: 'paused'}},
    ai: {rootTurnId: branch.rootTurnId, agentRuns: [run, {...run, id: 'stale-root', rootTurnId: 'other-root'}, {...run, id: 'different-worker', workerId: 'other'},
      {...run, id: 'different-task', taskId: 'other'}, {...run, id: 'unowned', source: undefined}]},
  } as SessionSnapshot;
  assert.deepEqual(groupRouteExecution(branch, snapshot, 'project'), {runs: [run], state: {status: 'paused', label: '已暂停'}});
  assert.equal(groupRouteExecution(branch, snapshot, 'other-project'), undefined);
  assert.deepEqual(groupRouteExecution(branch, {...snapshot, ai: {...snapshot.ai!, rootTurnId: 'new-root'}}, 'project'),
    {runs: [run], state: undefined});
});

test('only dispatched replies in the group transcript get a disclosure next to their author', () => {
  const sent = receipt('sent', 'request', 'ops');
  const reply = report('reply', sent.dispatch, 'request');
  const messages = [user('request'), sent, reply];
  const control = {...groupRoutes({session, messages}), panelId: 'dispatch-graph', selectedSource: 'request', onToggle: () => {}, onClose: () => {}};
  const snapshot = {session, messages, actions: [], resources: []} as unknown as SessionSnapshot;
  const html = renderToStaticMarkup(createElement(AITranscript, {snapshot, groupRouting: control, assistantIdentity: {name: 'Lake', pilot: true}}));
  assert.match(html, /<strong>OPS<\/strong>.*?<button[^>]*class="group-routing-mark"[^>]*aria-expanded="true" aria-controls="dispatch-graph"/);
  assert.doesNotMatch(html, /conversation-directory-trigger|群聊任务|群聊路由/);
  assert.equal(groupRouteMark(control, {message: {...reply, id: 'another'}}), null);
  const closed = renderToStaticMarkup(groupRouteMark({...control, selectedSource: undefined}, {message: reply}));
  assert.match(closed, /aria-expanded="false"/);
  assert.doesNotMatch(closed, /aria-controls/);
});

test('the pure Crew graph hides the summary bar and leaves its branch cards read-only', () => {
  const html = renderToStaticMarkup(createElement(AgentCrew, {title: '派单流向', graphOnly: true,
    root: {id: 'lake', name: 'Lake', status: 'idle', statusLabel: '已派单',
      children: [{id: 'ops', name: '运维', status: 'paused', statusLabel: '已暂停'}]}}));
  assert.match(html, /data-graph-only=""[^>]*aria-label="派单流向"/);
  assert.match(html, /运维 · 已暂停/);
  assert.doesNotMatch(html, /<header|aria-haspopup|<button/);
});
