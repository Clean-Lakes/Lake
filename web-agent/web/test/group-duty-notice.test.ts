import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Message, SuperWorkspace} from '../../shared/contracts';
import {AITranscript} from '../src/AIPanel';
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
 const render=(connected=true)=>renderToStaticMarkup(createElement(AITranscript,{
  snapshot,pilotWorkspace:workspace,pilotConnected:connected,assistantIdentity:{name:'Lake',pilot:true},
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
