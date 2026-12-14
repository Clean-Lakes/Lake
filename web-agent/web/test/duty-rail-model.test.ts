import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {PilotWorkspace} from '../src/PilotWorkspace';
import type {ChatGroup, SessionSnapshot, SuperWorker, SuperWorkspace} from '../../shared/contracts';
import type {LocalDuty, LocalDutyCase} from '../../shared/local-duty';
import {currentIslandDuty, dutyRailEntries} from '../src/dutyRailModel';
import type {DutyWorkspace} from '../src/useLocalDuties';

const at = '2026-12-13T10:15:00Z';
const group: ChatGroup = {projectId:'p', sessionId:'group', title:'运维群', revision:3, updatedAt:at,
  members:[{roleId:'ops', roleName:'运维专员'}]};
const item: LocalDutyCase = {id:'case', title:'内存超限', taskId:'task', critical:true, instance:'db-01',
  startsAt:at, receivedAt:at, lastSeenAt:at, notifiedAt:at, deliveries:1, deliveryId:'delivery',
  groupSessionId:'group', groupRevision:3};
const duty: LocalDuty = {id:'d', roleId:'ops', resourceId:'r', instruction:'排查原因', minutes:0, revision:1,
  scope:{kind:'ssh', thresholds:{memory:85}}, enabled:true, enabledAt:at, cases:[item]};
const local: DutyWorkspace = {projectId:'p', connected:true, loading:false, groups:[group], channels:[],
  duties:[duty], resources:[{id:'r', projectId:'p', name:'数据库', kind:'ssh', description:'', status:'available'}],
  refresh(){}, openGroup(){}, openResource(){}};
const running: SuperWorker = {id:'worker', sessionId:'s', roleId:'ops', roleName:'运维专员', pilotSessionId:'group',
  localDuty:true, assignmentState:'active', activity:{phase:'tool', label:'核对内存指标', updatedAt:at},
  task:{taskId:'task', projectId:'p', sessionId:'s', state:'running', revision:1, title:'内存告警',
    originRootTurnId:'turn', deadlineAt:at, acceptanceState:'not_evaluated'}};
const finished: SuperWorker = {...running, assignmentState:'parked', activity:undefined,
  task:{...running.task, state:'completed', reportedOutcome:'partial', revision:2},
  dutyReport:{messageId:'report_1', seen:false}, pilotReport:{messageId:'report_1', executionSettled:true}};
const workspace: SuperWorkspace = {active:true, project:{projectId:'p', routerSessionId:'router', version:1}, workers:[running]};
const seen = new Set<string>();

const boundDuty = {...duty, groupSessionId:group.sessionId, groupRevision:group.revision};
const boundLocal = {...local, duties:[boundDuty]};

test('the island shows only the notified live duty for the selected group and reviewed membership', () => {
  const entries = dutyRailEntries(boundLocal, workspace, seen);
  assert.equal(currentIslandDuty(entries, group)?.worker, running);
  assert.equal(currentIslandDuty(entries), undefined);
  for (const other of [{projectId:'elsewhere'}, {sessionId:'another'}, {revision:4}, {members:[]},
    {members:[{...group.members[0], unavailable:true}]}]) {
    assert.equal(currentIslandDuty(entries, {...group, ...other}), undefined);
  }
  for (const patch of [{enabled:false}, {blocker:'暂不可用'}, {groupSessionId:'new-group'}, {groupRevision:4},
    {cases:[{...item, notifiedAt:undefined}]}, {cases:[{...item, takenAt:at}]}]) {
    const rows = dutyRailEntries({...local, duties:[{...boundDuty, ...patch}]}, workspace, seen);
    assert.equal(currentIslandDuty(rows, group), undefined);
  }
});

test('queued duty retains its real phase, but stale, waiting or completed work never animates the island', () => {
  const select = (worker: SuperWorker) =>
    currentIslandDuty(dutyRailEntries(boundLocal, {...workspace, workers:[worker]}, seen), group);
  const queued = {...running, assignmentState:'queued', task:{...running.task, state:'queued' as const},
    activity:{...running.activity!, phase:'queued' as const, label:'等待开始'}};
  assert.equal(select(queued)?.worker.activity?.phase, 'queued');
  for (const state of ['waiting_user', 'paused', 'waiting_external', 'blocked'] as const) {
    assert.equal(select({...running, task:{...running.task, state}}), undefined);
  }
  for (const phase of ['waiting_input', 'waiting_approval', 'waiting_external'] as const) {
    assert.equal(select({...running, activity:{...running.activity!, phase}}), undefined);
  }
  for (const worker of [finished, {...running, activity:undefined}, {...running, assignmentState:'parked'},
    {...running, sourceSessionId:'elsewhere'}, {...running, activity:{...running.activity!, sourceSessionId:'elsewhere'}}]) {
    assert.equal(select(worker), undefined);
  }
});

test('a second live case in the same group suppresses the single-duty summary, unlike work for another group', () => {
  const other = {...group, sessionId:'other'};
  function select(destination: ChatGroup) {
    const second = {...item, id:'second', taskId:'task2', groupSessionId:destination.sessionId};
    const secondDuty = {...boundDuty, id:'second-duty', groupSessionId:destination.sessionId, cases:[second]};
    const worker = {...running, id:'worker2', pilotSessionId:destination.sessionId, sessionId:'s2',
      task:{...running.task, taskId:'task2', sessionId:'s2'}};
    const rows = dutyRailEntries({...local, groups:[group, other], duties:[boundDuty, secondDuty]},
      {...workspace, workers:[running, worker]}, seen);
    return currentIslandDuty(rows, group);
  }
  assert.equal(select(group), undefined);
  assert.equal(select(other)?.worker, running);
});

test('the rail counts real checklist steps, falling back to confirmed duty milestones for stale snapshots', () => {
  function row(rootTurnId:string) {
    const snapshot = {ai:{rootTurnId:'turn', specialistSteps:{taskId:'task', rootTurnId, source:'checklist',
      steps:[{id:'a', title:'采样', status:'completed'}, {id:'b', title:'分析', status:'in_progress'}]}}} as SessionSnapshot;
    return dutyRailEntries(local, workspace, seen, new Map([['s', snapshot]])).get('ops')![0];
  }
  assert.deepEqual(row('turn').task, {id:'worker', title:'数据库 · 内存超限', state:'running', done:1, total:2, step:'核对内存指标'});
  assert.equal(row('turn').unread, false);
  assert.deepEqual(row('previous').task, {id:'worker', title:'数据库 · 内存超限', state:'running', done:2, total:3, step:'排查阶段 · 核对内存指标'});
});

test('the rail uses live background counts, swaps only its own mark and preserves ordinary unread', () => {
  const channel = {id:'ch',projectId:'p',roleId:'ops',roleName:'运维专员',sessionId:'channel',revision:1,
    createdAt:at,messageRead:{cursor:'2',seenCursor:'1'}};
  function render(worker:SuperWorker) {
    const domain = {...workspace,channels:[channel],workers:[worker]};
    const dutyEntries = dutyRailEntries(local, domain, seen);
    return renderToStaticMarkup(createElement(PilotWorkspace, {workspace:domain,error:'',selectedId:null,
      presentation:'rail',dutyEntries,onDutyEntry(){},onPilot(){},onWorker(){}}));
  }
  const active = render({...running,activity:{...running.activity!,dutyProgress:{done:1,total:4}}});
  assert.match(active,/ui-rnc__pie/);
  assert.match(active,/stroke-dasharray:3\.14159/);
  assert.match(active,/pilot-worker-unread/);
  const delivered = render(finished);
  assert.match(delivered,/1 份值守报告未读/);
  assert.match(delivered,/data-count="">1<\/span>/);
  assert.doesNotMatch(delivered,/ui-rnc__pie/);
  const read = render({...finished,dutyReport:{messageId:'report_1',seen:true}});
  assert.doesNotMatch(read,/duty-rail-mark/);
  assert.match(read,/pilot-worker-unread/);
});

test('a delivered report precedes live work and counts once despite recovery, polling and repeated samples', () => {
  const closed = {...item, id:'closed', taskId:'task2', deliveries:42, resolvedAt:at, acknowledgedAt:at};
  const active = {...local, duties:[{...duty, cases:[item, closed, closed]}]};
  const worker = {...finished, id:'worker2', task:{...finished.task, taskId:'task2'}};
  const domain = {...workspace, workers:[running, worker]};
  const rows = dutyRailEntries(active, domain, seen).get('ops')!;
  assert.deepEqual(rows.map(row => [row.task.id, row.unread, row.reportId]), [
    ['worker2', true, 'report_1'], ['worker', false, undefined],
  ]);
  assert.equal(rows[0].group, group);
  assert.equal(rows[0].task.step, '部分报告未读');
  assert.deepEqual(dutyRailEntries(active, domain, new Set(['report_1'])).get('ops')!.map(row => row.task.id), ['worker']);
});

test('no badge for unrelated, superseded, undelivered or pre-notification work', () => {
  const project = {...workspace, workers:[finished]};
  for (const worker of [
    {...finished, localDuty:undefined}, {...finished, pilotReport:undefined}, {...finished, parentWorkerId:'other'},
    {...finished, sessionId:'other'}, {...finished, roleId:'other'}, {...finished, pilotSessionId:'other'},
    {...finished, task:{...finished.task, projectId:'other'}}, {...finished, assignmentState:'stopped'},
    {...running, task:{...running.task, state:'failed' as const}},
  ]) assert.equal(dutyRailEntries(local, {...project, workers:[worker]}, seen).size, 0);
  for (const state of [
    {...local, projectId:'other'}, {...local, groups:[{...group, revision:4}]},
    {...local, groups:[{...group, members:[]}]}, {...local, groups:[{...group, projectId:'other'}]},
    {...local, duties:[{...duty, scope:{kind:'all' as const}, cases:[{...item, notifiedAt:undefined}]}]},
  ]) assert.equal(dutyRailEntries(state, project, seen).size, 0);
  for (const patch of [{error:'失败'}, {takenAt:at}, {inactive:true}]) {
    assert.equal(dutyRailEntries({...local, duties:[{...duty, cases:[{...item, ...patch}]}]}, workspace, seen).size, 0);
  }
  assert.equal(dutyRailEntries({...local, connected:false}, workspace, seen).size, 0);
});

test('a report without a group requires a channel delivery and a receipt is specific to its message', () => {
  const state = {...local, duties:[{...duty, cases:[{...item, groupSessionId:undefined, groupRevision:undefined}]}]};
  const worker = {...finished, pilotSessionId:undefined, pilotReport:undefined};
  const domain = {...workspace, workers:[worker]};
  const id = 'report_1';
  assert.equal(dutyRailEntries(state, domain, seen).get('ops')![0].reportId, id);
  assert.equal(dutyRailEntries(state, domain, new Set([id])).size, 0);
  for (const dutyReport of [undefined,{messageId:id,seen:true}]) {
    assert.equal(dutyRailEntries(state, {...domain, workers:[{...worker,dutyReport}]}, seen).size, 0);
  }
  const next = {...domain, workers:[{...worker,dutyReport:{messageId:'report_2',seen:false}}]};
  assert.equal(dutyRailEntries(state, next, new Set([id])).get('ops')![0].reportId,'report_2');
});
