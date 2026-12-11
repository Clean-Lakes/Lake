import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Message,SessionSnapshot,SuperWorker,SuperWorkspace} from '../../shared/contracts';
import type {CodexActivityItem} from '../../shared/codex-activity';
import {awaitingPilotReport,continuePilotSpecialistTimeline,continuousPilotDispatchRows,pilotDispatchRows,pilotSpecialistBinding,pilotSpecialistPresentation,pilotSpecialistReply,pilotSpecialistTimeline,type PilotSpecialistRow} from '../src/pilotSpecialistReplies';
import {PilotSpecialistReplyView} from '../src/PilotSpecialistConversation';
import {ReplyExecutionSource} from '../src/TaskExecutionRecords';
import {SpecialistLiveReply} from '../src/SpecialistChannel';
import {redundantJointReports} from '../src/pilotReportGroups';

const at='2026-11-16T00:00:00Z';
const user:Message={id:'question',sessionId:'pilot',role:'user',text:'检查服务器',createdAt:at};
const worker=(id='host'):SuperWorker=>({id,roleId:`role-${id}`,roleName:'服务器专员',sessionId:`worker-${id}`,assignmentState:'active',
 task:{taskId:`task-${id}`,executionGoalId:`goal-${id}`,sessionId:`worker-${id}`,projectId:'project',title:'读取服务器指标',state:'running',acceptanceState:'not_evaluated',revision:1,originRootTurnId:'task-origin',deadlineAt:at},
 activity:{phase:'thinking',label:'正在分析',updatedAt:at,sourceSessionId:'pilot',sourceMessageId:user.id}});
const workspace=(workers=[worker()]):SuperWorkspace=>({active:true,project:{projectId:'project',routerSessionId:'pilot',version:1},workers});
const advance=(previous:PilotSpecialistRow[],state:SuperWorkspace|null|undefined,messages=[user],roots:ReadonlyMap<string,string>=new Map())=>continuousPilotDispatchRows(previous,state,'pilot',messages,roots);
const report=(row:PilotSpecialistRow,root='sdk-root'):Message=>({id:`report-${root}`,sessionId:'pilot',role:'assistant',text:'正式结果',createdAt:at,author:{...row.author,rootTurnId:root}});
const snapshot=(row:PilotSpecialistRow,root='sdk-root'):SessionSnapshot=>({session:{id:row.worker.sessionId,projectId:row.projectId},superagent:{roleId:row.worker.roleId,task:row.worker.task},cursor:1,
 ai:{session:row.worker.sessionId,status:'running',replyStatus:'running',rootTurnId:root,turnStartedAt:at,cards:[{id:'public',type:'message',status:'running',at,content:'这是真实公开进度。',data:{root_turn_id:root}}],cardsOffset:0,totalCards:1}} as SessionSnapshot);
const html=(row:PilotSpecialistRow,state?:SessionSnapshot)=>renderToStaticMarkup(createElement(PilotSpecialistReplyView,{row,snapshot:state}));

test('the running reply shows the latest public progress and keeps history collapsed below it',()=>{
 const row=advance([],workspace())[0]!,state=snapshot(row),root=state.ai!.rootTurnId;
 const activity=[
  {kind:'text' as const,id:'first',text:'第一阶段已核对样例。'},
  {kind:'read' as const,id:'read',text:'fixture.yml',status:'completed' as const,at},
  {kind:'text' as const,id:'next',text:'第二阶段开始比对记录。'},
  {kind:'command' as const,id:'next-command',text:'示例命令',status:'running' as const,at},
 ];
 state.ai!.cards=[{id:'run',type:'operation',at,status:'running',data:{source:'external_agent',external_agent:'claude-code',
  external_run_id:'run',taskId:row.worker.task.executionGoalId,root_turn_id:root,codex_activity:activity}}];
 const running=renderToStaticMarkup(createElement(PilotSpecialistReplyView,{row,snapshot:state,taskLabel:` ${row.worker.task.title} `}));
 assert.match(running,/class="ui-atrc lake-agent-trail"/);
 assert.match(running.replace(/<[^>]*>/g,''),/读取了文件.*正在运行 示例命令.*第二阶段开始比对记录.*进展记录 · 1 条/s);
 assert.match(running,/<details class="specialist-progress-history"><summary[^>]*>/);
 assert.doesNotMatch(running,/第一阶段已核对样例|fixture\.yml|项失败|已处理/);
 assert.doesNotMatch(running,/pilot-specialist-task-label/,'the step card already shows this task title');
 const distinct=renderToStaticMarkup(createElement(PilotSpecialistReplyView,{row,snapshot:state,taskLabel:'独立任务说明'}));
 assert.match(distinct,/<small class="pilot-specialist-task-label">独立任务说明<\/small>/);
 const final={...report(row),author:{...row.author,rootTurnId:root,durationMs:23000},codexActivity:activity};
 const finished=html({...row,finalReport:final},state);
 assert.match(finished,/aria-expanded="false".*用时 23 秒.*正式结果/s);
 assert.match(finished,/class="response-identity[^"]*">(?:(?!<\/div>).)*data-inline="true".*用时 23 秒/s);
 assert.doesNotMatch(finished,/第一阶段|第二阶段|正在运行命令|specialist-progress-history/);
});

test('completed calls render chronologically with public stages and concluding checklist writing switches cleanly to final result prose',()=>{
 const row=advance([],workspace())[0]!,state=snapshot(row);
 const taskId=row.worker.task.executionGoalId!,rootTurnId=state.ai!.rootTurnId!;
 const activity:CodexActivityItem[]=[
  {kind:'integration',id:'lookup',text:'lookup_fixture',status:'completed',at},
  {kind:'command',id:'read',text:'样例命令',status:'completed',at},
  {kind:'text',id:'result',text:'样例记录一致，未发现遗漏。'},
 ];
 state.ai!.cards=[{id:'run',type:'operation',at,status:'running',data:{source:'external_agent',external_agent:'claude-code',
  external_run_id:'run',taskId,root_turn_id:rootTurnId,codex_activity:activity}}];
 state.ai!.specialistReplyPhase={taskId,rootTurnId,phase:'writing'};
 const streamed=html(row,state);
 assert.match(streamed.replace(/<[^>]*>/g,''),/已查询信息，运行了命令.*样例记录一致，未发现遗漏/s);
 state.ai!.specialistSteps={source:'checklist',taskId,rootTurnId,steps:[{id:'check',title:'核对样例',status:'completed'}]};
 const concluding=html(row,state);
 assert.match(concluding,/class="ui-atrc lake-agent-trail"/);
 assert.match(concluding,/class="lake-concise-pending"[^>]*>正在整理并汇总结论…/);
 assert.doesNotMatch(concluding,/样例记录一致，未发现遗漏|codex-group-toggle/);
 assert.deepEqual(pilotSpecialistTimeline(state.ai,taskId,rootTurnId),activity);
});

test('writing preserves earlier stages while working, and checklist completion switches to conclusion only',()=>{
 const row=advance([],workspace())[0]!,state=snapshot(row);
 const taskId=row.worker.task.executionGoalId!,rootTurnId=state.ai!.rootTurnId!;
 const activity:CodexActivityItem[]=[
  {kind:'text',id:'first',text:'开始核对样例。'},
  {kind:'command',id:'read',text:'样例命令',status:'completed',at},
  {kind:'text',id:'result',text:'样例记录一致，未发现遗漏。'},
  {kind:'integration',id:'compare',text:'compare_fixture',status:'completed',at},
 ];
 state.ai!.cards=[{id:'run',type:'operation',at,status:'running',data:{source:'external_agent',external_agent:'claude-code',
  external_run_id:'run',taskId,root_turn_id:rootTurnId,codex_activity:activity}}];
 state.ai!.specialistReplyPhase={taskId,rootTurnId,phase:'writing'};
 const continuing=html(row,state);
 assert.match(continuing,/class="ui-atrc lake-agent-trail"/);
 assert.match(continuing.replace(/<[^>]*>/g,''),/运行了命令.*样例记录一致.*进展记录 · 1 条/s);
 assert.doesNotMatch(continuing,/开始核对样例/);
 assert.doesNotMatch(continuing,/已核对结果/,'a tool recorded after a reused prose ID does not resurface while writing');
 state.ai!.specialistSteps={source:'checklist',taskId,rootTurnId,steps:[{id:'check',title:'核对样例',status:'completed'}]};
 const concluding=html(row,state);
 assert.match(concluding,/class="ui-atrc lake-agent-trail"/);
 assert.match(concluding,/class="lake-concise-pending"[^>]*>正在整理并汇总结论…/);
 assert.doesNotMatch(concluding,/样例记录一致，未发现遗漏|codex-group-toggle|specialist-progress-history/);
 state.ai!.specialistReplyPhase.phase='working';
 activity.push({kind:'integration',id:'verify-again',text:'verify_fixture',status:'running',at});
 assert.match(html(row,state).replace(/<[^>]*>/g,''),/正在核对结果.*样例记录一致.*进展记录 · 1 条/s,'a new real call can start the next stage');
});

test('native public stages use real card order and never display earlier invocations',()=>{
 const row=advance([],workspace())[0]!,state=snapshot(row),data={root_turn_id:state.ai!.rootTurnId};
 state.ai!.cards=[
  {id:'old',type:'message',status:'completed',at,content:'前一次任务正文。',data:{root_turn_id:'older'}},
  {id:'start',type:'message',status:'completed',at,content:'正在核对今日样例。',data},
  {id:'lookup',type:'operation',title:'list_files',status:'completed',at,data},
  {id:'next',type:'message',status:'running',at,content:'今日样例数量已确认。',data},
 ];
 const markup=html(row,state);
 assert.match(markup.replace(/<[^>]*>/g,''),/读取了文件.*今日样例数量已确认.*进展记录 · 1 条/s);
 assert.doesNotMatch(markup,/前一次任务正文|正在核对今日样例/);
 const timeline=pilotSpecialistTimeline(state.ai,row.worker.task.executionGoalId!,data.root_turn_id);
 const [first,operation,second]=timeline;
 const liveWithoutTool=[first!,second!];
 assert.deepEqual(continuePilotSpecialistTimeline(liveWithoutTool,timeline),timeline,'recovery inserts a missed tool at its recorded position');
 assert.deepEqual(continuePilotSpecialistTimeline(timeline,[operation!,second!]),timeline,'a rolling snapshot keeps earlier visible stages');
});

test('a preparing specialist shows its identity without an empty execution entry',()=>{
 const current=advance([],workspace())[0]!;
 const row={...current,activity:{...current.activity,phase:'queued' as const,label:' 准备处理 '}};
 const queued=snapshot(row);queued.ai!.status='queued';queued.ai!.cards=[];
 const render=(value:PilotSpecialistRow,state?:SessionSnapshot)=>renderToStaticMarkup(createElement(ReplyExecutionSource.Provider,{
  value:{projectId:row.projectId,connected:true},children:createElement(PilotSpecialistReplyView,{row:value,snapshot:state}),
 }));
 assert.match(render(row),/服务器专员的回复/);
 assert.doesNotMatch(render(row),/准备处理|data-specialist-process|reply-process-status|pilot-specialist-opening-stage/);
 assert.doesNotMatch(render(row,queued),/准备处理|排队等待|data-specialist-process|reply-process-status/);
 const actualQueue=render({...row,activity:{...row.activity,label:'等待开始'}});
 assert.match(actualQueue,/等待开始/);
 assert.doesNotMatch(actualQueue,/data-specialist-process/);
 assert.equal(renderToStaticMarkup(createElement(SpecialistLiveReply,{worker:{...row.worker,activity:row.activity}})),'');
});

test('an active specialist has a real opening stage before the first tool even without a public text event',()=>{
 const row=advance([],workspace())[0]!,state=snapshot(row),root=state.ai!.rootTurnId;
 const title=row.worker.task.title;
 const initialHtml=html(row);
 assert.ok(initialHtml.replace(/<[^>]*>/g,'').includes(title),'the title is present before the first tool packet');
 assert.equal((initialHtml.match(/class="specialist-reply-cursor"/g)??[]).length,1,'opening stage keeps specialist cursor visible');
 const calls=[{kind:'integration',id:'sample',text:'get_metrics',status:'completed',stepId:'lookup',at}];
 const data={source:'external_agent',external_agent:'claude-code',external_run_id:'run',
  taskId:row.worker.task.executionGoalId,root_turn_id:root};
 const run={id:'run',type:'operation',at,status:'running',data};
 state.ai!.cards=[run];
 for(const phase of ['thinking','tool'] as const){
  const active={...row,activity:{...row.activity,phase,label:'正在执行工具…'}};
  for(const snapshot of [undefined,state]){
   const started=html(active,snapshot);
   assert.ok(started.replace(/<[^>]*>/g,'').includes(title));
   assert.equal((started.match(/class="specialist-reply-cursor"/g)??[]).length,1);
   assert.doesNotMatch(started,/reply-process-status|正在执行工具|codex-group-label/);
  }
 }
 state.ai!.cards=[{...run,data:{...data,codex_activity:calls}}];
 const withCall=html(row,state);
 assert.match(withCall.replace(/<[^>]*>/g,''),/读取服务器指标.*已查询信息/s,'opening black stage stays above chronological tool row until prose arrives');
 assert.match(withCall,/pilot-specialist-opening-stage/);
 assert.equal((withCall.match(/class="specialist-reply-cursor"/g)??[]).length,1);
 assert.doesNotMatch(withCall,/get_metrics|specialist-live-step-meta/);
 // Checklist step row is shown while no operations or prose have started yet.
 state.ai!.cards=[run];
 state.ai!.specialistSteps={source:'checklist',taskId:row.worker.task.executionGoalId!,rootTurnId:root!,
  steps:[{id:'lookup',title:'查询过去一小时的服务器指标',status:'in_progress'}]};
 const process=html(row,state);
 assert.match(process.replace(/<[^>]*>/g,''),/读取服务器指标.*正在查询过去一小时的服务器指标/s);
 assert.match(process,/pilot-specialist-opening-stage/);
 assert.equal((process.match(/class="specialist-reply-cursor"/g)??[]).length,1);
 assert.match(process,/data-glyph="lakeWorkflow" data-active="true"/);
 assert.match(process,/class="status-text status-text--active[^"]*">正在查询过去一小时的服务器指标/);
 assert.doesNotMatch(process,/reply-process-status|正在执行工具|get_metrics/);
 assert.doesNotMatch(html(row,{...state,ai:{...state.ai!,status:'waiting_input'}}),/正在查询过去一小时的服务器指标/);
 assert.doesNotMatch(html(row,{...state,ai:{...state.ai!,rootTurnId:'foreign'}}),/正在查询过去一小时的服务器指标/);
 state.ai!.cards=[{...run,data:{...data,codex_activity:[...calls,{kind:'text',id:'stage-text',text:'主机已找到，接下来核对指标。'}]}}];
 const spoken=html(row,state);
 assert.doesNotMatch(spoken,/pilot-specialist-opening-stage|data-specialist-process/);
 assert.match(spoken,/已查询信息.*主机已找到/s);
});

test('the first real operation replaces the opening title without a separate execution entry',()=>{
 const initial=advance([],workspace())[0]!;
 const row={...initial,activity:{...initial.activity,phase:'tool' as const}};
 const state=snapshot(row),[publicCard]=state.ai!.cards;
 const externalCall={id:'run',type:'operation',at,status:'running',data:{
  source:'external_agent',external_agent:'claude-code',external_run_id:'run',
  taskId:row.worker.task.executionGoalId,root_turn_id:state.ai!.rootTurnId,
  external_tool_progress:{total:1,running:1,failed:0},
  codex_activity:[{kind:'integration',id:'call',text:'inspect_fixture',status:'running',at}],
 }};
 const render=()=>renderToStaticMarkup(createElement(ReplyExecutionSource.Provider,{
  value:{projectId:row.projectId,connected:true},children:createElement(PilotSpecialistReplyView,{row,snapshot:state}),
 }));
 state.ai!.cards=[externalCall];
 const opening=render();
 assert.match(opening.replace(/<[^>]*>/g,''),/读取服务器指标.*正在核对结果/s);
 assert.match(opening,/pilot-specialist-opening-stage/);
 assert.equal((opening.match(/class="specialist-reply-cursor"/g)??[]).length,1);
 assert.doesNotMatch(opening,/inspect_fixture|specialist-waiting-entry|data-specialist-process|执行过程/);
 state.ai!.cards=[publicCard!];
 const speaking=render();
 assert.match(speaking.replace(/<[^>]*>/g,''),/这是真实公开进度/);
 assert.doesNotMatch(speaking,/specialist-waiting-entry|data-specialist-process|执行过程/);
});

test('both specialist surfaces keep one animal on the latest Codex prose through a tool call',()=>{
 const row=advance([],workspace())[0]!,state=snapshot(row),turnId=state.ai!.rootTurnId;
 state.ai!.cards.push({id:'run',type:'operation',at,status:'running',data:{
  source:'external_agent',external_agent:'codex',external_run_id:'run',taskId:row.worker.task.executionGoalId,root_turn_id:turnId,
  codex_activity:[{kind:'text',id:'a',text:'第一阶段'},{kind:'text',id:'b',text:'接着核对记录'},
   {kind:'command',id:'c',text:'date',status:'running',at}]}});
 for(const connected of [true,false]){
  const pilot=renderToStaticMarkup(createElement(PilotSpecialistReplyView,{row,snapshot:state,available:connected}));
  const channel=renderToStaticMarkup(createElement(SpecialistLiveReply,{worker:row.worker,snapshot:state,turnId,connected}));
  for(const html of [pilot,channel]){
   assert.doesNotMatch(html,/>date<\/code>/);
   assert.match(html,/aria-expanded="false"/);
   assert.equal((html.match(/class="specialist-reply-cursor"/g)??[]).length,connected?1:0);
   if(connected)assert.match(html,/class="specialist-reply-cursor-tail">录<span/);
  }
  assert.match(pilot.replace(/<[^>]*>/g,''),connected?/正在运行 date.*接着核对记录.*进展记录 · 1 条/s:/运行了命令.*接着核对记录.*进展记录 · 1 条/s);
  assert.doesNotMatch(pilot,/第一阶段/);
  assert.match(channel.replace(/<[^>]*>/g,''),connected?/正在运行 date/:/运行了命令/);
 }
});

test('saved Antigravity tool events appear in the report records without an early disclosure',()=>{
 const row=advance([],workspace())[0]!,state=snapshot(row),turnId=state.ai!.rootTurnId;
 state.ai!.cards=[{id:'run',type:'operation',at,status:'running',data:{
  source:'external_agent',external_agent:'antigravity',external_run_id:'run',taskId:row.worker.task.executionGoalId,root_turn_id:turnId,
  external_events:[
   {kind:'tool',callId:'one',title:'检查资源',status:'pending',at},
   {kind:'tool_update',callId:'one',status:'completed',at},
   {kind:'tool',callId:'two',title:'核对记录',status:'in_progress',at},
  ],
 }}];
 assert.doesNotMatch(html(row,state),/执行过程|工具调用 ·|>检查资源<|>已调用 1 个工具<|正在调用 核对记录/);
 const final=report(row);
 assert.match(html({...row,finalReport:{...final,author:{...final.author!,durationMs:3000}}},state),/查看服务器专员的执行过程.*用时 3 秒/s);
 const foreign={...state,ai:{...state.ai!,rootTurnId:'other-root'}};
 assert.doesNotMatch(html(row,foreign),/查看服务器专员的执行过程|正在调用 核对记录/);
});

test('tool-only activity does not replace public prose supplied separately by the same worker turn',()=>{
 const row=advance([],workspace())[0]!,state=snapshot(row),root=state.ai!.rootTurnId;
 state.ai!.cards.push({id:'run',type:'operation',at,status:'running',data:{
  source:'external_agent',external_agent:'claude-code',external_run_id:'run',taskId:row.worker.task.executionGoalId,root_turn_id:root,
  codex_activity:[{kind:'read',id:'read',text:'fixture.yml',at,status:'running'}],
 }});
 const markup=html(row,state);
 assert.match(markup,/class="ai-markdown assistant-prose specialist-latest-progress"/);
 assert.doesNotMatch(markup,/specialist-progress-history/);
 const visibleText=markup.replace(/<[^>]*>/g,'');
 assert.match(visibleText,/正在读取 fixture\.yml[^]*这是真实公开进度/);
 assert.equal(visibleText.split('这是真实公开进度').length-1,1);
 state.ai!.cards.shift();
 assert.doesNotMatch(html(row,state),/class="ai-markdown assistant-prose"/);
});

test('an observed dispatch survives an activity gap in its original slot without inventing work',()=>{
 const state=workspace([worker(),worker('database')]),initial=advance([],state);
 state.workers[0]!.activity=undefined;
 const gap=advance(initial,state);
 assert.deepEqual(gap.map(row=>row.worker.id),['host','database']);
 assert.equal(pilotSpecialistBinding(gap[0]!),pilotSpecialistBinding(initial[0]!));
 assert.equal(gap[0]!.activity.phase,'updating');assert.equal(gap[0]!.activity.label,'进度暂未更新');
 assert.equal(gap[0]!.continuity,'updating');
 assert.deepEqual(pilotDispatchRows(state,'pilot',[user]).map(row=>row.worker.id),['database'],'fresh admission still requires actual activity');
 assert.deepEqual(advance([],workspace([{...worker(),activity:undefined}])),[],'an unobserved business task cannot invent a participant');
 state.workers[0]!.activity={...worker().activity!,phase:'tool',label:'正在读取指标'};
 const resumed=advance(gap,state);
 assert.equal(resumed[0]!.activity.phase,'tool');assert.equal(resumed[0]!.continuity,undefined);
 assert.equal(pilotSpecialistBinding(resumed[0]!),pilotSpecialistBinding(initial[0]!));
});

test('successful completion before a report keeps prose without an extra ending notice; failures and stops remain visible',()=>{
 for(const [state,label] of [['completed','执行结束'],['failed','执行失败'],['cancelled','已停止']] as const){
  const item=worker(),initial=advance([],workspace([item])),running=snapshot(initial[0]!);
  item.task={...item.task,state};item.activity=undefined;item.assignmentState='parked';
  const retained=advance(initial,workspace([item]),[user],new Map([[pilotSpecialistBinding(initial[0]!), 'sdk-root']]))[0]!;
  assert.equal(retained.continuity,'terminal');assert.equal(retained.activity.label,label);
  const rendered=html(retained,running),plain=rendered.replace(/<[^>]*>/g,'');
  assert.match(plain,/这是真实公开进度/);
  if(state==='completed')assert.doesNotMatch(plain,/执行结束|回复结束|接收结果/);
  else assert.ok(plain.includes(label));
  assert.doesNotMatch(rendered,/data-live-(?:motion|glow)="active"|status-text--active|data-motion="working"/);
 }
});

test('the completed-task report gap freezes the last committed public segment through late prose and missing SDK snapshots',()=>{
 const item=worker(),initial=advance([],workspace([item]))[0]!,live=snapshot(initial);
 const entry=pilotSpecialistPresentation(initial,live)!,binding=pilotSpecialistBinding(initial),previous={binding,entry};
 item.task={...item.task,state:'completed'};item.activity=undefined;item.assignmentState='parked';
 const row=advance([initial],workspace([item]),[user],new Map([[binding,'sdk-root']]))[0]!;
 assert.equal(awaitingPilotReport(row),true);
 const late=snapshot(row);late.ai!.cards[0]!.content='执行已经结束，正在整理结论。';
 const missing={...late,ai:{...late.ai!,cards:[],rootTurnId:undefined}};
 for(const current of [late,missing,undefined]){
  assert.equal(pilotSpecialistPresentation(row,current,previous),entry,'the exact retained paragraph survives each terminal transport update');
  assert.equal(entry.card?.content,'这是真实公开进度。');
 }
 const final=report(initial),delivered=advance([row],workspace([item]),[user,final],new Map([[binding,'sdk-root']]))[0]!;
 assert.equal(delivered.finalReport,final,'only the exact host report replaces the retained content');
});

test('a retained public segment cannot cross its binding, SDK root, resumed work or actual failure',()=>{
 const item=worker(),initial=advance([],workspace([item]))[0]!,live=snapshot(initial);
 const previous={binding:pilotSpecialistBinding(initial),entry:pilotSpecialistPresentation(initial,live)};
 const row:PilotSpecialistRow={...initial,worker:{...item,task:{...item.task,state:'completed'}},continuity:'terminal',observedRootTurnId:'sdk-root'};
 for(const changed of [
  {...row,projectId:'other'}, {...row,sourceMessageId:'other'}, {...row,sourceCreatedAt:'later'},
  {...row,worker:{...row.worker,id:'other'}}, {...row,worker:{...row.worker,roleId:'other'}},
  {...row,worker:{...row.worker,sessionId:'other'}}, {...row,worker:{...row.worker,task:{...row.worker.task,taskId:'other'}}},
  {...row,observedRootTurnId:'new-root'},
 ])assert.equal(pilotSpecialistPresentation(changed,undefined,previous),undefined);
 const resumed={...initial,observedRootTurnId:'sdk-root'},next=snapshot(resumed,'new-root');
 next.ai!.cards[0]!.content='下一次执行的真实进度。';
 assert.equal(pilotSpecialistPresentation(resumed,next,previous)?.card?.content,'下一次执行的真实进度。');
 for(const state of ['failed','cancelled'] as const){
  const failed={...row,worker:{...row.worker,task:{...row.worker.task,state}}};
  assert.equal(awaitingPilotReport(failed),false);
  assert.equal(pilotSpecialistPresentation(failed,undefined,previous),undefined,'failure presentation is never replaced by a retained running paragraph');
 }
});

test('a matching worker completion snapshot can freeze prose before the workspace learns that execution ended',()=>{
 const item=worker(),initial=advance([],workspace([item]))[0]!,row={...initial,observedRootTurnId:'sdk-root'},live=snapshot(row);
 const previous={binding:pilotSpecialistBinding(row),entry:pilotSpecialistPresentation(row,live)};
 const done=snapshot(row);done.superagent!.task={...done.superagent!.task,state:'completed'};done.ai!.cards[0]!.content='收尾播报';
 assert.equal(awaitingPilotReport(row,done),true);
 assert.equal(pilotSpecialistPresentation(row,done,previous),previous.entry);
 const next=snapshot(row,'new-root');next.superagent!.task={...next.superagent!.task,state:'completed'};
 assert.equal(awaitingPilotReport(row,next),false,'a different SDK invocation is not a completion signal for the old one');
 const other={...done,session:{...done.session,id:'other-session'}};
 assert.equal(awaitingPilotReport(row,other),false);
 assert.equal(pilotSpecialistPresentation(row,other,previous),undefined);
});

test('a task ending before its first SDK snapshot does not leave an unknown-root terminal duplicate',()=>{
 for(const state of ['completed','failed','cancelled'] as const){
  const item=worker(),initial=advance([],workspace([item]));
  item.task={...item.task,state};item.activity=undefined;item.assignmentState='parked';
  const terminal=advance(initial,workspace([item]));
  assert.deepEqual(terminal,[],'only an observed exact invocation can retain a terminal slot');
  assert.deepEqual(advance(terminal,workspace([item]),[user,report(initial[0]!)]),[],'the arriving report cannot invent a root observation or revive the ended slot');
  assert.deepEqual(advance(initial,workspace([item]),[user,report(initial[0]!)]),[],'a report alone is not proof of the unknown invocation');
 }
 const item=worker(),initial=advance([],workspace([item]));item.assignmentState='stopped';item.activity=undefined;
 assert.deepEqual(advance(initial,workspace([item])),[]);
});

test('a reopened conversation retains an exact failed external run instead of treating its progress as a conclusion',()=>{
 const item=worker(),failed:SuperWorker={...item,activity:undefined,assignmentState:'parked',sourceSessionId:'pilot',
  pilotSourceMessageId:user.id,task:{...item.task,state:'paused'},execution:{
   backend:{kind:'acp',agent:'claude-code'},source:'specialist_default',assignedAt:at,totalRuns:1,
   runs:[{id:'failed-run',agent:'claude-code',scope:'worker',state:'failed',dispatchPhase:'answered',createdAt:at,updatedAt:at,
    error:'执行器未完成本轮',usage:null}],
  }};
 const row=advance([],workspace([failed]))[0]!;
 assert.equal(row.sourceMessageId,user.id);
 assert.equal(row.finalReport,undefined);
 assert.equal(row.continuity,'terminal');
 const rendered=html(row,snapshot(row));
 assert.match(rendered,/data-phase="incomplete"/);
 assert.match(rendered,/执行器未完成本轮/);
 assert.doesNotMatch(rendered,/这是真实公开进度/);
 assert.deepEqual(advance([],workspace([{...failed,sourceSessionId:'other-group'}])),[]);
 const delivered={...report(row),replyToMessageId:user.id,text:'这次处理遇到错误，尚未完成。'};
 const settledRow=advance([row],workspace([failed]),[user,delivered])[0]!;
 assert.equal(settledRow.finalReport,delivered);
 const settled=html(settledRow);
 assert.match(settled,/这次处理遇到错误，尚未完成/);
 assert.doesNotMatch(settled,/执行器未完成本轮/,'the durable result replaces the temporary notice in place');
 assert.deepEqual(advance([],workspace([failed]),[user,delivered]),[],'reopen leaves the saved reply in chronological order');
});

test('gap labels preserve current approval and error feedback while remaining still',()=>{
 const item=worker(),initial=advance([],workspace([item]));item.activity=undefined;
 const row=advance(initial,workspace([item]),[user],new Map([[pilotSpecialistBinding(initial[0]!), 'sdk-root']]))[0]!,state=snapshot(row);
 for(const status of ['waiting_approval','failed'] as const){
  const rendered=html(row,{...state,ai:{...state.ai!,status,replyStatus:status,cards:[]}});
  assert.doesNotMatch(rendered,/data-live-(?:motion|glow)="active"/);
  assert.doesNotMatch(rendered,/进度暂未更新/,'an explicit current child status is more useful than an unknown refresh gap');
 }
});

test('only the exact observed SDK root hands the slot to its formal report, without stale-row flashback',()=>{
 const item=worker(),initial=advance([],workspace([item])),key=pilotSpecialistBinding(initial[0]!);
 const roots=new Map([[key,'sdk-root']]);item.activity=undefined;item.task={...item.task,state:'completed'};
 const pending=advance(initial,workspace([item]),[user,report(initial[0]!,'task-origin')],roots)[0]!;
 assert.equal(pending.observedRootTurnId,'sdk-root');assert.equal(pending.finalReport,undefined);
 assert.doesNotMatch(html(pending),/正式结果|执行结束/,'an unproven report cannot invent a public completion sentence');
 const final=report(initial[0]!);
 const delivered=advance([pending],workspace([item]),[user,final],roots)[0]!;
 assert.equal(delivered.finalReport,final,'the actual frozen report belongs to the original slot');
 const rendered=html(delivered);
 assert.match(rendered.replace(/<[^>]*>/g,''),/正式结果/);assert.doesNotMatch(rendered,/data-live-(?:motion|glow)="active"|status-text--active|data-motion="working"/);
 item.task={...item.task,state:'running'};item.activity=worker().activity;
 const stale=advance([delivered],workspace([item]),[user,final],roots)[0]!;
 assert.equal(stale.finalReport,final);assert.match(html(stale).replace(/<[^>]*>/g,''),/正式结果/,'a stale workspace thinking activity cannot flash a new empty reply');
 assert.match(html(stale,snapshot(stale)).replace(/<[^>]*>/g,''),/正式结果/,'the old SDK snapshot remains delivered');
 assert.doesNotMatch(html(stale,snapshot(stale)),/这是真实公开进度|data-live-(?:motion|glow)="active"/);
 assert.match(html(stale,snapshot(stale,'sdk-root-next')).replace(/<[^>]*>/g,''),/这是真实公开进度/,'a different exact SDK invocation supersedes the observed root');
 const next=advance([stale],workspace([item]),[user,report(initial[0]!)],new Map([[key,'sdk-root-next']]))[0]!;
 assert.equal(next.finalReport,undefined,'a new root cannot inherit the preceding final report');
 assert.match(html(next),/pilot-specialist-reply/,'the preceding report does not retire the new root');
});

test('reports for another owner or router cannot retire the retained reply',()=>{
 const item=worker(),initial=advance([],workspace([item])),row=initial[0]!,exact=report(row);
 const roots=new Map([[pilotSpecialistBinding(row),'sdk-root']]);item.activity=undefined;
 const mismatches:Message[]=[{...exact,sessionId:'other-router'},...(['workerId','sessionId','taskId','roleId'] as const).map(field=>({...exact,author:{...exact.author!,[field]:'other'}}))];
 for(const wrong of mismatches){
  const retained=advance(initial,workspace([item]),[user,wrong],roots)[0]!;
  assert.deepEqual(retained.reportedTurns,[]);assert.equal(retained.finalReport,undefined);assert.match(html(retained),/进度暂未更新/);
 }
});

test('a host-confirmed report replaces the same task slot across SDK invocations',()=>{
 const item=worker(),initial=advance([],workspace([item])),row=initial[0]!;
 const roots=new Map([[pilotSpecialistBinding(row),'sdk-root']]);
 const result={...report(row,'finish-root'),replyToMessageId:user.id,text:'正式结论。'};
 const beforeWorkspace=advance(initial,workspace([item]),[user,result],roots)[0]!;
 assert.equal(beforeWorkspace.finalReport,result,'the report stream can lead the workspace stream');
 const rendered=html(beforeWorkspace,snapshot(row));
 assert.match(rendered.replace(/<[^>]*>/g,''),/正式结论。/);
 assert.doesNotMatch(rendered,/class="specialist-reply-cursor"/);
 item.activity=undefined;item.assignmentState='parked';item.task={...item.task,state:'completed'};
 item.pilotReport={messageId:result.id,executionSettled:true};
 assert.equal(advance(initial,workspace([item]),[user,result])[0]!.finalReport,result);
 const wrongSource={...result,replyToMessageId:'another-question'};
 assert.equal(advance(initial,workspace([item]),[user,wrongSource],roots)[0]!.finalReport,undefined);
});

test('the live specialist process is hidden as the formal report first arrives',()=>{
 const row=advance([],workspace())[0]!;
 const final:Message={...report(row),author:{...row.author,rootTurnId:'sdk-root',durationMs:135000},codexActivity:[
  {kind:'text',id:'step',text:'正在核对记录。'},
  {kind:'integration',id:'call',text:'查询记录',status:'completed',at},
 ]};
 const delivered={...row,finalReport:final};
 const render=(arriveReport:boolean)=>renderToStaticMarkup(createElement(PilotSpecialistReplyView,{
  row:delivered,arriveReport,onSpecialist(){},
 }));
 for(const arrives of [true,false]){
  const html=render(arrives);
  const header=html.slice(0,html.indexOf('class="pilot-specialist-flow"'));
  assert.match(header,/class="response-author"/);
  assert.match(header,/data-inline="true".*用时 2 分钟 15 秒/s);
  assert.match(html,/aria-label="查看服务器专员的执行过程"[^>]*aria-expanded="false"[\s\S]*用时 2 分钟 15 秒[\s\S]*正式结果[\s\S]*aria-hidden="true" inert="" role="region"[\s\S]*aria-label="回复操作"/);
  assert.doesNotMatch(html,/data-placement="side"|正在核对记录。/);
 }
});

test('published stage prose keeps working motion and trims only its terminal full stop',()=>{
 const item=worker(),row=advance([],workspace([item]))[0]!;
 const live=snapshot(row),ai=live.ai!;
 const rendered=html(row,{...live,ai:{...ai,status:'completed',replyStatus:'completed',
  cards:ai.cards.map(card=>({...card,status:'completed',content:'先核对版本 1.4。正在查看样例记录。'}))}});
 assert.match(rendered,/data-motion="working"/);
 assert.match(rendered.replace(/<[^>]*>/g,''),/先核对版本 1\.4。正在查看样例记录(?!。)/);
 assert.match(rendered,/class="specialist-reply-cursor-tail">录<span class="specialist-reply-cursor" data-cursor-avatar="[a-z-]+" aria-hidden="true"/);

 const paused=renderToStaticMarkup(createElement(PilotSpecialistReplyView,{row,snapshot:live,available:false}));
 assert.doesNotMatch(paused,/class="specialist-reply-cursor"/);
});

test('Pilot uses the speaking specialist’s avatar for the cursor and removes it on delivery',()=>{
 for(const [avatar,feature] of [['rabbit','ear'],['kingfisher','plume'],['owl','eyes'],['beaver','artwork']] as const){
  const initial=advance([],workspace())[0]!;
  const row={...initial,author:{...initial.author,avatarId:avatar}};
  const live=snapshot(row);
  const rendered=html(row,live);
  assert.match(rendered,new RegExp(`class="super-role-avatar" data-role="${avatar}"`));
  assert.match(rendered,new RegExp(`class="specialist-reply-cursor" data-cursor-avatar="${avatar}" aria-hidden="true"`));
  assert.match(rendered,new RegExp(`class="specialist-cursor-${feature}"`));
  if(avatar==='beaver')assert.match(rendered,/class="specialist-cursor-artwork" data-family="otter" data-part="tail"/);
  const delivered=html({...row,finalReport:{...report(row),text:'核对已完成。'}},live);
  assert.doesNotMatch(delivered,/class="specialist-reply-cursor"/);
  assert.match(delivered,/核对已完成。/);
 }
});

test('hide a repeated joint receipt only when all copied originals are in the same user turn',()=>{
 const [a,b]=advance([],workspace([worker(),worker('db')]));
 const first={...report(a!),id:'first',replyToMessageId:user.id,text:'检查 A 完成。'};
 const second={...report(b!),id:'second',replyToMessageId:user.id,text:'检查 B 完成。',author:{...b!.author,taskId:a!.worker.task.taskId}};
 const aggregate:Message={id:'aggregate',sessionId:user.sessionId,role:'assistant',createdAt:at,
  jointReport:{taskId:a!.worker.task.taskId,reportId:'aggregate-id'},text:'「核对」的 2 位专员均已提交报告。\n\n专员甲：检查 A 完成。\n\n专员乙：检查 B 完成。'};
 assert.deepEqual([...redundantJointReports([first,second,aggregate])],['aggregate']);
 assert.equal(redundantJointReports([first,aggregate]).size,0);
 assert.equal(redundantJointReports([first,{...second,replyToMessageId:'another'},aggregate]).size,0);
 assert.equal(redundantJointReports([first,second,{...aggregate,text:'这是 Pilot 独立写的结论。'}]).size,0);
});

test('final report projection requires an observed root and a formal specialist message without guessing from text',()=>{
 const item=worker(),initial=advance([],workspace([item])),row=initial[0]!,exact=report(row),roots=new Map([[pilotSpecialistBinding(row),'sdk-root']]);
 assert.equal(advance(initial,workspace([item]),[user,exact])[0]!.finalReport,undefined,'a matching report cannot invent observation');
 const wrongReports:Message[]=[report(row,'other-root'),{...exact,role:'system'},{...exact,author:undefined},
  {...exact,author:{...exact.author!,rootTurnId:undefined}},{...exact,author:{...exact.author!,taskId:undefined}},
  {...exact,author:{...exact.author!,roleId:undefined}}];
 for(const wrong of wrongReports)assert.equal(advance(initial,workspace([item]),[user,wrong],roots)[0]!.finalReport,undefined);
 const delivered=advance(initial,workspace([item]),[user,exact],roots)[0]!;
 assert.equal(delivered.finalReport,exact);assert.deepEqual(delivered.reportedTurns,['sdk-root']);
 assert.equal(advance([delivered],workspace([item]),[user],roots)[0]!.finalReport,undefined,'removed reports are not restored from cached rows');
});

test('a final report arriving after another user message stays in its original source slot',()=>{
 const item=worker(),initial=advance([],workspace([item])),row=initial[0]!,roots=new Map([[pilotSpecialistBinding(row),'sdk-root']]);
 const later:Message={...user,id:'later-question',text:'另一个问题',createdAt:'2026-11-16T00:00:02Z'};
 const final={...report(row),createdAt:'2026-11-16T00:00:03Z'};
 item.activity=undefined;item.task={...item.task,state:'completed'};
 const delivered=advance(initial,workspace([item]),[user,later,final],roots)[0]!;
 assert.equal(delivered.sourceMessageId,user.id);assert.equal(delivered.sourceCreatedAt,user.createdAt);
 assert.equal(pilotSpecialistBinding(delivered),pilotSpecialistBinding(row));assert.equal(delivered.finalReport,final);
 assert.equal(advance([delivered],workspace([item]),[later,final],roots).length,0,'a missing original source cannot move its report into the later user turn');
});

test('an activity gap cannot expose a new SDK invocation until its Pilot source is proven again',()=>{
 const item=worker(),initial=advance([],workspace([item])),roots=new Map([[pilotSpecialistBinding(initial[0]!), 'sdk-root']]);
 item.activity=undefined;
 const retained=advance(initial,workspace([item]),[user],roots)[0]!;
 const direct=snapshot(retained,'direct-channel-root');
 assert.equal(pilotSpecialistReply(retained,direct),undefined);
 assert.doesNotMatch(html(retained,direct),/这是真实公开进度/,'same task and worker are insufficient to infer a new source');
 assert.equal(pilotSpecialistReply({...retained,observedRootTurnId:undefined},snapshot(retained)),undefined,'a previously unobserved gap cannot borrow any snapshot root');
 const prior=snapshot(retained);
 assert.equal(pilotSpecialistReply(retained,prior)?.reply?.turnId,'sdk-root');
 item.activity=worker().activity;
 const resumed=advance([retained],workspace([item]),[user],roots)[0]!;
 assert.equal(resumed.continuity,undefined);
 assert.equal(pilotSpecialistReply(resumed,direct)?.reply?.turnId,'direct-channel-root','fresh Pilot activity reestablishes the source before admitting a new root');
});

test('retention cannot cross worker, role, session, task, execution, project or source ownership',()=>{
 const initial=advance([],workspace());
 const changes:((state:SuperWorkspace)=>void)[]=[
  state=>{state.workers=[]},state=>{state.active=false},state=>{state.project.projectId='other'},state=>{state.project.routerSessionId='other'},
  state=>{state.workers[0]!.id='other'},state=>{state.workers[0]!.roleId='other'},state=>{state.workers[0]!.sessionId='other'},
  state=>{state.workers[0]!.task.taskId='other'},state=>{state.workers[0]!.task.sessionId='other'},state=>{state.workers[0]!.task.projectId='other'},
  state=>{state.workers[0]!.task.executionGoalId='other'},state=>{state.workers[0]!.task.executionGoalId=undefined},
  state=>{state.workers[0]!.parentWorkerId='parent'},state=>{state.workers[0]!.assignmentState='archived'},
  state=>{state.workers[0]!.execution={backend:{kind:'acp',agent:'codex'},source:'task_assignment',assignedAt:at,runs:[],totalRuns:0}},
 ];
 for(const change of changes){const state=workspace([{...worker(),activity:undefined}]);change(state);assert.deepEqual(advance(initial,state),[]);}
 for(const state of [null,undefined])assert.deepEqual(advance(initial,state),[]);
 assert.deepEqual(advance(initial,workspace([{...worker(),activity:undefined}]),[]),[],'a clipped or deleted source is not moved to a newer turn');
 const direct=worker();direct.activity!.sourceSessionId='specialist-channel';
 assert.deepEqual(advance(initial,workspace([direct])),[]);
 const cleared=advance(initial,null);
 assert.deepEqual(advance(cleared,workspace([{...worker(),activity:undefined}])),[],'returning after a clear cannot resurrect a slot');
});

test('a followup replaces the source binding and never borrows the preceding observed root',()=>{
 const item=worker(),initial=advance([],workspace([item])),roots=new Map([[pilotSpecialistBinding(initial[0]!), 'old-sdk-root']]);
 const followup:Message={...user,id:'followup',createdAt:'2026-11-16T00:00:01Z'};
 item.activity!.sourceMessageId=followup.id;
 const rows=advance(initial,workspace([item]),[user,followup,report(initial[0]!,'old-sdk-root')],roots);
 assert.equal(rows.length,1);assert.equal(rows[0]!.sourceMessageId,followup.id);assert.equal(rows[0]!.observedRootTurnId,undefined);assert.equal(rows[0]!.finalReport,undefined);
 item.activity=undefined;
 const dispatch:Message={id:'dispatch',sessionId:'pilot',role:'assistant',text:'',createdAt:followup.createdAt,dispatch:{id:'decision',workerId:item.id,sessionId:item.sessionId,roleId:item.roleId,roleName:item.roleName,taskId:item.task.taskId,sourceMessageId:followup.id,instruction:'继续检查',action:'followup'}};
 assert.deepEqual(advance(initial,workspace([item]),[user,followup,dispatch],roots),[],'a committed different source invalidates the previous slot during a startup gap');
});

test('an observed root cannot claim a report explicitly bound to another human input',()=>{
 const state=workspace(), initial=advance([],state), row=initial[0]!;
 const roots=new Map([[pilotSpecialistBinding(row),'sdk-root']]);
 const other={...user,id:'other-user'};
 const message={...report(row),replyToMessageId:other.id};
 assert.equal(advance(initial,state,[user,other,message],roots)[0]!.finalReport,undefined);
 assert.equal(advance(initial,state,[user,other,{...message,replyToMessageId:user.id}],roots)[0]!.finalReport?.id,message.id);
});

test('current identity metadata updates during a retained slot without preserving old role names',()=>{
 const item=worker(),initial=advance([],workspace([item]));item.activity=undefined;item.roleName='新的专员名字';
 const state=workspace([item]);state.channels=[{id:'channel',roleId:item.roleId,roleName:item.roleName,sessionId:'current-channel',projectId:'project',revision:2,createdAt:at}];
 const retained=advance(initial,state)[0]!;
 assert.equal(retained.author.name,item.roleName);assert.equal(retained.worker,item);
 assert.equal(retained.author.channelSessionId,'current-channel');
 for(const [state,label] of [['waiting_user','等待你补充信息'],['waiting_external','等待外部结果'],['paused','已暂停']] as const){
  item.task={...item.task,state};assert.equal(advance(initial,workspace([item]))[0]!.activity.label,label);
 }
});

test('specialist chronological timeline interleaves completed groups, prose, and fading running commands without step meta',()=>{
 const row=advance([],workspace())[0]!,state=snapshot(row),root=state.ai!.rootTurnId!;
 const taskId=row.worker.task.executionGoalId!,stepId='pin-resource';
 const data={source:'external_agent',external_agent:'claude-code',external_run_id:'run',taskId,root_turn_id:root};
 state.ai!.specialistSteps={source:'checklist',taskId,rootTurnId:root,steps:[
  {id:stepId,title:'确认目标资源的配置',status:'in_progress'},
 ]};
 state.ai!.cards=[{id:'run',type:'operation',at,status:'running',data:{...data,codex_activity:[
  {kind:'integration',id:'1',text:'list_assets',status:'completed',stepId,at},
  {kind:'integration',id:'2',text:'inspect_host',status:'completed',stepId,at},
  {kind:'text',id:'p1',text:'主机已找到，继续检查审计计数。'},
  {kind:'command',id:'3',text:'python3 -u /private/tmp/check.py',status:'running',stepId,at},
 ]}}];
 const running=html(row,state);
 assert.match(running,/class="ui-atrc lake-agent-trail"/);
 assert.match(running.replace(/<[^>]*>/g,''),/查找了资源.*检查了主机状态.*正在运行 python3 -u \/private\/tmp\/check\.py.*主机已找到，继续检查审计计数/s);
 assert.match(running,/data-state="running"/);
 assert.doesNotMatch(running,/data-shown|class="specialist-live-step"|specialist-live-step-meta/);
 state.ai!.cards=[{id:'run',type:'operation',at,status:'running',data:{...data,codex_activity:[
  {kind:'integration',id:'1',text:'list_assets',status:'completed',stepId,at},
  {kind:'integration',id:'2',text:'inspect_host',status:'completed',stepId,at},
  {kind:'text',id:'p1',text:'主机已找到，继续检查审计计数。'},
  {kind:'command',id:'3',text:'python3 -u /private/tmp/check.py',status:'completed',stepId,at},
 ]}}];
 const settledTool=html(row,state);
 assert.match(settledTool,/class="ui-atrc lake-agent-trail"/);
 assert.match(settledTool.replace(/<[^>]*>/g,''),/确认目标资源的配置.*查找了资源.*检查了主机状态.*运行了命令.*主机已找到，继续检查审计计数/s);
 assert.doesNotMatch(settledTool,/正在运行/);
});

test('completed checklist switches live stages cleanly to conclusion prose and settled report omits process stages',()=>{
 const row=advance([],workspace())[0]!,state=snapshot(row);
 const taskId=row.worker.task.executionGoalId!,rootTurnId=state.ai!.rootTurnId!;
 const activity:CodexActivityItem[]=[
  {kind:'text',id:'stage-1',text:'我先确认资源。'},
  {kind:'integration',id:'op-1',text:'list_assets',status:'completed',at},
  {kind:'command',id:'op-2',text:'uptime',status:'completed',at},
  {kind:'text',id:'stage-3',text:'主机目前正常。'},
 ];
 state.ai!.cards=[{id:'run',type:'operation',at,status:'running',data:{source:'external_agent',external_agent:'claude-code',
  external_run_id:'run',taskId,root_turn_id:rootTurnId,codex_activity:activity}}];
 state.ai!.specialistReplyPhase={taskId,rootTurnId,phase:'writing'};
 state.ai!.specialistSteps={source:'checklist',taskId,rootTurnId,steps:[{id:'check',title:'核对主机',status:'completed'}]};
 const concluding=html(row,state);
 assert.match(concluding,/class="ui-atrc lake-agent-trail"/);
 assert.match(concluding.replace(/<[^>]*>/g,''),/我先确认资源.*正在整理并汇总结论…/s);
 assert.doesNotMatch(concluding,/主机目前正常|codex-group-toggle/);
 const final={...report(row,rootTurnId),text:'这次检查还没完成，已暂停。\n\n主机目前正常，容器全部在线。',
  author:{...row.author,rootTurnId,durationMs:42000},codexActivity:activity};
 const settled=html({...row,finalReport:final},state);
 assert.match(settled,/aria-expanded="false".*用时 42 秒.*这次检查还没完成，已暂停.*主机目前正常，容器全部在线/s);
 assert.doesNotMatch(settled,/我先确认资源|codex-group-toggle|class="specialist-reply-cursor"|lake-concise-pending/);
});

test('awaiting formal report retains trailing completed grey stage until the settled conclusion replaces it',()=>{
 const base=advance([],workspace())[0]!;
 const row:PilotSpecialistRow={...base,observedRootTurnId:snapshot(base).ai!.rootTurnId,continuity:'terminal',
  worker:{...base.worker,task:{...base.worker.task,state:'completed'}}};
 const state=snapshot(row);
 const taskId=row.worker.task.executionGoalId!,rootTurnId=state.ai!.rootTurnId!;
 const activity:CodexActivityItem[]=[
  {kind:'text',id:'stage-1',text:'主机层与审计计数已经采集完成。现在核对 PostgreSQL 探针报错和业务可用性'},
  {kind:'command',id:'op-last',text:'docker ps --format "{{.Names}}"',status:'completed',at},
 ];
 state.superagent!.task.state='completed';
 state.ai!.cards=[{id:'run',type:'operation',at,status:'completed',data:{source:'external_agent',external_agent:'claude-code',
  external_run_id:'run',taskId,root_turn_id:rootTurnId,codex_activity:activity}}];
 state.ai!.specialistReplyPhase={taskId,rootTurnId,phase:'working'};
 state.ai!.specialistSteps={source:'checklist',taskId,rootTurnId,steps:[{id:'check',title:'核对业务可用性',status:'completed'}]};
 const awaiting=html(row,state);
 assert.ok(awaiting.includes('class="ui-ansc lake-ai-answer"'));
 assert.match(awaiting,/class="ui-atrc lake-agent-trail"/);
 assert.match(awaiting.replace(/<[^>]*>/g,''),/核对业务可用性.*运行了命令.*主机层与审计计数已经采集完成/s);

 const final={...report(row,rootTurnId),text:'复测完成：主机和业务均正常。',
  author:{...row.author,rootTurnId,durationMs:18000},codexActivity:activity};
 const settled=html({...row,finalReport:final},state);
 assert.ok(settled.includes('class="ui-ansc lake-ai-answer"'));
 assert.match(settled,/复测完成：主机和业务均正常/);
 assert.doesNotMatch(settled,/codex-group-toggle|ui-atrc lake-agent-trail/);
});
