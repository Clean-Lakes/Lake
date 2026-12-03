import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {AICard,AITodo,Message,SessionSnapshot,SuperWorker} from '../../shared/contracts';
import {PilotSpecialistReplyView} from '../src/PilotSpecialistConversation';
import {SpecialistConversationExecution} from '../src/SpecialistConversationExecution';
import {liveSpecialistExecution,specialistReportSource,specialistReportSteps} from '../src/specialistConversationExecutionModel';
import type {PilotSpecialistRow} from '../src/pilotSpecialistReplies';

const at='2026-12-02T08:00:00Z';
const worker:SuperWorker={
 id:'worker',roleId:'ops',roleName:'运维专员',sessionId:'worker-session',assignmentState:'active',
 task:{taskId:'task',executionGoalId:'goal',sessionId:'worker-session',projectId:'project',title:'核对订单服务',
  state:'running',acceptanceState:'not_evaluated',revision:1,originRootTurnId:'origin-root',deadlineAt:at},
};
const row:PilotSpecialistRow={
 projectId:'project',routerSessionId:'lake',worker,sourceMessageId:'prompt',sourceCreatedAt:at,reportedTurns:[],
 activity:{phase:'tool',label:'正在查阅集群事件',updatedAt:at,sourceSessionId:'lake',sourceMessageId:'prompt'},
 author:{kind:'specialist',name:worker.roleName,roleId:worker.roleId,workerId:worker.id,sessionId:worker.sessionId,taskId:'task'},
};
const completed:AITodo={content:'读取订单服务工作负载',status:'completed'};
const running:AITodo={content:'查阅集群事件',status:'in_progress'};
const todo=(id:string,root:string,todos:AITodo[]):AICard=>({
 id,type:'operation',title:'TodoWrite',status:'completed',at,
 content:JSON.stringify({todos}),data:{taskId:'goal',root_turn_id:root},
});
function snapshot(cards:AICard[],root='sdk-root'){
 return {session:{id:worker.sessionId,projectId:row.projectId,workspaceRole:'worker'},cursor:1,messages:[],resources:[],actions:[],
  superagent:{roleId:row.worker.roleId,task:row.worker.task},
  ai:{session:row.worker.sessionId,status:'running',rootTurnId:root,turnStartedAt:at,cards,cardsOffset:0},
 } as SessionSnapshot;
}

test('the live specialist card puts the actual action before recorded steps and keeps public prose',()=>{
 const state=snapshot([
  todo('current-list','sdk-root',[completed,running]),
  {id:'prose',type:'message',status:'running',content:'已核对副本是否就绪。',at,data:{root_turn_id:'sdk-root'}},
  todo('unrelated-list','other-root',[{content:'另一次任务的步骤',status:'completed'}]),
 ]);
 const rendered=renderToStaticMarkup(createElement(PilotSpecialistReplyView,{row,snapshot:state,onInspectSpecialist(){}}));
 assert.match(rendered,/当前行动[\s\S]*正在查阅集群事件[\s\S]*任务步骤[\s\S]*1 \/ 2 已完成/);
 assert.match(rendered,/data-state="running" aria-current="step"/);
 assert.match(rendered.replace(/<[^>]*>/g,''),/已核对副本是否就绪/);
 assert.doesNotMatch(rendered,/另一次任务的步骤/);
});

test('a real question highlights the recorded current step and opens its inspector only in the authorized conversation',()=>{
 const state=snapshot([todo('current-list','sdk-root',[completed,running])]);
 state.ai!.status='waiting_input';
 state.ai!.question={id:'question',questions:[{id:'scope',title:'是否查阅集群事件？',reason:'需要核实容器重启原因。'}]};
 const render=(extra={})=>renderToStaticMarkup(createElement(PilotSpecialistReplyView,{
  row,snapshot:state,reviewInInspector:true,onInspectSpecialist(){},...extra,
 }));
 const html=render();
 assert.match(html,/待确认[\s\S]*是否查阅集群事件？[\s\S]*查看确认[\s\S]*1 \/ 2 已完成/);
 assert.match(html,/data-state="waiting_user" aria-current="step"/);
 assert.doesNotMatch(html,/data-state="running"/);
 assert.doesNotMatch(render({reviewInInspector:false}),/查看确认/);
 const offline=render({available:false});
 assert.doesNotMatch(offline,/查看确认|data-state="running"/);
 assert.match(offline,/上次进行至此/);
});

test('a delivered report counts only its own retained steps when the same task starts another invocation',()=>{
 const message:Message={id:'previous-report',sessionId:'lake',role:'assistant',text:'已提交部分报告。',createdAt:at,
  author:{...row.author,rootTurnId:'previous-root'}};
 const source=specialistReportSource('project',message)!;
 const state=snapshot([
  todo('previous-list','previous-root',[completed,running]),
  todo('new-list','new-root',[{...completed,content:'新轮次的完整结果'},{...completed,content:'新轮次完成'}]),
 ],'new-root');
 assert.deepEqual(specialistReportSteps(source,state)?.map(step=>step.status),['completed','running']);
 assert.equal(specialistReportSteps({...source,projectId:'foreign'},state),undefined);
 assert.equal(specialistReportSteps({...source,roleId:'different-role'},state),undefined);
 assert.equal(specialistReportSteps(source,snapshot([state.ai!.cards[1]!],'new-root')),undefined);
 const html=renderToStaticMarkup(createElement(SpecialistConversationExecution,{source,snapshot:state}));
 assert.match(html,/data-compact="true"[\s\S]*1 \/ 2 已完成/);
 assert.doesNotMatch(html,/<details open|新轮次|当前行动/);
});

test('a newly queued invocation does not reuse the previous snapshot’s confirmation or step count',()=>{
 const queued:PilotSpecialistRow={...row,worker:{...worker,task:{...worker.task,state:'queued'}},
  activity:{...row.activity,phase:'queued',label:'等待开始'}};
 const old=snapshot([todo('last-list','sdk-root',[completed])]);
 old.ai!.question={id:'previous',questions:[{id:'scope',title:'上一轮的问题'}]};
 const projected=liveSpecialistExecution({row:queued,snapshot:old,available:true,working:false,finished:false});
 assert.equal(projected.action?.label,'已接单');
 assert.equal(projected.action?.review,undefined);
 assert.deepEqual(projected.steps,[]);
});
