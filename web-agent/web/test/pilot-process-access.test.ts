import {ReplyExecutionSource} from '../src/TaskExecutionRecords';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {AICard,Message,SessionSnapshot,SpecialistConversation,SuperWorkspace} from '../../shared/contracts';
import {AITranscript} from '../src/AIPanel';
import {PilotSpecialistReplyView} from '../src/PilotSpecialistConversation';
import {pilotDispatchRows} from '../src/pilotSpecialistReplies';
import {SpecialistProcessLink} from '../src/SpecialistProcessLink';
import {SessionInspectorProvider} from '../src/SessionInspectorContext';

const at='2026-11-16T00:00:00Z';
const user:Message={id:'human',sessionId:'pilot',role:'user',text:'核对样例',createdAt:at};
const round:SpecialistConversation={id:'round',projectId:'project',sessionId:'pilot',sourceMessageId:user.id,title:'召集核对',state:'completed',createdAt:at,deadlineAt:at,members:[{id:'member',roleId:'role',roleName:'检查专员',sessionId:'speaker',state:'replied'}]};
const workspace:SuperWorkspace={active:true,project:{projectId:'project',routerSessionId:'pilot',version:1},workers:[],conversations:[round]};
function pilot(status='completed'):SessionSnapshot{
 return {session:{id:'pilot',projectId:'project',workspaceRole:'router'},messages:[user],resources:[],actions:[],ai:{session:'pilot',status,turnStartedAt:at,cards:[{id:'think',type:'thinking',status:status==='running'?'running':'completed',at,content:'已保存的 Pilot 思考记录'}],cardsOffset:0}} as SessionSnapshot;
}
const markup=(snapshot:SessionSnapshot)=>renderToStaticMarkup(createElement(AITranscript,{snapshot,pilotWorkspace:workspace,assistantIdentity:{name:'Pilot',pilot:true}}));

test('completed specialist consultation keeps the Pilot process entry when recorded thinking exists',()=>{
 const html=markup(pilot());
 assert.match(html,/turn-duration-disclosure/);
 assert.match(html,/执行过程/);
 assert.match(html,/aria-label="思考与操作过程"/);
 const empty=pilot();empty.ai!.cards=[];
 assert.doesNotMatch(markup(empty),/turn-duration-disclosure/,'an empty completed consultation needs no synthetic record');
});

test('Lake replies align without attribution and keep their recorded duration and process',()=>{
 const snapshot=pilot();
 const finishedAt=new Date(Date.parse(at)+30000).toISOString();
 snapshot.messages.push({id:'lake-answer',sessionId:'pilot',role:'assistant',text:'已核对两份报告。',createdAt:finishedAt,replyToMessageId:user.id});
 snapshot.replyTimings=[{messageId:user.id,startedAt:at,finishedAt,status:'completed'}];
 const html=markup(snapshot);
 assert.match(html,/data-reply-avatar="inline"/);
 assert.doesNotMatch(html,/<strong>(?:Pilot|Lake)<\/strong>|class="(?:turn-thinking|response)-avatar"/);
 assert.match(html,/用时 30 秒.*已核对两份报告/s);
 assert.match(html,/aria-controls="[^"]+"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*aria-controls="[^"]+"/);
});

test('a Pilot router with its own persistent task can inspect the dispatch for this user turn',()=>{
 const snapshot=pilot();
 snapshot.superagent={roleId:'pilot:project',task:{taskId:'router-main',sessionId:'pilot',projectId:'project',title:'Pilot',state:'running',acceptanceState:'not_evaluated',revision:1,originRootTurnId:'router-root',deadlineAt:at}};
 snapshot.ai!.cards=[{id:'dispatch-for-this-turn',type:'operation',title:'route_work',status:'completed',at,data:{source_message_id:user.id}}];
 const html=markup(snapshot);
 const details=html.slice(html.indexOf('aria-label="执行详细过程"'));
 assert.match(details,/data-conversation-entry="dispatch-for-this-turn"/);
 assert.match(details,/class="thinking-toggle"/);
 assert.doesNotMatch(html.slice(0,html.indexOf('aria-label="执行详细过程"')),/data-conversation-entry="dispatch-for-this-turn"/);
});

test('a completed consultation cannot silence an actually thinking or waiting Pilot',()=>{
 assert.match(markup(pilot('running')),/正在思考/);
 for(const [status,label] of [['waiting_approval','等待确认'],['waiting_input','等待你补充信息'],['waiting_external','等待外部结果'],['queued','排队等待']]){
  const snapshot=pilot(status);snapshot.ai!.cards=[];
  assert.ok(markup(snapshot).includes(label!),`${status} remains visible even without a saved process card`);
 }
});

test('group routing keeps the transcript quiet from submission until there is actual activity to show',t=>{
 t.mock.method(Date,'now',()=>Date.parse(at)+5000);
 const snapshot=pilot('running');
 snapshot.session.workspaceRole='group';
 snapshot.replyTimings=[{messageId:user.id,startedAt:at,finishedAt:'',status:'running'}];
 const route:AICard={id:'route',type:'operation',title:'route_work',status:'running',at};
 const search:AICard={...route,id:'search',title:'search_super_tasks',status:'completed'};
 const compact:AICard={id:'compact',type:'compaction',status:'running',at};
 const invite:AICard={...route,id:'invite',title:'convene_specialists'};
 for(const cards of [[],[compact],[search],[search,route],[search,{...route,status:'completed'}],
  [search,{...route,status:'failed'}],[invite]]){
  snapshot.ai!.cards=cards;
  const html=markup(snapshot);
  assert.doesNotMatch(html,/turn-thinking-avatar|class="reply-duration|已处理|正在思考|正在执行工具|正在压缩上下文/);
  if(cards.includes(search)||cards.includes(invite)){
   assert.match(html,/class="user-message-dispatch" aria-label="查看执行过程"[^>]*aria-expanded="false"/);
   assert.match(html,/class="turn-execution-details" aria-hidden="true"/);
  }
 }

 snapshot.ai!.cards=[search];
 snapshot.ai!.status='completed';
 assert.doesNotMatch(markup(snapshot),/class="reply-duration|回复结束/,'settlement before the timing update does not restore a placeholder');

 for(const [status,label] of [['waiting_approval','等待确认'],['waiting_input','等待你补充信息'],['waiting_external','等待外部结果'],['queued','排队等待']]){
  snapshot.ai!.status=status!;
  assert.ok(markup(snapshot).includes(label!));
 }
 snapshot.ai!.status='running';
 snapshot.ai!.cards=[{...route,title:'inspect_host'}];
 assert.match(markup(snapshot),/正在执行工具/);
 snapshot.ai!.cards=[search,{id:'direct',type:'message',status:'running',at,content:'这是 Lake 的实际回复。'}];
 const startedReply=markup(snapshot);
 assert.match(startedReply,/这是 Lake 的实际回复。/);
 assert.doesNotMatch(startedReply,/<strong>Pilot<\/strong>/);
});

test('only the accepted group message shows pending thinking until real output takes over',()=>{
 const snapshot=pilot('idle');
 snapshot.session.workspaceRole='group';
 snapshot.ai!.cards=[];
 const following={...user,id:'next',text:'群聊样例',createdAt:'2026-11-16T00:00:01Z'};
 snapshot.messages.push(following);
 snapshot.groupRoutingMessageIds=[following.id];
 const render=(props:{connected?:boolean;stopping?:boolean;pilotWorkspace?:SuperWorkspace}={})=>renderToStaticMarkup(createElement(AITranscript,{
  ...props,snapshot,assistantIdentity:{name:'Lake',pilot:true},
 }));
 const count=(html:string)=>(html.match(/class="ui-thinkc group-dispatch-thinking"/g)??[]).length;
 const queued=render();
 assert.equal(count(queued),1);
 assert.match(queued,/群聊样例.*role="status".*等待处理/s);
 assert.match(queued,/group-dispatch-thinking" data-still="true"/);
 assert.equal(count(render({connected:false})),0);
 assert.equal(count(render({stopping:true})),0);

 snapshot.ai!.status='running';
 snapshot.ai!.sourceMessageIds=[following.id];
 snapshot.replyTimings=[{messageId:following.id,startedAt:following.createdAt,finishedAt:'',status:'running'}];
 assert.match(render(),/群聊样例.*role="status".*正在思考/s);
 for(const card of [
  {id:'tool',type:'operation',title:'inspect_host',status:'running',at:following.createdAt},
  {id:'reply',type:'message',status:'running',content:'这是实际回复。',at:following.createdAt},
 ]){
  snapshot.ai!.cards=[{...card,data:{source_message_id:following.id}}];
  assert.equal(count(render()),0,card.id);
 }
 snapshot.ai!.cards=[];
 snapshot.ai!.status='waiting_approval';
 assert.equal(count(render()),0);
 snapshot.ai!.status='failed';
 assert.equal(count(render()),0);
 snapshot.ai!.status='running';
 snapshot.messages.push({
  ...following,id:'receipt',role:'assistant',text:'真实派单',dispatch:{id:'dispatch',sourceMessageId:following.id,
   workerId:'worker',sessionId:'worker-session',taskId:'task',roleId:'role',roleName:'检查专员',channelSessionId:'channel',
   instruction:'检查样例',action:'create'},
 });
 const dispatched=render();
 assert.equal(count(dispatched),1);
 assert.match(dispatched,/group-dispatch-thinking" data-still="true".*role="status".*已派单/s);
 assert.doesNotMatch(dispatched,/data-text="正在思考"/);
 assert.equal(count(render({stopping:true})),0);

 snapshot.groupRoutingMessageIds=[];
 snapshot.ai!.status='completed';
 snapshot.replyTimings[0]={...snapshot.replyTimings[0]!,status:'completed',finishedAt:following.createdAt};
 snapshot.pilotWorkPending=true;
 assert.match(render(),/data-text="已派单"/,'the handoff stays present if the coordinator settles before the specialist roster arrives');
 snapshot.pilotWorkPending=undefined;
 assert.equal(count(render()),0,'restored history does not replay the handoff');

 const worker:SuperWorkspace['workers'][number]={id:'worker',roleId:'role',roleName:'检查专员',sessionId:'worker-session',assignmentState:'active',
  task:{taskId:'task',sessionId:'worker-session',projectId:'project',title:'样例检查',state:'running',acceptanceState:'not_evaluated',revision:1,originRootTurnId:'task-origin',deadlineAt:at},
  activity:{phase:'thinking',label:'正在分析',updatedAt:following.createdAt,sourceSessionId:'pilot',sourceMessageId:following.id},
 };
 snapshot.pilotWorkPending=true;
 const withProgress=render({pilotWorkspace:{...workspace,conversations:[],workers:[worker]}});
 assert.match(withProgress,/data-worker-id="worker"/);
 assert.equal(count(withProgress),0);
 assert.doesNotMatch(withProgress,/class="[^"]*group-dispatch-handoff/,'already available progress mounts without an entrance');
});

test('the current Pilot turn keeps a compact live status and preserves task-specific disclosures',t=>{
 t.mock.method(Date,'now',()=>Date.parse(at)+23000);
 const snapshot=pilot('running');
 snapshot.replyTimings=[{messageId:user.id,startedAt:at,finishedAt:'',status:'running'}];
 const operation={id:'check',type:'operation' as const,title:'fixture_tool',status:'failed',at};
 const render=()=>renderToStaticMarkup(createElement(SessionInspectorProvider,{children:createElement(AITranscript,{snapshot,assistantIdentity:{name:'Pilot',pilot:true}})}));
 for(const [status,label] of [['failed','正在思考…'],['running','正在执行工具…'],['pending','等待确认']]){
  snapshot.ai!.cards=[{...operation,status:status!}];
  const html=render();
  assert.match(html,/已处理 23秒/);
  assert.ok(html.includes(label!));
  assert.match(html,/turn-duration-disclosure/);
  assert.doesNotMatch(html,/turn-current-step|turn-execution-notice|aria-controls="session-task-inspector"/);
 }
 snapshot.ai!.cards=[operation];
 const standalone=markup(snapshot);
 assert.match(standalone,/turn-duration-disclosure/);
 assert.match(standalone,/1 项失败/,'the folded records retain the original failure');
 assert.doesNotMatch(standalone,/turn-current-step|turn-execution-notice/);

 snapshot.superagent={roleId:'pilot:project',task:{taskId:'router-main',sessionId:'pilot',projectId:'project',title:'Pilot',state:'running',acceptanceState:'not_evaluated',revision:1,originRootTurnId:'router-root',deadlineAt:at}};
 assert.match(render(),/turn-duration-disclosure/,'a turn linked to a different task retains its own entry');
});

test('specialist process becomes accessible with real live work and survives the report and restored history',()=>{
 const worker={id:'worker',roleId:'role',roleName:'检查专员',sessionId:'source',assignmentState:'active',task:{taskId:'task',sessionId:'source',projectId:'project',title:'样例检查',state:'running' as const,acceptanceState:'not_evaluated' as const,revision:1,originRootTurnId:'task-origin',deadlineAt:at},activity:{phase:'thinking' as const,label:'正在分析',updatedAt:at,sourceSessionId:'pilot',sourceMessageId:user.id}};
 const w={...workspace,workers:[worker],conversations:[]};
 const row=pilotDispatchRows(w,'pilot',[user])[0]!;
 const report:Message={id:'report',sessionId:'pilot',role:'assistant',text:'唯一最终结论',createdAt:at,author:{...row.author,rootTurnId:'sdk-root'}};
 const render=(snapshot?:SessionSnapshot,finalReport?:Message)=>renderToStaticMarkup(createElement(ReplyExecutionSource.Provider,{value:{projectId:'project',connected:true}},createElement(PilotSpecialistReplyView,{row:{...row,finalReport},snapshot})));
 const live=pilot('running');
 live.session={...live.session,id:worker.sessionId};live.superagent={roleId:worker.roleId,task:worker.task};
 const data={root_turn_id:'sdk-root',taskId:worker.task.taskId};
 const operation={id:'work',type:'operation' as const,status:'completed',at,data};
 live.ai={...live.ai!,session:worker.sessionId,rootTurnId:'sdk-root',cards:[]};
 const liveHtml=render(live);
 assert.match(liveHtml,/data-worker-id="worker"/);
 assert.doesNotMatch(liveHtml,/样例检查|class="specialist-reply-cursor"/);
 assert.doesNotMatch(render(live),/data-specialist-process|执行过程/);
 live.ai.cards=[{...operation,data:{...data,root_turn_id:'previous-root'}}];
 assert.doesNotMatch(render(live),/data-specialist-process/,'another root cannot fill the entry');
 live.ai.cards=[{...operation,status:'running',data:{...data,source:'external_agent',external_run_id:operation.id}}];
 assert.doesNotMatch(render(live),/data-specialist-process/,'starting an external invocation creates no operation to expand');
 live.ai.status='waiting_approval';
 const waiting=render(live);
 assert.match(waiting,/data-specialist-process="task"[^>]*aria-label="等待确认"/,'a real confirmation is actionable before any record');
 assert.equal(waiting.replace(/<[^>]*>/g,'').match(/等待确认/g)?.length,1);
 assert.doesNotMatch(waiting,/执行过程/);
 live.ai.status='running';live.ai.cards=[operation];
 assert.doesNotMatch(render(live),/data-specialist-process|执行过程/,'an operation without a public stage adds no generic entry');
 live.ai.specialistSteps={source:'checklist',taskId:worker.task.taskId,rootTurnId:'sdk-root',
  steps:[{id:'lookup',title:'核对样例目录',status:'in_progress'}]};
 const stepHtml=render(live);
 assert.match(stepHtml.replace(/<[^>]*>/g,''),/样例检查.*核对样例目录/s);
 assert.match(stepHtml,/class="ui-atrc lake-agent-trail"/);
 assert.doesNotMatch(stepHtml,/data-specialist-process="task"/);
 const delivered=render(live,report);
 assert.equal((delivered.match(/data-specialist-process="task"/g)??[]).length,1);
 assert.match(delivered,/查看检查专员的执行过程.*唯一最终结论/s);
 assert.equal((delivered.replace(/<[^>]*>/g,'').match(/唯一最终结论/g)??[]).length,1);
 const restored=pilot();restored.messages.push({...report,replyToMessageId:user.id});
 const html=renderToStaticMarkup(createElement(AITranscript,{snapshot:restored,pilotWorkspace:{...w,workers:[{...worker,task:{...worker.task,state:'completed'}}]},assistantIdentity:{name:'Pilot',pilot:true}}));
 assert.equal((html.match(/data-specialist-process="task"/g)??[]).length,1,'cold history has no live slot but retains its exact process entry');
 assert.match(html,/>Pilot 协调记录</);
 assert.doesNotMatch(markup(pilot()),/>Pilot 执行过程</,'a lone Pilot entry keeps its concise label');
 assert.equal((html.replace(/<[^>]*>/g,'').match(/唯一最终结论/g)??[]).length,1);
});

test('historical specialist headings use their own duration and keep the exact task target',()=>{
 const snapshot=pilot();
 const author={kind:'specialist' as const,name:'检查专员',roleId:'role',workerId:'worker',sessionId:'source',taskId:'task'};
 const first:Message={id:'first',sessionId:'pilot',role:'assistant',text:'第一份报告',author,replyToMessageId:user.id,createdAt:'2026-11-16T00:00:12Z'};
 const last:Message={...first,id:'last',text:'第二份报告',createdAt:'2026-11-16T00:00:28Z',author:{...author,taskId:'task-two',sessionId:'source-two',workerId:'worker-two'}};
 snapshot.messages.push(first,last);
 const render=()=>renderToStaticMarkup(createElement(SessionInspectorProvider,{children:createElement(AITranscript,{snapshot,assistantIdentity:{name:'Pilot',pilot:true},onSpecialist(){}})}));
 const noTime=render();
 assert.match(noTime,/查看检查专员的执行过程/);assert.doesNotMatch(noTime,/turn-status-elapsed/);
 snapshot.replyTimings=[{messageId:user.id,startedAt:at,finishedAt:'2026-11-16T00:00:29Z',status:'completed'}];
 assert.doesNotMatch(render(),/turn-status-elapsed/,'unknown specialist time never inherits the Pilot clock');
 snapshot.messages=[user,{...first,author:{...first.author!,durationMs:13000}},{...last,author:{...last.author!,durationMs:82000}}];
 const html=render();
 assert.equal((html.match(/turn-duration-disclosure/g)??[]).length,2);
 assert.equal((html.match(/turn-status-elapsed/g)??[]).length,2);
 assert.equal((html.match(/class="response-identity[^"]*">(?:(?!<\/div>).)*class="reply-duration reply-process-text specialist-process-link" data-inline="true"/gs)??[]).length,2);
 const positions=['data-specialist-process="task"','13 秒','第一份报告','data-specialist-process="task-two"','1 分钟 22 秒','第二份报告'].map(text=>html.indexOf(text));
 assert.ok(positions.every((n,i)=>n>=0&&(!i||n>positions[i-1]!)));
 const workers:SuperWorkspace['workers']=[author,last.author!].map(({workerId,sessionId,taskId})=>({
  id:workerId,roleId:'role',roleName:'检查专员',sessionId,assignmentState:'parked',
  task:{taskId:taskId!,sessionId,projectId:'project',title:'内部任务名',state:'completed',acceptanceState:'not_evaluated',revision:1,originRootTurnId:'root',deadlineAt:at},
 }));
 const restored=renderToStaticMarkup(createElement(AITranscript,{snapshot,pilotWorkspace:{...workspace,workers,conversations:[]},assistantIdentity:{name:'Pilot',pilot:true}}));
 assert.match(restored,/检查专员.*第一份报告.*检查专员.*第二份报告/s);
 assert.doesNotMatch(restored,/pilot-specialist-task-label|内部任务名/);
 assert.doesNotMatch(html,/29 秒/);
 assert.match(html.match(/<button[^>]*data-specialist-process="task-two"[^>]*>[\s\S]*?<\/button>/)?.[0]??'',/用时 1 分钟 22 秒/);
 snapshot.messages[2]!.codexActivity=[{kind:'integration',id:'saved-call',text:'compare_fixture',at,status:'completed'}];
 const withActivity=render();
 assert.equal((withActivity.match(/class="response-identity[^"]*">(?:(?!<\/div>).)*class="reply-duration reply-process-text specialist-process-link" data-inline="true"/gs)??[]).length,2);
 assert.match(withActivity.match(/<button[^>]*data-specialist-process="task-two"[^>]*>[\s\S]*?<\/button>/)?.[0]??'',/用时 1 分钟 22 秒/);
 snapshot.messages=[user];snapshot.ai!.cards=[];
 const timeOnly=render();assert.doesNotMatch(timeOnly,/turn-status-elapsed|turn-duration-disclosure/);
 snapshot.messages.push({...last,replyToMessageId:undefined});
 const unbound=render();
 assert.match(unbound,/第二份报告/);
 assert.doesNotMatch(unbound,/turn-status-elapsed/);
});

test('channel conversation replies without a task never fabricate a task process target',()=>{
 const author={kind:'specialist' as const,name:'报数专员',workerId:'member',roleId:'role',sessionId:'speaker',conversationId:'round'};
 assert.equal(renderToStaticMarkup(createElement(SpecialistProcessLink,{author,onInspect(){}})),'');
});
