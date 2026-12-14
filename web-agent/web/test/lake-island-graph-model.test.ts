import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {LakeIslandDrawer, type LakeIslandDrawerProps} from '../src/LakeIslandDrawer';
import type {SpecialistConversation, SuperWorker, SuperWorkspace} from '../../shared/contracts';
import {buildLakeIslandGraph} from '../src/lakeIslandGraphModel';
import {pilotWorkerAssignmentId, superPilotActivity} from '../src/superPilotActivity';

const session = {id:'pilot', projectId:'project'};
const started = '2026-12-14T04:00:00.000Z';
const later = '2026-12-14T04:00:04.300Z';
const worker: SuperWorker = {
  id:'worker-1', createdAt:started, roleId:'ops', roleName:'运维专员', sessionId:'channel',
  assignmentState:'active', pilotSourceMessageId:'question',
  activity:{phase:'thinking', label:'分析中', updatedAt:started},
  task:{taskId:'joint', executionGoalId:'ops-goal', sessionId:'channel', projectId:'project',
    title:'排查延迟', state:'running', acceptanceState:'not_evaluated', revision:1, originRootTurnId:'turn', deadlineAt:''},
};
const peer: SuperWorker = {...worker, id:'worker-2', roleId:'db', roleName:'数据库专员', createdAt:later,
  sessionId:'db-channel', task:{...worker.task, executionGoalId:'db-goal', sessionId:'db-channel'}};
const report: SuperWorker = {...worker, activity:undefined, assignmentState:'parked',
  task:{...worker.task, state:'completed', updatedAt:later, revision:3},
  pilotReport:{messageId:'report', executionSettled:true}};
const workspace: SuperWorkspace = {active:true, project:{routerSessionId:session.id, projectId:session.projectId, version:1}, workers:[]};
const delivered = {loadedMessageIds:new Set(['report']), presentedReportIds:new Set(['report'])};
const graph = (workers: SuperWorker[], reports=delivered, connected=true) => {
  const live = superPilotActivity({...workspace, workers}, session, connected, reports, 'question');
  return buildLakeIslandGraph(live?.participants ?? []);
};

test('only the expanded current session mounts the graph, with decisions and lists taking priority', () => {
  const participants = graph([worker, peer]).members;
  const render = (overrides: Partial<LakeIslandDrawerProps> = {}) => renderToStaticMarkup(createElement(LakeIslandDrawer, {
    title:'运维群', sessionKey:session.id, pilot:true, statusLabel:'执行中', stage:'working',
    workspace, workspaceConnected:true, expanded:true, participants, onClose() {}, ...overrides,
  }));
  const visible = render();
  assert.match(visible, /aria-label="专员协作图"/);
  assert.doesNotMatch(visible, /<header class="ui-aggc__bar"/);
  assert.match(visible, /已返回 0 \/ 2/);
  assert.match(visible, /查看过程/);
  for (const state of [{expanded:false}, {waiting:true}, {guest:true}, {sessionKey:'other'}, {workspace:null}]) {
    assert.doesNotMatch(render(state), /aria-label="专员协作图"/);
  }
  for (const size of [1, 6]) {
    const team = Array.from({length:size}, (_, i) => ({...participants[0]!, key:String(i), roleId:String(i)}));
    const list = render({participants:team});
    assert.doesNotMatch(list, /aria-label="专员协作图"/);
    assert.equal(list.match(/class="lake-island-participant-row"/g)?.length, size);
  }
});

test('a task keeps one stable call through revisions, tool events and eventual report delivery', () => {
  const first = graph([peer, worker]);
  assert.equal(first.nodes[0]?.id, 'lake');
  assert.equal(first.calls.length, 2);
  assert.equal(first.calls[0]?.at, Date.parse(started));
  assert.equal(first.calls[0]?.id, pilotWorkerAssignmentId(worker));
  assert.notEqual(first.calls[0]?.id, pilotWorkerAssignmentId({...worker, sessionId:'another-session'}));
  assert.notEqual(first.calls[0]?.id, pilotWorkerAssignmentId({...worker, task:{...worker.task, executionGoalId:'new-goal'}}));
  assert.notEqual(first.calls[0]?.id, first.calls[1]?.id);
  for (const [index, person] of first.members.entries()) {
    const node = first.nodes[index+1]!;
    assert.equal(node.name, person.name);
    assert.deepEqual(first.edges[index], ['lake', node.id]);
    assert.ok(first.calls.some(call => call.to === node.id && call.from === 'lake'));
  }
  const progress = graph([{...worker, task:{...worker.task, revision:2},
    activity:{phase:'tool', label:'检查负载', updatedAt:later}}, peer]);
  assert.deepEqual(first.calls, progress.calls);
  const pending = graph([{...report, pilotReport:{messageId:'report', executionSettled:false}}, peer],
    {loadedMessageIds:new Set(), presentedReportIds:new Set()});
  assert.equal(pending.calls[0]?.status, 'pending');
  const arrived = graph([report, peer], {loadedMessageIds:new Set(['report']), presentedReportIds:new Set()});
  assert.equal(arrived.calls[0]?.status, 'ok');
  const finished = graph([peer, report]);
  assert.deepEqual(finished.calls, arrived.calls);
  assert.equal(finished.calls[0]?.id, first.calls[0]?.id);
  assert.equal(finished.calls[0]?.ms, 4300);
  assert.equal(finished.nodes.find(n => n.name === worker.roleName)?.status, 'done');
  assert.equal(graph([report]).calls.length, 0);
});

test('only live assignees get graph activity, with no outbound calls while disconnected or without a timestamp', () => {
  const live = superPilotActivity({...workspace, workers:[worker, {...peer, localDuty:true}, {...peer, parentWorkerId:worker.id}]}, session)!;
  const roster = [...live.participants, {key:'member', roleId:'member', name:'未派工', detail:'职责', moving:false}];
  assert.deepEqual(buildLakeIslandGraph(roster).members, live.participants);
  const offline = graph([worker], delivered, false);
  assert.equal(offline.nodes[1]?.status, 'idle');
  assert.equal(offline.calls.length, 0);
  for (const createdAt of [undefined, 'invalid']) {
    const legacy = graph([{...worker, createdAt}]);
    assert.equal(legacy.edges.length, 1);
    assert.equal(legacy.calls.length, 0);
  }
  for (const [phase, status] of [['queued','idle'], ['waiting_external','idle'], ['waiting_input','waiting'],
    ['waiting_approval','waiting'], ['thinking','working'], ['tool','working']] as const) {
    const model = graph([{...worker, activity:{phase, label:'当前活动', updatedAt:later}}]);
    assert.equal(model.nodes[1]?.status, status);
    assert.equal(model.calls[0]?.status, 'pending');
  }
});

test('a short label never replaces the specialist identity used for drill-down', () => {
  for (const [roleName, short] of [['服务器运维排查专员','服务器运维'], ['MySQL 数据库专员','MySQL 数据'], ['数据库专员','数据库']]) {
    const model = graph([{...worker, roleName}]);
    assert.equal(model.nodes[1]?.short, short);
    assert.equal(model.nodes[1]?.name, roleName);
    assert.equal(model.members[0]?.assignment?.workerId, worker.id);
  }
});

test('summarizing retains exactly the reports belonging to this request and joint task', () => {
  const round: SpecialistConversation = {id:'summary', kind:'task-summary', sessionId:session.id,
    projectId:session.projectId, sourceMessageId:'question', title:'汇总', state:'summarizing', members:[],
    summary:{id:'reply', taskId:'joint'}, createdAt:later, deadlineAt:''};
  const other = {...report, id:'old', roleId:'old', task:{...report.task, taskId:'another-task'}};
  const stale = {...report, id:'stale', roleId:'stale', pilotSourceMessageId:'previous'};
  const current = superPilotActivity({...workspace, workers:[other, stale, report], conversations:[round]}, session, true, delivered)!;
  const model = buildLakeIslandGraph(current.participants, 'summarizing');
  assert.equal(model.nodes[0]?.status,'working');
  assert.deepEqual(model.members.map(person => person.roleId), ['ops']);
  assert.equal(model.calls[0]?.status, 'ok');
});

test('an open conversation reflects actual replies or failures without replaying a settled round', () => {
  const round: SpecialistConversation = {id:'round', sessionId:session.id, projectId:session.projectId,
    sourceMessageId:'question', title:'协作', state:'running', createdAt:started, deadlineAt:'',
    members:[worker,peer].map(row => ({id:row.id, roleId:row.roleId, roleName:row.roleName,
      sessionId:row.sessionId, channelSessionId:row.sessionId, state:'running'}))};
  const view = {...workspace, conversations:[round]};
  const snapshot = () => buildLakeIslandGraph(superPilotActivity(view, session)?.participants ?? []);
  const before = snapshot();
  assert.equal(before.members[0]?.assignment?.workerId, undefined);
  round.members[0]!.state = 'replied';
  round.members[1]!.state = 'timed_out';
  round.state = 'summarizing';
  const after = snapshot();
  assert.deepEqual(after.calls.map(call => call.id), before.calls.map(call => call.id));
  assert.deepEqual(after.calls.map(call => call.status).sort(), ['error','ok']);
  round.state = 'completed';
  assert.equal(snapshot().members.length, 0);
});
