import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {SuperTask,SuperWorker,SuperWorkerActivity,SuperWorkspace,WorkSession} from '../../shared/contracts';
import {SessionStateBadge} from '../src/SessionPresentation';
import {superPilotActivity} from '../src/superPilotActivity';
import {islandApprovalKey} from '../src/lakeIslandStage';
import {pilotConversationView} from '../src/PilotWorkspace';

const router={id:'pilot',projectId:'project',status:'completed'} as WorkSession;
const task:SuperTask={taskId:'task',sessionId:'worker-session',projectId:'project',title:'检查服务器',state:'running',acceptanceState:'not_evaluated',revision:1,originRootTurnId:'turn',deadlineAt:''};
function worker(phase?:SuperWorkerActivity['phase'],overrides:Partial<SuperWorker>={}):SuperWorker {
 return {id:'worker',roleId:'ops',roleName:'运维专员',sessionId:task.sessionId,task,assignmentState:'active',
  activity:phase?{phase,label:phase==='tool'?'检查主机状态':'等待处理',updatedAt:'2026-11-05T12:00:00Z'}:undefined,...overrides};
}
function workspace(workers:SuperWorker[]):SuperWorkspace {
 return {active:true,project:{projectId:'project',routerSessionId:router.id,version:1},workers};
}
function reportPresentation(workspace:SuperWorkspace,presentedReportIds:ReadonlySet<string>) {
 return {loadedMessageIds:new Set(workspace.workers.flatMap(worker=>worker.pilotReport?[worker.pilotReport.messageId]:[])),presentedReportIds};
}
function badge(workspaceValue:SuperWorkspace,presentedReports?:ReadonlySet<string>) {
 const reports=presentedReports&&reportPresentation(workspaceValue,presentedReports);
 return renderToStaticMarkup(createElement(SessionStateBadge,{session:router,...superPilotActivity(workspaceValue,router,true,reports)}));
}

test('Pilot activity displays only the workers from the selected main chat or group',()=>{
 const main=worker('thinking',{id:'main'});
 const grouped=worker('tool',{id:'grouped',pilotSessionId:'group'});
 const model={...workspace([main,grouped]),cursor:25,chatGroups:[{
  sessionId:'group',projectId:'project',title:'运维群',members:[],updatedAt:'',cursor:4,
 }]};
 const group=pilotConversationView(model,'group')!;
 assert.equal(group.cursor,4);
 assert.deepEqual(group.workers.map(row=>row.id),['grouped']);
 assert.equal(superPilotActivity(group,{...router,id:'group'})?.phase,'tool');
 const pilot=pilotConversationView(model,router.id)!;
 assert.equal(pilot.cursor,25);
 assert.deepEqual(pilot.workers.map(row=>row.id),['main']);
 assert.equal(superPilotActivity(pilot,router)?.phase,'thinking');
 assert.equal(pilotConversationView(model,'different-group'),null);
});

test('a completed Router reply still shows real thinking and tool activity from its workers',()=>{
 for(const phase of ['thinking','tool'] as const){
  const current=workspace([worker(phase)]),state=superPilotActivity(current,router)!;
  assert.equal(state.status,'investigating');assert.equal(state.animated,true);assert.equal(state.motion,'working');
  assert.equal(state.workerCount,1);assert.match(state.label,/运维专员/);
  const html=badge(current);
  assert.match(html,/data-badge-state="working"/);assert.match(html,/处理中/);assert.doesNotMatch(html,/已结束/);
 }
 assert.match(superPilotActivity(workspace([worker('tool')]),router)!.label,/检查主机状态/);
});

test('live approvals and questions override running work without a running animation',()=>{
 for(const phase of ['waiting_approval','waiting_input'] as const){
  const second=worker(phase,{id:'db',sessionId:'db-session',roleId:'db',roleName:'数据库专员',task:{...task,sessionId:'db-session',taskId:'db-task'}});
  const current=workspace([worker('tool'),second]),state=superPilotActivity(current,router)!;
  assert.equal(state.phase,phase);assert.equal(state.status,'waiting_approval');assert.equal(state.animated,false);assert.equal(state.motion,'still');
  assert.equal(state.workerCount,2);assert.match(state.label,/数据库专员.*运维专员/);
  const html=badge(current);assert.match(html,/data-badge-state="approval"/);assert.doesNotMatch(html,/data-badge-state="working"|已结束/);
 }
 const mixed=workspace([worker('waiting_input'),worker('waiting_approval',{id:'approval'})]);
 assert.equal(superPilotActivity(mixed,router)!.phase,'waiting_approval');
});

test('the island expands only for a concrete current approval and can reopen for a new request',()=>{
 const waiting=worker('waiting_approval',{id:'approval-worker'});
 const current=workspace([worker('tool'),waiting]);
 const key=(connected=true)=>islandApprovalKey(current,router.id,superPilotActivity(current,router,connected)?.participants);
 assert.equal(key(),undefined,'a label is not a request');
 waiting.activity!.approvalId='approval-1';
 const first=key();
 assert.ok(first);
 waiting.activity!.updatedAt='2026-12-12T04:04:05Z';
 assert.equal(key(),first,'refreshes do not reopen dismissed approvals');
 waiting.activity!.approvalId='approval-2';
 assert.ok(key());
 assert.notEqual(key(),first);
 assert.equal(key(false),undefined);
 const roster=superPilotActivity(current,router)!.participants;
 assert.equal(islandApprovalKey(current,'other',roster),undefined);
 assert.equal(islandApprovalKey(current,router.id,[]),undefined);
 waiting.activity!.phase='tool';
 assert.equal(islandApprovalKey(current,router.id,roster),undefined,'the stale entry cannot reopen');
 assert.equal(key(),undefined);
});

test('the island selects a pending worker over other work by the same specialist',()=>{
 const waiting=worker('waiting_approval',{id:'exact-approval'});
 const current=workspace([worker('tool'),waiting]);
 assert.equal(superPilotActivity(current,router)!.participants[0]?.approvalWorkerId,waiting.id);
 const offline=superPilotActivity(current,router,false)!.participants[0];
 assert.equal(offline?.phase,'reconnecting');
 assert.equal(offline?.approvalWorkerId,undefined);
});

test('a delivered peer stays reported while the same request is active or ends with an incomplete worker',()=>{
 const source='user-request';
 const done=worker(undefined,{activity:undefined,assignmentState:'parked',pilotSourceMessageId:source,
  task:{...task,state:'completed'},pilotReport:{messageId:'delivered',executionSettled:true}});
 const peer=worker('thinking',{id:'peer',roleId:'db',roleName:'数据库专员',pilotSourceMessageId:source});
 const current=workspace([done,peer]);
 const reports=reportPresentation(current,new Set(['delivered']));
 const live=superPilotActivity(current,router,true,reports,source)!;
 assert.equal(live.animated,true);
 assert.equal(live.participants.find(person=>person.roleId===done.roleId)?.phase,'reported');
 const failed:SuperWorker={...peer,assignmentState:'parked',activity:undefined,task:{...task,state:'paused'},execution:{
  backend:{kind:'acp',agent:'claude-code'},source:'specialist_default',assignedAt:'',totalRuns:1,
  runs:[{id:'failed-run',agent:'claude-code',scope:'worker',state:'failed',dispatchPhase:'answered',createdAt:'',updatedAt:'',usage:null}],
 }};
 const history=workspace([done,failed]);
 assert.equal(superPilotActivity(history,router,true,reports,'later-message'),null);
 const result=superPilotActivity(history,router,true,reports,source)!;
 assert.equal(result.status,'failed');
 assert.equal(result.animated,false);
 assert.equal(result.participants.find(person=>person.roleId===peer.roleId)?.phase,'incomplete');
 assert.equal(result.participants.find(person=>person.roleId===done.roleId)?.phase,'reported');
});

test('queued and external waits stay visible and still rather than claiming execution or completion',()=>{
 for(const phase of ['queued','waiting_external'] as const){
  const current=workspace([worker(phase,{assignmentState:phase==='queued'?'queued':'active'})]);
  const state=superPilotActivity(current,router)!;
  assert.equal(state.phase,phase);assert.equal(state.status,'idle');assert.equal(state.animated,false);assert.equal(state.motion,'still');
  const html=badge(current);assert.match(html,/data-badge-state="idle"/);assert.doesNotMatch(html,/data-badge-state="working"|已结束/);
 }
});

test('the compact badge shows the leading live wait and keeps every specialist in its accessible detail',()=>{
 for(const [phase,label,expected] of [
  ['queued','等待开始','等待开始'],
  ['waiting_external','等待外部结果','等待外部结果'],['queued','  ','等待开始'],
 ] as const){
  const first=worker(phase,{activity:{phase,label,updatedAt:'2026-11-05T12:01:00Z'}});
  const next=worker('queued',{id:'next',roleName:'文档专员'});
  const html=badge(workspace([next,first]));
  assert.match(html,new RegExp(`class="session-state-label">${expected}</span>`));
  assert.match(html,new RegExp(`aria-label="运维专员：${expected}；文档专员：等待处理"`));
  assert.match(html,/data-badge-state="idle" data-tone="neutral"/);
  assert.doesNotMatch(html,/activity-indicator/);
 }
 const preparing=worker('queued',{activity:{phase:'queued',label:'准备处理',updatedAt:'2026-11-05T12:01:00Z'}});
 const pending=badge(workspace([preparing]));
 assert.match(pending,/data-badge-state="idle"[^>]*aria-label="已派发"/);
 assert.doesNotMatch(pending,/准备处理|session-state-label/);
 const actualWait=worker('queued',{id:'next',roleName:'文档专员'});
 assert.match(badge(workspace([preparing,actualWait])),/aria-label="文档专员：等待处理"/);
 const idle=renderToStaticMarkup(createElement(SessionStateBadge,{session:{...router,status:'idle'}}));
 assert.match(idle,/class="session-state-label">待命<\/span>/);
});

test('connection loss makes retained worker activity static until a live connection returns',()=>{
 const current=workspace([worker('tool')]);
 const offline=superPilotActivity(current,router,false)!;
 assert.equal(offline.status,'idle');assert.equal(offline.animated,false);assert.equal(offline.motion,'still');
 assert.equal(offline.label,'进度暂未更新，正在重连');
 const html=renderToStaticMarkup(createElement(SessionStateBadge,{session:router,...offline}));
 assert.match(html,/class="session-state-label">重连中<\/span>/);
 assert.match(html,/进度暂未更新，正在重连/);assert.match(html,/data-badge-state="idle"/);assert.doesNotMatch(html,/data-badge-state="working"|已结束/);
 const restored=superPilotActivity(current,router,true)!;
 assert.equal(restored.status,'investigating');assert.equal(restored.animated,true);assert.equal(restored.motion,'working');
 assert.equal(superPilotActivity(workspace([]),router,false),null);
});

test('completion removes aggregate activity; historical running or blocked task labels never start it',()=>{
 const current=workspace([worker('tool')]);assert.equal(superPilotActivity(current,router)!.animated,true);
 for(const state of ['completed','failed','cancelled'] as const){
  const settled=workspace([worker('tool',{task:{...task,state}})]);
  assert.equal(superPilotActivity(settled,router),null,'a terminal task cannot retain a stale live activity');
 }
 for(const state of ['running','blocked','waiting_user','paused'] as const){
  assert.equal(superPilotActivity(workspace([worker(undefined,{task:{...task,state,reason:'old unavailable adapter'}})]),router),null);
 }
 const settled=workspace([worker(undefined,{task:{...task,state:'completed',acceptanceState:'pass'},assignmentState:'parked'})]);
 assert.match(badge(settled),/已结束/);
 assert.equal(superPilotActivity(workspace([worker('tool',{assignmentState:'stopped'}),worker('tool',{assignmentState:'archived'})]),router),null);
});

test('Pilot activity cannot cross project or selected session boundaries',()=>{
 const current=workspace([worker('tool')]);
 assert.equal(superPilotActivity(current,{...router,projectId:'other-project'}),null);
 assert.equal(superPilotActivity(current,{...router,id:'role-channel'}),null);
 assert.equal(superPilotActivity({...current,active:false},router),null);
 assert.equal(superPilotActivity(undefined,router),null);assert.equal(superPilotActivity(current,undefined),null);
 assert.equal(superPilotActivity(workspace([worker('tool',{task:{...task,projectId:'other-project'}})]),router),null);
 assert.equal(superPilotActivity(workspace([worker('tool',{task:{...task,sessionId:'another-task-session'}})]),router),null);
});

test('Pilot ends only after each exact specialist report has settled and been presented',()=>{
 const report=(id:string,executionSettled:boolean)=>worker(undefined,{id,task:{...task,state:'completed'},
  assignmentState:executionSettled?'parked':'active',pilotReport:{messageId:id,executionSettled}});
 // Another worker may flush the pending message before this invocation returns.
 const closing=workspace([report('report-a',false)]);
 const late=reportPresentation(closing,new Set(['report-a']));
 assert.equal(superPilotActivity(closing,router,true,late)?.participants[0]?.detail,'报告已送达，正在收尾');
 assert.equal(superPilotActivity(closing,router,true,{...late,loadedMessageIds:new Set()})?.participants[0]?.detail,'正在提交报告');
 assert.match(badge(workspace([report('report-a',false)]),new Set(['report-a'])),/data-badge-state="working"/);
 const delivered=workspace([report('report-a',true),report('report-b',true)]);
 assert.match(badge(delivered,new Set(['report-old','report-a'])),/data-badge-state="working"/);
 assert.match(badge(delivered,new Set(['report-a','report-b'])),/已结束/);
 const otherTask=workspace([...delivered.workers,worker('waiting_approval',{id:'waiting'})]);
 assert.match(badge(otherTask,new Set()),/data-badge-state="approval"/);
 const reports=reportPresentation(delivered,new Set());
 const offline=superPilotActivity(delivered,router,false,reports);
 assert.equal(offline?.status,'idle');assert.equal(offline?.phase,'finishing');
 assert.equal(offline?.idleLabel,'重连中');assert.equal(offline?.animated,false);
 assert.equal(superPilotActivity(delivered,{...router,id:'another-pilot'},true,reports),null);
});

test('the island finishes when settled reports are outside the loaded transcript',()=>{
 const old=worker(undefined,{assignmentState:'parked',pilotSourceMessageId:'older-user-message',
  task:{...task,state:'completed'},pilotReport:{messageId:'older-report',executionSettled:true}});
 const latest=worker(undefined,{id:'latest',roleId:'db',pilotSourceMessageId:'latest-user-message',
  assignmentState:'parked',task:{...task,state:'completed'},pilotReport:{messageId:'latest-report',executionSettled:true}});
 const reportState={loadedMessageIds:new Set(['latest-report']),presentedReportIds:new Set<string>()};
 assert.equal(superPilotActivity(workspace([old]),router,true,reportState,'latest-user-message'),null);
 const finishing=superPilotActivity(workspace([old,latest]),router,true,reportState,'latest-user-message');
 assert.equal(finishing?.phase,'finishing');
 assert.deepEqual(finishing?.participants.map(person=>person.roleId),['db']);
 reportState.presentedReportIds.add('latest-report');
 assert.equal(superPilotActivity(workspace([old,latest]),router,true,reportState,'latest-user-message'),null);
 const stillSettling={...old,assignmentState:'active',pilotReport:{messageId:'older-report',executionSettled:false}};
 assert.equal(superPilotActivity(workspace([stillSettling,latest]),router,true,reportState,'latest-user-message')?.phase,'finishing');
});

test('multiple workers prefer actual tools to queues, exclude completed workers and leave workspace order intact',()=>{
 const queued=worker('queued',{id:'queued',assignmentState:'queued'});
 const active=worker('tool',{id:'active',roleName:'数据库专员'});
 const done=worker(undefined,{id:'done',task:{...task,state:'completed'}});
 const current=workspace([queued,done,active]);Object.freeze(current.workers);
 const state=superPilotActivity(current,router)!;
 assert.equal(state.phase,'tool');assert.equal(state.workerCount,2);assert.equal(state.animated,true);
 assert.match(state.label,/^数据库专员：检查主机状态；运维专员/);
 assert.deepEqual(current.workers.map(item=>item.id),['queued','done','active']);
 const onlyQueued=superPilotActivity(workspace([queued,done]),router)!;
 assert.equal(onlyQueued.phase,'queued');assert.equal(onlyQueued.animated,false);
});

test('island includes every live role once, including a report still being presented',()=>{
 const active=Array.from({length:6},(_,index)=>worker(index===3?'waiting_input':'thinking',{
  id:`worker-${index}`,roleId:`role-${index}`,roleName:`专员 ${index}`,
 }));
 const closing=worker(undefined,{id:'report-worker',roleId:'report-role',roleName:'收尾专员',
  task:{...task,state:'completed'},pilotReport:{messageId:'finished-report',executionSettled:true}});
 const view=workspace([...active,{...active[0]!,id:'second-task'},closing]);
 const pending=superPilotActivity(view,router,true,reportPresentation(view,new Set()))!;
 assert.equal(pending.participants.length,7);
 assert.equal(pending.participants.find(person=>person.key==='role-3')?.moving,false);
 assert.equal(pending.participants.find(person=>person.key==='report-role')?.moving,true);
 assert.equal(superPilotActivity(view,router,true,reportPresentation(view,new Set(['finished-report'])))!.participants.length,6);
});
