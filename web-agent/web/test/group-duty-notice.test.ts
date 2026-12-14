import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Message, SuperWorkspace} from '../../shared/contracts';
import {AITranscript} from '../src/AIPanel';
import type {DutyWorkspace} from '../src/useLocalDuties';
import type {LocalDutyCase} from '../../shared/local-duty';
import {dutyChat} from '../src/dutyChat';
import {islandFixture} from './fixtures/pilot-island-data';

function fixture(){
 const snapshot=islandFixture();
 const {id:sessionId,projectId,createdAt}=snapshot.session;
 snapshot.session.workspaceRole='group';
 snapshot.session.status='idle';
 snapshot.sre=undefined;snapshot.ai=undefined;snapshot.actions=[];
 const taskReference={taskId:'task-1',title:'SSH 值守 · 内存异常'};
 const notice:Message={id:'duty_notice_1',sessionId,role:'system',text:'值守提醒 · 内存使用率超限',createdAt,taskReference};
 snapshot.messages=[notice];
 const member={roleId:'r',roleName:'运维专员'};
 const workspace:SuperWorkspace={active:true,project:{projectId,routerSessionId:sessionId,version:1},
  chatGroups:[{sessionId,projectId,title:'运维群',updatedAt:createdAt,members:[member]}],
  workers:[{id:'worker',sessionId:'worker-session',...member,pilotSessionId:sessionId,localDuty:true,assignmentState:'parked',
   task:{...taskReference,projectId,sessionId:'worker-session',state:'completed',acceptanceState:'pass',revision:1,originRootTurnId:'turn',deadlineAt:createdAt}}]};
 const render=(connected=true,dutyWorkspace?:DutyWorkspace)=>renderToStaticMarkup(createElement(AITranscript,{
  snapshot,pilotWorkspace:workspace,dutyWorkspace,pilotConnected:connected,assistantIdentity:{name:'Lake',pilot:true},
  pilotTaskDirectory:{onContinue(){assert.fail('showing a duty notice must not select or dispatch a task');}},
 }));
 return {snapshot,workspace,notice,render};
}

test('a bound group duty notice keeps its text and offers a follow-up only for its own task',()=>{
 const {snapshot,notice,render}=fixture();
 snapshot.messages.push({...notice,id:'system-2'},{...notice,id:'duty_notice_3',taskReference:undefined},
  {...notice,id:'duty_notice_4',sessionId:'elsewhere'},{...notice,id:'duty_notice_5',taskReference:{taskId:'unrelated',title:'其他任务'}});
 const html=render();
 assert.match(html,/值守提醒 · 内存使用率超限/);
 assert.equal((html.match(/接着问/g)??[]).length,1);
 assert.doesNotMatch(render(false),/接着问/);
 snapshot.session.workspaceRole='router';
 assert.doesNotMatch(render(),/接着问/);
});

function cardFixture(){
 const {workspace,snapshot,notice,render}=fixture();
 const {projectId,id:groupSessionId}=snapshot.session;
 const now=new Date().toISOString(),startsAt=new Date(Date.now()-16*60000).toISOString();
 const worker=workspace.workers[0]!;
 const target={groupSessionId,groupRevision:1};
 const item:LocalDutyCase={...target,id:'c',title:'内存使用率超过 20%',instance:'',startsAt,receivedAt:startsAt,
   lastSeenAt:now,notifiedAt:startsAt,taskId:worker.task.taskId,deliveries:16,critical:false,deliveryId:'s',
   sshMetric:'memory',sshStrict:true,sshSample:{cpu:12,memory:72.8,disk:10,observedAt:now}};
 notice.dutyNotice='triggered';
 notice.dutyCard={dutyId:'d',caseId:item.id,kind:'triggered',roleId:'r',roleName:'运维专员',resourceName:'京东云服务器',
   title:item.title,startsAt,sshMetric:'memory',threshold:20,strict:true,value:71,observedAt:startsAt};
 const local:DutyWorkspace={projectId,connected:true,loading:false,groups:workspace.chatGroups!,channels:[],
   resources:[{id:'server',projectId,name:'京东云服务器',description:'',kind:'ssh',status:'available'}],
   refresh(){},openGroup(){},openResource(){},
   duties:[{...target,id:'d',resourceId:'server',roleId:'r',revision:1,enabled:true,enabledAt:startsAt,
     scope:{kind:'ssh',thresholds:{memory:20}},instruction:'提醒我',minutes:0,cases:[item]}]};
 const report:Message={id:'report_1',sessionId:groupSessionId,role:'assistant',text:'排查发现某个进程占用较多内存。',
   createdAt:now,author:{kind:'specialist',name:worker.roleName,roleId:worker.roleId,workerId:worker.id,sessionId:worker.sessionId,taskId:item.taskId}};
 snapshot.messages.push(report);
 const model=()=>dutyChat(snapshot.session,snapshot.messages,local,workspace,new Set());
 return {workspace,snapshot,notice,report,local,item,model,html:()=>render(true,local)};
}

test('the group card keeps the specialist title and latest case reading, folds the exact report once, and keeps the trigger immutable',()=>{
 const {notice,report,item,model,html}=cardFixture();
 assert.equal(model().cards.get(notice.id)?.report,report);
 assert.equal(model().folded.has(report.id),true);
 assert.match(html(),/运维专员.*自动值守.*京东云服务器.*仍超限.*72\.8%.*阈值.*20%.*排查已完成.*追问专员.*查看报告/s);
 assert.ok(html().includes('<time dateTime="'+report.createdAt+'">')||html().includes('<time datetime="'+report.createdAt+'">'));
 assert.match(html(),/排查已完成.*报告<\/time>.*最近采样/s);
 assert.equal(html().split(report.text).length,2);
 item.sshSample!.memory=75;
 assert.match(html(),/75%/);
 assert.equal(notice.dutyCard!.value,71);
 delete notice.dutyCard;
 assert.match(html(),/运维专员.*75%.*追问专员/s);
});

test('recovery updates the original card before the live case refresh, preserving one brief receipt',()=>{
 const {snapshot,notice,html}=cardFixture();
 const resolvedAt=new Date().toISOString();
 snapshot.messages.push({...notice,id:'duty_notice_clear',dutyNotice:'recovered',createdAt:resolvedAt,
   dutyCard:{...notice.dutyCard!,kind:'recovered',resolvedAt,observedAt:resolvedAt,value:15}});
 const page=html();
 assert.match(page,/已恢复.*15%.*告警已恢复/s);
 assert.doesNotMatch(page,/72\.8%|仍超限/);
 assert.equal(page.match(/<article class="duty-notice"/g)?.length,1);
});

test('desktop clicks reveal the exact older card without opening a report, even after a separate recovery',()=>{
 const {snapshot,workspace,notice,local,report,model}=cardFixture();
 const target={projectId:local.projectId,sessionId:notice.sessionId,noticeId:notice.id};
 for(let i=1;i<=5;i++)snapshot.messages.unshift({sessionId:notice.sessionId,id:'prior-'+i,role:'user',text:'告警前的对话 '+i,
   createdAt:new Date(Date.parse(notice.createdAt)-i*1000).toISOString()});
 const resolvedAt=new Date(Date.parse(report.createdAt)+1000).toISOString();
 const recovered={...notice,id:'duty_notice_clear',dutyNotice:'recovered' as const,createdAt:resolvedAt,
   dutyCard:{...notice.dutyCard!,kind:'recovered' as const,resolvedAt}};
 snapshot.messages.push(recovered);
 for(let i=1;i<=6;i++)snapshot.messages.push({sessionId:notice.sessionId,id:'next-'+i,role:'user',text:'其他话题 '+i,
   createdAt:new Date(Date.parse(resolvedAt)+i*1000).toISOString()});
 const render=()=>renderToStaticMarkup(createElement(AITranscript,{snapshot,pilotWorkspace:workspace,windowGroupHistory:true,
   assistantIdentity:{name:'Lake',pilot:true},dutyWorkspace:local}));
 assert.doesNotMatch(render(),/查看报告|告警已恢复/);
 for(const changes of [{projectId:'other'},{sessionId:'other'},{noticeId:'duty_notice_missing'},{noticeId:report.id}]){
   local.railTarget={...target,...changes};
   assert.equal(model().railTargetId,undefined);
 }
 local.railTarget=target;
 assert.equal(model().railTargetId,notice.id);
 assert.match(render(),/告警前的对话 2/);
 assert.match(render(),/查看报告/);
 assert.doesNotMatch(render(),/收起详情/);
 local.railTarget={...target,noticeId:recovered.id};
 assert.equal(model().railTargetId,recovered.id);
 assert.match(render(),/告警已恢复/);
 snapshot.messages=snapshot.messages.filter(m=>m.id!==recovered.id);
 assert.equal(model().railTargetId,undefined);
 local.railTarget=target;
 snapshot.session.workspaceRole='router';
 assert.equal(model().railTargetId,undefined);
});

test('a rail visit reveals older group history and opens only the exact delivered report',()=>{
 const {snapshot,workspace,notice,local,report,model}=cardFixture();
 const target={sessionId:notice.sessionId,roleId:'r',dutyId:'d',caseId:'c',reportId:report.id};
 for(let i=1;i<=6;i++)snapshot.messages.push({sessionId:notice.sessionId,id:'next-'+i,role:'user',text:'其他话题 '+i,
   createdAt:new Date(Date.parse(report.createdAt)+i*1000).toISOString()});
 const render=()=>renderToStaticMarkup(createElement(AITranscript,{snapshot,pilotWorkspace:workspace,windowGroupHistory:true,
   assistantIdentity:{name:'Lake',pilot:true},dutyWorkspace:local}));
 assert.doesNotMatch(render(),/查看报告/);
 for(const changes of [{roleId:'other'},{caseId:'other'},{dutyId:'other'},{sessionId:'other'},{reportId:'report_later'}]){
   local.railTarget={...target,...changes};
   assert.equal(model().railTargetId,undefined);
 }
 local.railTarget={...target,reportId:undefined};
 assert.equal(model().railTargetId,notice.id);
 assert.match(render(),/查看报告/);
 local.railTarget=target;
 assert.equal(model().railTargetId,notice.id);
 assert.match(render(),/收起详情/);
});

test('a separate follow-up report is located by the current worker delivery without reopening the original card',()=>{
 const {snapshot,workspace,notice,local,report,model}=cardFixture();
 const next={...report,id:'report_2',replyToMessageId:'question',text:'复测已完成'};
 workspace.workers[0]!.pilotReport={messageId:next.id,executionSettled:true};
 snapshot.messages.push(next);
 local.railTarget={sessionId:notice.sessionId,roleId:'r',dutyId:'d',caseId:'c',reportId:next.id};
 assert.equal(model().railTargetId,next.id);
 assert.equal(model().cards.get(notice.id)?.report?.id,report.id);
 next.author={...report.author!,workerId:'another'};
 assert.equal(model().railTargetId,undefined);
});

test('stale or interrupted SSH sampling never implies recovery or a live reading',()=>{
 const {item,html,local}=cardFixture();
 local.duties[0]!.checkError='超时';
 assert.match(html(),/状态未知.*最后一次采样.*72\.8%/s);
 delete local.duties[0]!.checkError;
 item.sshSample!.observedAt=new Date(Date.now()-300000).toISOString();
 assert.match(html(),/状态未知/);
 assert.doesNotMatch(html(),/已恢复|仍超限/);
});

test('a Grafana card displays rule, instance and specialist even if no task could start',()=>{
 const {snapshot,notice,html,local}=cardFixture();
 snapshot.messages=[notice];
 delete notice.taskReference;
 local.duties=[];
 notice.dutyCard={kind:'failed',dutyId:'gf',caseId:'rule',roleId:'r',roleName:'运维专员',resourceName:'南京 Grafana',
   title:'端点不可达',instance:'api-02',startsAt:notice.createdAt};
 assert.match(html(),/运维专员.*南京 Grafana.*端点不可达.*api-02.*自动排查暂不可用/s);
 assert.doesNotMatch(html(),/追问专员|阈值/);
});

test('unrelated follow-ups stay in the conversation and a different group cannot supply a live sample',()=>{
 const {report,model,item,html}=cardFixture();
 report.replyToMessageId='user-question';
 assert.equal(model().folded.size,0);
 report.replyToMessageId='duty_notice_1';
 assert.equal(model().folded.size,1);
 report.author!.roleId='another-role';
 assert.equal(model().folded.size,0);
 item.groupSessionId='other';
 assert.doesNotMatch(html(),/72\.8%/);
});

test('a stale, unavailable or unrelated worker cannot be selected from a group notice',()=>{
 const {workspace,render}=fixture();
 const worker=workspace.workers[0]!;
 for(const changes of [{localDuty:undefined},{pilotSessionId:'another-group'},{assignmentState:'archived'},
  {task:{...worker.task,projectId:'another-project'}}]){
  workspace.workers=[{...worker,...changes}];
  assert.doesNotMatch(render(),/接着问/);
 }
 workspace.workers=[worker];
 workspace.chatGroups![0]!.members[0]!.unavailable=true;
 assert.doesNotMatch(render(),/接着问/);
});

test('a standalone report stays between its trigger and recovery, separate from previous group chatter',()=>{
 const {snapshot,notice,render}=fixture();
 const {sessionId}=notice;
 const at=(second:number)=>new Date(Date.parse(notice.createdAt)+second*1000).toISOString();
 snapshot.messages=[
  {id:'prior',sessionId,role:'user',text:'无关消息',createdAt:at(-1)},
  notice,
  {id:'report',sessionId,role:'assistant',text:'内存排查结果',createdAt:at(1),replyToMessageId:notice.id,
   author:{kind:'specialist',roleId:'r',name:'运维专员',workerId:'worker',taskId:'task-1',sessionId:'worker-session'}},
  {...notice,id:'duty_notice_end',dutyNotice:'recovered',text:'值守提醒 · 告警已恢复',createdAt:at(2)},
 ];
 const html=render();
 assert.match(html,/data-duty-notice="recovered"/);
 assert.match(html,/无关消息.*内存使用率超限.*内存排查结果.*告警已恢复/s);
 assert.equal((html.match(/接着问/g)??[]).length,2);
});
