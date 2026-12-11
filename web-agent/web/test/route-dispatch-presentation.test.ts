import {visibleConversationMarkup} from './conversationMarkup';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {AICard,SessionSnapshot} from '../../shared/contracts';
import {AITranscript} from '../src/AIPanel';
import {pilotHandoffInterimIds,recoveredRouteFailures} from '../src/routeDispatchPresentation';
import {orderedTranscript} from '../src/timeline';
import {ToolStep} from '../src/ThinkingTimeline';
import {RoutingRecoveryContext,TurnExecutionDetails} from '../src/TurnExecutionDetails';
import {confirmsDispatch,routingCall} from '../../shared/route-dispatch';

const at=(n:number)=>`2026-11-06T02:00:${String(n).padStart(2,'0')}Z`;
const receipt=(event='event',part='host')=>({eventId:event,partKey:part,action:'create',workerId:'worker',taskId:'task',dispatch:{state:'queued',unresolvedOperations:0}});
const route=(id:string,status:string,n:number,event='event',part='host'):AICard=>({id,type:'operation',title:'route_work',status,at:at(n),data:{arguments:{event_id:event,part_key:part,action:'create'}},content:status==='failed'?'Original routing error':JSON.stringify(receipt(event,part))});
function render(cards:AICard[],nextUser=false){
 const messages=[{id:'user',sessionId:'pilot',role:'user',text:'检查服务器',createdAt:at(0)},...(nextUser?[{id:'next-user',sessionId:'pilot',role:'user',text:'下一次检查',createdAt:at(3)}]:[])];
 const snapshot={session:{id:'pilot'},messages,resources:[],actions:[],ai:{session:'pilot',status:'completed',cardsOffset:0,cards}} as SessionSnapshot;
 return renderToStaticMarkup(createElement(AITranscript,{snapshot,assistantIdentity:{name:'Pilot',pilot:true}}));
}
const notices=(html:string)=>[...html.matchAll(/class="execution-detail-note">([^<]*)</g)].map(match=>match[1]);

test('a followup handoff can explicitly create an independent readonly recheck for that exact source',()=>{
 const card={...route('recheck','completed',1),data:{arguments:{event_id:'event',part_key:'host',action:'followup',task_id:'source',role_id:'role'}}};
 const result={...receipt(),action:'create',taskId:'fresh',recoveryOfTaskId:'source',assignments:[{executionId:'fresh',workerId:'new-worker',sessionId:'new-session',roleId:'role',dispatch:{state:'queued',unresolvedOperations:0}}],handoff:{recorded:true}};
 const call=routingCall(card)!;
 assert.equal(confirmsDispatch({...card,content:JSON.stringify(result)},call),true);
 for(const changed of [{...result,recoveryOfTaskId:'other'},{...result,taskId:'source'},{...result,assignments:[{...result.assignments[0],executionId:'other'}]},
  {...result,assignments:[{...result.assignments[0],roleId:'other'}]},{...result,assignments:[{...result.assignments[0],dispatch:{state:'queued',unresolvedOperations:1}}]}])
  assert.equal(confirmsDispatch({...card,content:JSON.stringify(changed)},call),false);
});

test('only a later successful route for the exact admitted event and part recovers a prior routing failure',()=>{
 const failed=route('failed','failed',1),success=route('success','completed',2);
 const original=JSON.stringify([failed,success]);
 for(const status of ['completed','succeeded','success'])assert.deepEqual([...recoveredRouteFailures([failed,{...success,status}])],['failed']);
 assert.deepEqual([...recoveredRouteFailures([success,failed])],[],'a new error cannot borrow an earlier success');
 for(const later of [route('other-event','completed',2,'other'),route('other-part','completed',2,'event','other'),{...success,title:'inspect_host'},route('running','running',2),route('failed-again','failed',2)])assert.deepEqual([...recoveredRouteFailures([failed,later])],[]);
 assert.deepEqual([...recoveredRouteFailures([{...failed,title:'inspect_host'},success])],[],'real host failures never inherit routing recovery');
 assert.equal(JSON.stringify([failed,success]),original);
});

test('missing, malformed and ambiguous routing keys remain failures while exact JSON arguments are supported',()=>{
 const failed=route('failed','failed',1),success=route('success','completed',2);
 for(const args of [undefined,'broken-json',[],{}, {event_id:'event'}, {part_key:'host'}, {event_id:' ',part_key:'host'}, {event_id:'event',part_key:2}]){
  assert.equal(recoveredRouteFailures([{...failed,data:{arguments:args}},success]).size,0);
  assert.equal(recoveredRouteFailures([failed,{...success,data:{arguments:args}}]).size,0);
 }
 const json={...success,data:{arguments:JSON.stringify({event_id:'event',part_key:'host',action:'create'})}};
 assert.ok(recoveredRouteFailures([failed,json]).has('failed'));
 assert.equal(recoveredRouteFailures([route('space','failed',1,' event'),success]).size,0,'identity is exact, not trimmed or inferred');
});

test('recovery requires an actual host dispatch receipt, not a successful conversation decision or blocked handoff',()=>{
 const failed=route('failed','failed',1),success=route('success','completed',2);
 for(const result of [undefined,'not-json',{}, {...receipt(),eventId:'other'}, {...receipt(),partKey:'other'}, {...receipt(),workerId:''}, {...receipt(),taskId:''},
  {...receipt(),dispatch:undefined}, {...receipt(),dispatch:{state:'recorded'}}, {...receipt(),dispatch:{state:'needs_input'},handoff:{recorded:true}},
  {...receipt(),dispatch:{state:'limit_reached'},handoff:{recorded:true}}, {...receipt(),dispatch:{state:'queued',unresolvedOperations:1}}, {...receipt(),dispatch:{state:'running',unresolvedOperations:true}}]){
  assert.equal(recoveredRouteFailures([failed,{...success,content:typeof result==='string'?result:JSON.stringify(result)}]).size,0,JSON.stringify(result));
 }
 for(const action of ['respond','ask','context_only','stop']){
  const other={...success,data:{arguments:{event_id:'event',part_key:'host',action}},content:JSON.stringify({...receipt(),action,handoff:{recorded:true}})};
  assert.equal(recoveredRouteFailures([failed,other]).size,0,action);
 }
 assert.ok(recoveredRouteFailures([failed,{...success,content:JSON.stringify({...receipt(),dispatch:undefined,handoff:{recorded:true}})}]).has('failed'));
 assert.ok(recoveredRouteFailures([failed,{...success,content:JSON.stringify({...receipt(),dispatch:{state:'running'}})}]).has('failed'));
 assert.ok(recoveredRouteFailures([failed,{...success,content:JSON.stringify({...receipt(),dispatch:{state:'running',unresolvedOperations:false}})}]).has('failed'));
 const followup={...success,data:{arguments:{event_id:'event',part_key:'host',action:'followup'}},content:JSON.stringify({...receipt(),action:'followup'})};
 assert.ok(recoveredRouteFailures([{...failed,data:followup.data},followup]).has('failed'));
});

test('folded execution details keep recovery and actual failures without changing the source',()=>{
 const cards=[route('failed','failed',1),route('success','completed',2)];
 const before=JSON.stringify(cards),html=render(cards);
 assert.deepEqual(notices(html),['1 项派单重试后已恢复']);
 assert.ok(html.includes('data-conversation-entry="failed"')&&html.includes('重试后已恢复'),'the original failed row remains in execution details');
 const host={...route('host','failed',4),title:'inspect_host'};
 assert.deepEqual(notices(render([...cards,host])),['1 项派单重试后已恢复 · 1 项失败']);
 const other=route('other','failed',4,'other-event');
 assert.deepEqual(notices(render([...cards,other])),['1 项派单重试后已恢复 · 1 项失败']);
 assert.deepEqual(notices(render([cards[0]!,{...cards[1]!,at:at(4)}],true)),['1 项失败'],'recovery cannot cross user turns');
 assert.equal(JSON.stringify(cards),before,'presentation must preserve the persisted failure status and body');
});

test('recovered routing cannot remain the latest failed operation while the model continues thinking',()=>{
 const cards=[route('failed','failed',1),route('success','completed',2)];
 const renderState=(records:AICard[])=>renderToStaticMarkup(createElement(TurnExecutionDetails,{cards:records,view:{session:'pilot',status:'running',cards:records,turnStartedAt:at(0)} as SessionSnapshot['ai'],latestUserAt:at(0),details:[createElement('span',{key:'audit'},'original audit retained')]}));
 const html=renderState(cards);
 assert.match(html,/正在思考/);assert.ok(!html.includes('turn-current-step'));
 assert.ok(html.includes('original audit retained'));
 assert.ok(renderState([cards[0]!]).includes('turn-current-step'),'unrecovered routing failures still require attention');
 assert.ok(renderState([...cards,{...route('host','failed',3),title:'inspect_host'}]).includes('turn-current-step'),'real operation failures are never cleared by routing recovery');
});

const bound=(card:AICard,root='root'):AICard=>({...card,data:{...card.data as object,root_turn_id:root}});
const prose=(id:string,n:number,content:string,status='completed')=>bound({id,type:'message',status,content,at:at(n)});
const handoff=()=>[prose('before',1,'我安排重新检查运行时长。'),bound(route('dispatch','completed',2)),prose('after',3,'已安排重新检查运行时长。')];
function handoffSnapshot(cards:AICard[],status='completed'):SessionSnapshot {
 return {session:{id:'pilot',workspaceRole:'router'},messages:[{id:'user',sessionId:'pilot',role:'user',text:'再查一下',createdAt:at(0)}],resources:[],actions:[],ai:{session:'pilot',status,cardsOffset:0,cards}} as SessionSnapshot;
}
const interim=(cards:AICard[])=>pilotHandoffInterimIds(orderedTranscript(handoffSnapshot(cards),cards,0));
function handoffHTML(snapshot:SessionSnapshot,pilot=true){return renderToStaticMarkup(createElement(AITranscript,{snapshot,assistantIdentity:{name:pilot?'Pilot':'普通助手',pilot}}))}
const mainReply=visibleConversationMarkup;

test('confirmed pure delegation retires the preamble only after a real reply, retaining its original audit and reply identity',()=>{
 for(const status of ['running','completed']){
  const cards=handoff();cards[2]={...cards[2]!,status};
  const original=JSON.stringify(cards),html=handoffHTML(handoffSnapshot(cards,status)),main=mainReply(html);
  assert.deepEqual([...interim(cards)],['before']);
  assert.ok(!main.includes('我安排重新检查运行时长。'));
  assert.ok(main.includes('已安排重新检查运行时长。'));
  assert.doesNotMatch(main,/<strong>Pilot<\/strong>/);
  assert.ok(!main.includes('is-reply-continuation'),'a retired preamble cannot suppress the actual reply identity');
  assert.ok(html.includes('我安排重新检查运行时长。')&&html.includes('data-conversation-entry="dispatch"'),'original preamble and receipt remain inspectable');
  assert.equal(JSON.stringify(cards),original);
 }
 const pending=handoff().slice(0,2);
 assert.equal(interim(pending).size,0,'confirmation cannot be invented');
 assert.ok(mainReply(handoffHTML(handoffSnapshot(pending,'running'))).includes('我安排重新检查运行时长。'));
 assert.equal(interim([...pending,prose('empty',3,'','running')]).size,0);
});

test('handoff projection preserves business findings, restrictions, ambiguous binding and unrelated rounds',()=>{
 const base=handoff(),dispatch=base[1]!;
 for(const operation of [
  {...dispatch,status:'running'}, {...dispatch,status:'failed'}, {...dispatch,status:'pending'}, {...dispatch,status:'unknown'},
  {...dispatch,content:'{}'}, {...dispatch,content:JSON.stringify({...receipt(),eventId:'different'})},
  {...dispatch,content:JSON.stringify({...receipt(),dispatch:{state:'needs_input'},handoff:{recorded:true}})},
  {...dispatch,content:JSON.stringify({...receipt(),dispatch:{state:'queued',unresolvedOperations:1}})},
  {...dispatch,data:{arguments:{event_id:'event',part_key:'host',action:'create'}}},
 ])assert.equal(interim([base[0]!,operation,base[2]!]).size,0,JSON.stringify(operation));
 for(const title of ['Bash','inspect_host','read_super_object','read_tool_result','unknown_tool']){
  const business=bound({id:'business',type:'operation',title,status:'completed',at:at(2)});
  assert.equal(interim([base[0]!,business,dispatch,base[2]!]).size,0,title);
 }
 assert.equal(interim([base[0]!,dispatch,bound(base[2]!,'another-root')]).size,0);
 assert.equal(interim([bound(base[0]!,'another-root'),dispatch,base[2]!]).size,0);
 assert.equal(interim([...base,bound({id:'error',type:'error',status:'failed',content:'模型连接失败',at:at(4)})]).size,0);
 const entries=orderedTranscript(handoffSnapshot(base),base,0);
 assert.equal(pilotHandoffInterimIds(entries.filter(entry=>!entry.message)).size,0,'clipped history has no complete user boundary');
 assert.equal(pilotHandoffInterimIds([...entries,{id:'question',at:at(4),action:{} as NonNullable<typeof entries[number]['action']>}]).size,0);
 const next={id:'next',at:at(2),message:{id:'next',sessionId:'pilot',role:'user',text:'另一项',createdAt:at(2)}};
 assert.equal(pilotHandoffInterimIds([...entries,next]).size,0,'never cross independent user turns');
});

test('independent assignments share one final confirmation without combining later role reports or distinct findings',()=>{
 const cards=[prose('before',1,'我安排两项检查。'),bound(route('one','completed',2)),prose('middle',3,'第一项已安排，继续第二项。'),bound(route('two','completed',4,'event','second')),prose('after',5,'两项检查已分别安排。'),prose('finding',6,'上次记录仅用于历史参考。')];
 const original=JSON.stringify(cards);
 assert.deepEqual([...interim(cards)],['before','middle']);
 const snapshot=handoffSnapshot(cards);
 snapshot.messages.push({id:'report',sessionId:'pilot',role:'assistant',text:'服务器检查的实际结果。',createdAt:at(7),author:{roleId:'ops',workerId:'worker',name:'运维专员'} as NonNullable<SessionSnapshot['messages'][number]['author']>});
 const html=mainReply(handoffHTML(snapshot));
 assert.ok(html.includes('两项检查已分别安排。')&&html.includes('上次记录仅用于历史参考。')&&html.includes('服务器检查的实际结果。'));
 assert.ok(html.includes('运维专员')&&html.includes('is-role-break'));
 assert.equal(JSON.stringify(cards),original);
 const reportBeforeFinal={id:'report',at:at(2),message:snapshot.messages[1]!};
 assert.equal(pilotHandoffInterimIds([orderedTranscript(snapshot,cards,0)[0]!,{id:'before',at:at(1),card:cards[0]},reportBeforeFinal,...cards.slice(1).map(card=>({id:card.id,at:card.at,card}))]).size,1,'a role boundary protects the earlier packet while a later independent preamble can still retire');
});

test('ordinary tool replies also retire narration, while clipped pages and pending controls retain context',()=>{
 const snapshot=handoffSnapshot(handoff());
 assert.ok(!mainReply(handoffHTML(snapshot,false)).includes('我安排重新检查运行时长。'));
 assert.ok(handoffHTML(snapshot,false).includes('我安排重新检查运行时长。'));
 snapshot.ai!.cardsOffset=1;
 assert.ok(mainReply(handoffHTML(snapshot)).includes('我安排重新检查运行时长。'));
 snapshot.ai!.cardsOffset=0;snapshot.ai!.question={} as NonNullable<NonNullable<SessionSnapshot['ai']>['question']>;
 assert.ok(mainReply(handoffHTML(snapshot)).includes('我安排重新检查运行时长。'));
});

test('HTTP-inserted dispatch forwarding bridges only its exact successful receipt and source user',()=>{
 const cards=handoff();cards[1]={...cards[1]!,content:JSON.stringify({...receipt(),id:'receipt'})};
 const snapshot=handoffSnapshot(cards);
 const dispatch={id:'receipt',sourceMessageId:'user',workerId:'worker',sessionId:'worker-session',taskId:'task',roleId:'ops',roleName:'运维专员',instruction:'重新检查运行时长',action:'create'} as const;
 snapshot.messages.push({id:'forward',sessionId:'pilot',role:'assistant',text:'内部转发',createdAt:at(2),dispatch});
 snapshot.ai!.cardsOffset=122;
 // A clipped earlier turn must not disable folding a later complete turn.
 snapshot.messages.unshift({id:'earlier',sessionId:'pilot',role:'user',text:'前一轮',createdAt:'2026-11-05T00:00:00Z'});
 cards.unshift(bound({id:'earlier-card',type:'message',status:'completed',content:'前一轮的回复',at:'2026-11-05T00:01:00Z'},'earlier-root'));
 const html=handoffHTML(snapshot),main=mainReply(html);
 assert.ok(!main.includes('我安排重新检查运行时长。')&&!html.includes('内部转发'));
 assert.ok(!main.includes('已安排重新检查运行时长。')&&html.includes('已安排重新检查运行时长。')&&html.includes('我安排重新检查运行时长。'));
 const entries=orderedTranscript(snapshot,cards,0).filter(entry=>entry.id!=='earlier');
 assert.deepEqual([...pilotHandoffInterimIds(entries)],['before']);
 for(const changed of [{id:'other'},{sourceMessageId:'other'},{workerId:'other'},{taskId:'other'},{action:'followup'}]){
  const altered=entries.map(entry=>entry.id==='forward'?{...entry,message:{...entry.message!,dispatch:{...dispatch,...changed}}}:entry);
  assert.equal(pilotHandoffInterimIds(altered).size,0,JSON.stringify(changed));
 }
});

test('a confirmed dispatch owns the turn before its acknowledgement arrives',()=>{
 const routing=bound({...route('dispatch','completed',2),content:JSON.stringify({...receipt(),id:'receipt'})});
 const earlierOperation=bound({id:'old-tool',type:'operation',title:'inspect_host',status:'running',at:at(1)},'earlier-root');
 const snapshot=handoffSnapshot([earlierOperation,routing],'running');
 snapshot.ai={...snapshot.ai!,rootTurnId:'root',sourceMessageIds:['user'],turnStartedAt:at(0)};
 const dispatch={id:'receipt',sourceMessageId:'user',workerId:'worker',sessionId:'worker-session',taskId:'task',roleId:'ops',roleName:'运维专员',instruction:'重新检查运行时长',action:'create'} as const;
 const forward={id:'forward',sessionId:'pilot',role:'assistant' as const,text:'内部转发',createdAt:at(2),dispatch};
 snapshot.messages.push(forward);
 assert.doesNotMatch(mainReply(handoffHTML(snapshot)),/turn-status is-live|正在执行工具/);
 snapshot.ai.status='completed';snapshot.ai.turnFinishedAt=at(3);snapshot.pilotWorkPending=true;
 assert.doesNotMatch(mainReply(handoffHTML(snapshot)),/class="reply-execution"/,'waiting for the roster adds no interim duration row');

 snapshot.ai.status='waiting_approval';
 assert.match(mainReply(handoffHTML(snapshot)),/等待确认/);
 snapshot.ai.status='running';
 snapshot.ai.rootTurnId='earlier-root';
 assert.match(mainReply(handoffHTML(snapshot)),/正在执行工具…/,'another root retains its own live status');
});

test('a stopped pure followup with unresolved specialist operations keeps the dispatch records with the request',()=>{
 const assignment={workerId:'worker',roleId:'ops',sessionId:'worker-session',dispatch:{state:'queued',unresolvedOperations:true}};
 const result={...receipt(),...assignment,id:'receipt',action:'followup',assignments:[assignment],handoff:{recorded:true}};
 const routing=bound({...route('dispatch','completed',2),content:JSON.stringify(result),
  data:{source_message_id:'user',arguments:{event_id:'event',part_key:'host',action:'followup',task_id:'task',role_id:'ops'}}});
 assert.equal(confirmsDispatch(routing,routingCall(routing)!),false,'a recorded handoff does not resolve previously started operations');
 const thinking=bound({id:'thinking',type:'thinking',status:'cancelled',at:at(3),content:'已记录的内部思考'});
 const snapshot=handoffSnapshot([routing,thinking],'cancelled');
 snapshot.ai={...snapshot.ai!,rootTurnId:'root',sourceMessageIds:['user'],turnStartedAt:at(0),turnFinishedAt:at(7)};
 snapshot.replyTimings=[{messageId:'user',startedAt:at(0),finishedAt:at(7),status:'cancelled'}];
 const dispatch={id:'receipt',sourceMessageId:'user',workerId:'worker',sessionId:'worker-session',taskId:'task',roleId:'ops',roleName:'运维专员',instruction:'重新检查运行时长',action:'followup'} as const;
 const forward={id:'forward',sessionId:'pilot',role:'assistant' as const,text:'内部转发',createdAt:at(2),dispatch};
 const report={id:'report',sessionId:'pilot',role:'assistant' as const,text:'已停止这次工作。',createdAt:at(8),
  author:{kind:'specialist' as const,name:'运维专员',workerId:'worker',roleId:'ops',sessionId:'worker-session',taskId:'task'}};
 snapshot.messages.push(forward,report);

 for(const reply of [undefined,report,{...report,replyToMessageId:'user'}]){
  snapshot.messages=[snapshot.messages[0]!,forward,...(reply?[reply]:[])];
  const html=handoffHTML(snapshot),visible=mainReply(html);
  assert.doesNotMatch(visible,/<strong>Pilot<\/strong>|用时 7 秒|>已停止<\/span>/);
  if(reply)assert.match(visible,/<strong>运维专员<\/strong>[\s\S]*已停止这次工作。/);
  const controls=html.match(/aria-label="查看派单记录"[^>]*aria-controls="([^"]+)"[^>]*aria-expanded="false"/);
  assert.ok(controls, 'the exact request can open its own routing details');
  assert.ok(html.includes(`id="${controls[1]}" class="turn-execution-details" aria-hidden="true"`));
  assert.match(html,/用时 7 秒[\s\S]*data-conversation-entry="dispatch"/);
 }

 snapshot.messages=[snapshot.messages[0]!,{...forward,dispatch:{...dispatch,id:'different-receipt'}},report];
 assert.match(mainReply(handoffHTML(snapshot)),/用时 7 秒/);

 snapshot.messages=[snapshot.messages[0]!,forward,report];
 for(const changed of [{...result,handoff:undefined},{...result,eventId:'other-event'},
  {...result,assignments:[{...assignment,dispatch:{state:'needs_input',unresolvedOperations:true}}]}]){
  snapshot.ai.cards=[{...routing,content:JSON.stringify(changed)},thinking];
  assert.match(mainReply(handoffHTML(snapshot)),/用时 7 秒/);
  assert.doesNotMatch(handoffHTML(snapshot),/aria-label="查看派单记录"/);
 }

 snapshot.ai.cards=[routing,prose('partial',4,'上次检查还有一项未结束。')];
 assert.doesNotMatch(mainReply(handoffHTML(snapshot)),/<strong>Pilot<\/strong>|上次检查还有一项未结束。/);
 assert.ok(handoffHTML(snapshot).includes('上次检查还有一项未结束。'));
});

test('joint handoff folds only with all requested members and each exact forwarded session',()=>{
 const cards=handoff(),members=['a','b'].map(roleId=>({roleId,workerId:'w'+roleId,sessionId:'s'+roleId,dispatch:{state:'queued'}}));
 const call={event_id:'event',part_key:'host',action:'assign',task_id:'shared',role_ids:['b','a']};
 const result={eventId:'event',partKey:'host',action:'assign',id:'decision',taskId:'shared',assignments:members,handoff:{recorded:true}};
 cards[1]=bound({...cards[1]!,data:{arguments:call},content:JSON.stringify(result)});
 const entries=orderedTranscript(handoffSnapshot(cards),cards,0);
 const before=entries.slice(0,-1),final=entries.at(-1)!;
 const forwards=members.map(member=>({id:'f'+member.roleId,at:at(2),message:{id:'f'+member.roleId,role:'assistant',text:'',sessionId:'pilot',createdAt:at(2),dispatch:{
  ...member,id:'decision',sourceMessageId:'user',roleName:member.roleId,instruction:'检查',action:'create' as const,taskId:'shared',
 }}}));
 const folded=(extra:typeof forwards)=>pilotHandoffInterimIds([...before,...extra,final]).has('before');
 assert.ok(folded(forwards));
 assert.ok(!folded([forwards[0]!,{...forwards[1]!,message:{...forwards[1]!.message,dispatch:{...forwards[1]!.message.dispatch,sessionId:'sa'}}}]));
 for(const assignments of [[members[0]],[members[0],members[0]],[members[0],{...members[1],dispatch:{state:'needs_input'}}]]){
  assert.equal(interim([cards[0]!,{...cards[1]!,content:JSON.stringify({...result,assignments})},cards[2]!]).size,0);
 }
 const failed=bound({...cards[1]!,id:'earlier',status:'failed',data:{arguments:{...call,role_ids:['a']}}});
 assert.equal(recoveredRouteFailures([failed,cards[1]!]).size,0);
});

test('a finished Ops handoff archives the pre-check narration through the exact joint forwarding records',()=>{
 const members=['host','database'].map(id=>({roleId:`role-${id}`,workerId:`worker-${id}`,sessionId:`session-${id}`,dispatch:{state:'queued'}}));
 const preface='我先核对上一次的检查记录。',acknowledgement='已安排两位专员重新检查。';
 const cards=[prose('before',1,preface),bound({id:'history',type:'operation',title:'read_super_object',status:'completed',at:at(2),content:'原检查记录'}),
  bound({...route('dispatch','completed',3),content:JSON.stringify({...receipt(),id:'receipt',assignments:members})}),prose('after',5,acknowledgement)];
 const snapshot=handoffSnapshot(cards);
 for(const [index,member] of members.entries()){
  const {roleId,workerId,sessionId}=member,roleName=index===0?'运维专员':'数据库专员';
  snapshot.messages.push({id:`forward-${index}`,sessionId:'pilot',role:'assistant',text:'内部分派记录',createdAt:at(4),
   dispatch:{id:'receipt',sourceMessageId:'user',workerId,roleId,sessionId,taskId:'task',roleName,channelSessionId:`channel-${index}`,instruction:'核对样例',action:'create'}});
  snapshot.messages.push({id:`report-${index}`,sessionId:'pilot',role:'assistant',text:`样例 ${index+1} 已核对。`,createdAt:at(6+index),replyToMessageId:'user',
   author:{kind:'specialist',name:roleName,roleId,workerId,sessionId,taskId:'task'}});
 }
 const original=JSON.stringify(snapshot),html=handoffHTML(snapshot);
 assert.doesNotMatch(mainReply(html),new RegExp(acknowledgement));
 assert.doesNotMatch(mainReply(html),new RegExp(preface));
 assert.match(html,/data-conversation-entry="before" class="turn-process-prose/);
 assert.match(html,new RegExp(`class="turn-process-prose[^>]*>[\\s\\S]*${acknowledgement}`));
 assert.match(mainReply(html),/data-unified-stage="settled"/);
 assert.doesNotMatch(mainReply(html),/2 份专员报告|查看 2 位专员的执行过程/);
 assert.match(mainReply(html),/<button[^>]*class="chat-group-avatar-chip"[^>]*aria-expanded="false"[^>]*aria-controls="[^"]+-preview"/);
 assert.match(mainReply(html).replace(/<[^>]*>/g,''),/样例 1 已核对。[\s\S]*样例 2 已核对。/);
 assert.equal(JSON.stringify(snapshot),original);
 assert.doesNotMatch(mainReply(handoffHTML({...snapshot,ai:{...snapshot.ai!,status:'running'}})),new RegExp(`${preface}|${acknowledgement}`));
 assert.match(mainReply(handoffHTML({...snapshot,ai:{...snapshot.ai!,cards:[cards[0]!,cards[1]!,{...cards[2]!,status:'running'}]}})),new RegExp(preface));
 const foreign={...snapshot,messages:snapshot.messages.map(message=>message.dispatch?{...message,dispatch:{...message.dispatch,workerId:'another-worker'}}:message)};
 assert.match(mainReply(handoffHTML(foreign)),new RegExp(preface));
 assert.match(mainReply(handoffHTML(foreign)),new RegExp(acknowledgement));
 const summarized:SessionSnapshot={...snapshot,messages:[...snapshot.messages,
  {id:'next-question',sessionId:'pilot',role:'user',text:'另一项检查',createdAt:at(8)},
  {id:'joint-conclusion',sessionId:'pilot',role:'assistant',text:'两个样例均完成核对。',createdAt:at(10),replyToMessageId:'user',
   jointReport:{taskId:'task',reportId:'result',kind:'summary'}}]};
 const result=handoffHTML(summarized),main=mainReply(result);
 assert.match(main,/data-conversation-entry="joint-conclusion"[^>]+>[\s\S]*两个样例均完成核对。/);
 assert.doesNotMatch(main,new RegExp(acknowledgement));
 assert.equal((result.match(/两个样例均完成核对。/g)??[]).length,1);
 assert.ok(result.indexOf('两个样例均完成核对。')<result.indexOf('另一项检查'));
 const reports=main.match(/<button[^>]*class="chat-group-avatar-chip"[^>]*aria-expanded="false"[^>]*aria-controls="([^"]+)"/);
 assert.ok(reports);
 assert.ok(result.includes(`<div id="${reports[1]}"`));
 assert.doesNotMatch(main,/2 份专员报告|查看 2 位专员的执行过程/);
 assert.ok(result.includes(acknowledgement));
});


test('corrected recipient recovery requires the host proof and matching later receipt in the same root and request',()=>{
 const failed=bound({...route('typo','failed',1),content:'记录不存在',data:{arguments:{event_id:'event',part_key:'host',action:'create',role_id:'mistyped',title:'检查',quote:'检查服务器',resource_ids:['host']},routingRecovery:{kind:'corrected_missing_specialist',recoveredBy:'corrected'}}});
 const success=bound({...route('corrected','completed',2),data:{arguments:{...(failed.data as any).arguments,role_id:'ops'}},content:JSON.stringify({...receipt(),roleId:'ops'})});
 assert.deepEqual([...recoveredRouteFailures([failed,success])],['typo']);
 const html=render([failed,success]);assert.deepEqual(notices(html),['1 项派单重试后已恢复']);
 const detail=renderToStaticMarkup(createElement(RoutingRecoveryContext.Provider,{value:recoveredRouteFailures([failed,success])},createElement(ToolStep,{card:failed})));
 assert.ok(detail.includes('首次失败 · 重试后已恢复'));assert.ok(!detail.includes('step-failed'));assert.ok(detail.includes('step-recovered'));
 assert.ok(renderToStaticMarkup(createElement(ToolStep,{card:failed})).includes('step-failed'));
 for(const data of [{...(failed.data as any),routingRecovery:undefined},{...(failed.data as any),routingRecovery:{kind:'corrected_missing_specialist',recoveredBy:'absent'}}])
  assert.equal(recoveredRouteFailures([{...failed,data},success]).size,0);
 for(const change of [{title:'other'},{quote:'other'},{resource_ids:['different']},{role_instructions:[{role_id:'ops',instruction:'other'}]}]){
  const changed={...success,data:{...(success.data as any),arguments:{...(success.data as any).arguments,...change}}};
  assert.equal(recoveredRouteFailures([failed,changed]).size,0);
 }
 assert.equal(recoveredRouteFailures([failed,bound(success,'other-root')]).size,0);
 assert.equal(recoveredRouteFailures([failed,{...success,content:JSON.stringify({...receipt(),roleId:'other'})}]).size,0);
 assert.equal(recoveredRouteFailures([failed,{...success,content:JSON.stringify({...receipt(),roleId:'ops',dispatch:{state:'needs_input'}})}]).size,0);
 assert.equal(recoveredRouteFailures([success,failed]).size,0);
 assert.deepEqual(notices(render([failed,{...success,at:at(4)}],true)),['1 项失败']);
});

test('unchanged recipients cannot recover changed scope, instructions, deliverable or SDK root',()=>{
 const failed=bound(route('failed','failed',1)),success=bound(route('success','completed',2));
 for(const change of [{title:'other'},{resource_ids:['other']},{quote:'other'},{role_instructions:[{role_id:'ops',instruction:'other'}]}])
  assert.equal(recoveredRouteFailures([failed,{...success,data:{...(success.data as any),arguments:{...(success.data as any).arguments,...change}}}]).size,0);
 assert.equal(recoveredRouteFailures([failed,bound(success,'other-root')]).size,0);
});

test('a host-confirmed stale resource selection retry is recovered without rewriting the original failure',()=>{
 const args={event_id:'event',part_key:'host',action:'create',role_id:'ops',predecessor_task_id:'previous',title:'复查主机',quote:'再查一下'};
 const failed=bound({...route('stale-selection','failed',1),content:"resource_ids must be a nonempty subset of this human event's selected resource IDs",data:{arguments:{...args,resource_ids:['host'],reason:'复查同一目标'},routingRecovery:{kind:'corrected_resource_selection',recoveredBy:'corrected'}}});
 const success=bound({...route('corrected','completed',2),data:{arguments:{...args,reason:'按前次上下文复查'}},content:JSON.stringify({...receipt(),roleId:'ops',handoff:{recorded:true}})});
 const original=JSON.stringify([failed,success]);
 assert.deepEqual([...recoveredRouteFailures([failed,success])],['stale-selection']);
 assert.deepEqual(notices(render([failed,success])),['1 项派单重试后已恢复']);
 const detail=renderToStaticMarkup(createElement(RoutingRecoveryContext.Provider,{value:recoveredRouteFailures([failed,success])},createElement(ToolStep,{card:failed})));
 assert.ok(detail.includes('首次失败 · 重试后已恢复')&&detail.includes('step-recovered'));
 const live=renderToStaticMarkup(createElement(TurnExecutionDetails,{cards:[failed,success],view:{session:'pilot',status:'running',cards:[failed,success],turnStartedAt:at(0)} as SessionSnapshot['ai'],latestUserAt:at(0),details:[]}));
 assert.ok(!live.includes('turn-current-step'),'recovered coordination cannot remain a failed execution operation');
 assert.equal(JSON.stringify([failed,success]),original);
});

test('resource correction cannot borrow recovery across roots, users, targets, scope or an unconfirmed handoff',()=>{
 const args={event_id:'event',part_key:'host',action:'create',role_id:'ops',predecessor_task_id:'previous',title:'复查主机',quote:'再查一下'};
 const failed=bound({...route('failed','failed',1),data:{arguments:{...args,resource_ids:['host']},routingRecovery:{kind:'corrected_resource_selection',recoveredBy:'success'}}});
 const success=bound({...route('success','completed',2),data:{arguments:args},content:JSON.stringify({...receipt(),roleId:'ops',handoff:{recorded:true}})});
 const noRecovery=(first:AICard,second=success)=>assert.equal(recoveredRouteFailures([first,second]).size,0);
 for(const proof of [undefined,{kind:'corrected_resource_selection',recoveredBy:'absent'},{kind:'corrected_missing_specialist',recoveredBy:'success'}])
  noRecovery({...failed,data:{...failed.data as object,routingRecovery:proof}});
 for(const resources of [[],[''],['host','host'],['host',3],'host'])
  noRecovery({...failed,data:{...failed.data as object,arguments:{...args,resource_ids:resources}}});
 for(const change of [{event_id:'other'},{part_key:'other'},{role_id:'other'},{predecessor_task_id:'other'},{title:'other'},{quote:'other'},{action:'followup'},
  {resource_ids:['other']},{resource_ids:[]},{resource_ids:null},{role_ids:['ops']},{role_instructions:[{role_id:'ops',instruction:'other'}]}])
  noRecovery(failed,{...success,data:{...success.data as object,arguments:{...args,...change}}});
 noRecovery(failed,bound(success,'other-root'));
 noRecovery(failed,{...success,status:'running'});
 noRecovery(failed,{...success,content:JSON.stringify({...receipt(),roleId:'other'})});
 noRecovery(failed,{...success,content:JSON.stringify({...receipt(),roleId:'ops',dispatch:{state:'needs_input'},handoff:{recorded:true}})});
 assert.equal(recoveredRouteFailures([success,failed]).size,0);
 assert.deepEqual(notices(render([failed,{...success,at:at(4)}],true)),['1 项失败']);
 assert.deepEqual(notices(render([failed,success,{...route('host-failure','failed',3),title:'inspect_host'}])),['1 项派单重试后已恢复 · 1 项失败']);
});

test('a host-confirmed parked followup folds Lake dispatch prose and keeps only specialist and final summary',()=>{
 const assignment={workerId:'worker',roleId:'ops',sessionId:'worker-session',supplement:{state:'recorded',consumed:false},dispatch:{state:'recorded',unresolvedOperations:false}};
 const result={...receipt(),...assignment,id:'receipt',action:'followup',assignments:[assignment],handoff:{recorded:true}};
 const args={event_id:'event',part_key:'host',action:'followup',task_id:'task',role_id:'ops'};
 const routing=bound({...route('dispatch','completed',2),content:JSON.stringify(result),data:{source_message_id:'user',arguments:args}});
 assert.equal(confirmsDispatch(routing,routingCall(routing)!),true);

 for(const invalid of [
  {...result,handoff:{recorded:false}},
  {...result,action:'create'},
  {...result,assignments:[{...assignment,supplement:undefined}]},
  {...result,assignments:[{...assignment,supplement:{state:'pending'}}]},
  {...result,assignments:[{...assignment,dispatch:{state:'needs_input',unresolvedOperations:false}}]},
  {...result,assignments:[{...assignment,dispatch:{state:'limit_reached',unresolvedOperations:false}}]},
  {...result,assignments:[{...assignment,dispatch:{state:'recorded',unresolvedOperations:true}}]},
 ]){
  const altered={...routing,data:{source_message_id:'user',arguments:{...args,action:invalid.action??'followup'}},content:JSON.stringify(invalid)};
  assert.equal(confirmsDispatch(altered,routingCall(altered)!),false,JSON.stringify(invalid));
 }

 const failedRetry=bound({...route('retry-failed','failed',1),data:{source_message_id:'user',arguments:args}});
 const acknowledgement=prose('after',3,'已请运维专员再试一次检查。');
 const snapshot=handoffSnapshot([failedRetry,routing,acknowledgement]);
 snapshot.ai={...snapshot.ai!,rootTurnId:'root',sourceMessageIds:['user'],turnStartedAt:at(0),turnFinishedAt:at(4)};
 snapshot.replyTimings=[{messageId:'user',startedAt:at(0),finishedAt:at(4),status:'completed'}];
 const forward={id:'forward',sessionId:'pilot',role:'assistant' as const,text:'内部转发',createdAt:at(2),
  dispatch:{id:'receipt',sourceMessageId:'user',workerId:'worker',sessionId:'worker-session',taskId:'task',roleId:'ops',roleName:'运维专员',instruction:'再试一次检查',action:'followup' as const}};
 const specialistReply={id:'specialist-reply',sessionId:'pilot',role:'assistant' as const,text:'重新实测完成，SSH 已连通。',createdAt:at(6),replyToMessageId:'user',
  author:{kind:'specialist' as const,name:'运维专员',workerId:'worker',roleId:'ops',sessionId:'worker-session',taskId:'task'}};
 snapshot.messages.push(forward,specialistReply);

 const activeMain=mainReply(handoffHTML(snapshot));
 assert.doesNotMatch(activeMain,/已请运维专员再试一次检查。|<strong>Pilot<\/strong>/);
 assert.match(activeMain,/<strong>运维专员<\/strong>[\s\S]*重新实测完成，SSH 已连通。/);
 const fullActive=handoffHTML(snapshot);
 assert.match(fullActive,/class="turn-execution-details" aria-hidden="true"/);
 assert.ok(fullActive.includes('已请运维专员再试一次检查。')&&fullActive.includes('data-conversation-entry="dispatch"'));

 const summarized:SessionSnapshot={...snapshot,messages:[...snapshot.messages,
  {id:'summary',sessionId:'pilot',role:'assistant',text:'总结：本次 SSH 重试已通过。',createdAt:at(8),replyToMessageId:'user',
   jointReport:{taskId:'task',reportId:'result',kind:'summary'}}]};
 const doneMain=mainReply(handoffHTML(summarized));
 assert.doesNotMatch(doneMain,/已请运维专员再试一次检查。/);
 assert.ok(doneMain.indexOf('重新实测完成，SSH 已连通。')<doneMain.indexOf('总结：本次 SSH 重试已通过。'));

 const missingSupplement={...routing,content:JSON.stringify({...result,assignments:[{...assignment,supplement:undefined}]})};
 snapshot.ai.cards=[missingSupplement,acknowledgement];
 assert.match(mainReply(handoffHTML(snapshot)),/已请运维专员再试一次检查。/);
});

test('a followup dispatch with unresolved specialist operations hides Lake opening prose and source cards, showing Lake only for the conclusion',()=>{
 const assignment={workerId:'worker',roleId:'ops',sessionId:'worker-session',supplement:{state:'recorded',consumed:false},dispatch:{state:'queued',unresolvedOperations:true}};
 const result={...receipt(),...assignment,id:'receipt',action:'followup',assignments:[assignment],handoff:{recorded:true}};
 const args={event_id:'event',part_key:'host',action:'followup',task_id:'task',role_id:'ops'};
 const routing=bound({...route('dispatch','completed',2),content:JSON.stringify(result),data:{source_message_id:'user',root_turn_id:'root',arguments:args}});
 const openingText='已请服务器运维排查专员继续只读复测 京东云服务器 的内存，看看是否出现内存压力。';
 const acknowledgement=prose('after',3,openingText);
 const snapshot=handoffSnapshot([routing,acknowledgement]);
 snapshot.session.workspaceRole='group';
 snapshot.resources=[{id:'host-jdy',projectId:'project',kind:'ssh',name:'京东云服务器',description:'',status:'available'}];
 snapshot.ai={...snapshot.ai!,rootTurnId:'root',sourceMessageIds:['user'],turnStartedAt:at(0),turnFinishedAt:at(4)};
 snapshot.replyTimings=[{messageId:'user',startedAt:at(0),finishedAt:at(4),status:'completed'}];
 snapshot.messages.push(
  {id:'forward',sessionId:'pilot',role:'assistant',text:'内部转发',createdAt:at(2),
   dispatch:{id:'receipt',sourceMessageId:'user',workerId:'worker',sessionId:'worker-session',taskId:'task',roleId:'ops',roleName:'服务器运维排查专员',instruction:'再试试',action:'followup'}},
  {id:'specialist-reply',sessionId:'pilot',role:'assistant',text:'复测 京东云服务器 内存可用 2.10 GiB，未见压力。',createdAt:at(6),replyToMessageId:'user',
   author:{kind:'specialist',name:'服务器运维排查专员',workerId:'worker',roleId:'ops',sessionId:'worker-session',taskId:'task'}},
 );

 const activeHtml=handoffHTML(snapshot),activeMain=mainReply(activeHtml);
 assert.doesNotMatch(activeMain,/已请服务器运维排查专员继续只读复测|<strong>Pilot<\/strong>|用时 4 秒/);
 assert.match(activeMain,/<strong>服务器运维排查专员<\/strong>[\s\S]*复测[\s\S]*京东云服务器/);
 assert.ok(!activeHtml.includes('class="ui-ansc__sources"'));
 assert.ok(activeHtml.includes(openingText),'the retired opening stays inspectable in execution details');

 const summarized:SessionSnapshot={...snapshot,messages:[...snapshot.messages,
  {id:'summary',sessionId:'pilot',role:'assistant',text:'总结：京东云服务器 当前可用内存 2.10 GiB，无异常。',createdAt:at(8),replyToMessageId:'user',
   jointReport:{taskId:'task',reportId:'result',kind:'summary'}}]};
 const doneHtml=handoffHTML(summarized),doneMain=mainReply(doneHtml);
 assert.doesNotMatch(doneMain,/已请服务器运维排查专员继续只读复测/);
 assert.match(doneMain,/总结：[\s\S]*京东云服务器/);
 assert.ok(doneMain.indexOf('未见压力')<doneMain.indexOf('总结：'));
 assert.ok(!doneHtml.includes('class="ui-ansc__sources"'));
});
