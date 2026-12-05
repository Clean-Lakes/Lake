import test from 'node:test';
import assert from 'node:assert/strict';
import {applyExternalToolUpdate,applyLiveText,applySpecialistSteps,applySpecialistToolUpdate} from '../src/liveTextUpdates';
import {acceptSnapshot} from '../src/snapshotUpdates';
import type {SessionEvent,SessionSnapshot} from '../../shared/contracts';
const snapshot=()=>({session:{id:'s'},cursor:10,messages:[{id:'history'}],sre:{tasks:[]},resources:[],ai:{status:'running',rootTurnId:'turn',cards:[{id:'history',content:'历史',status:'completed'}],totalCards:1,agentRuns:[{id:'role',status:'running'}]}} as unknown as SessionSnapshot);
const event=(textUpdate:SessionEvent['textUpdate'],seq=11)=>({sessionId:'s',seq,type:'message',createdAt:'now',textUpdate} as SessionEvent);
const card=(content:string)=>({target:'card' as const,id:'reply',cardType:'message',content,at:'2026-10-18T10:00:00Z',rootTurnId:'turn'});
test('live steps update only the active task invocation and preserve the streamed cards',()=>{
 const before=snapshot();
 before.superagent={task:{taskId:'shared-task',executionGoalId:'execution'}} as SessionSnapshot['superagent'];
 const specialistSteps={taskId:'execution',rootTurnId:'turn',source:'checklist' as const,
  steps:[{id:'lookup',title:'核对今天的样例记录',status:'in_progress' as const}]};
 const packet={...event(undefined),specialistSteps};
 const next=applySpecialistSteps(before,packet)!;
 assert.equal(next.ai!.specialistSteps,specialistSteps);
 assert.equal(next.ai!.cards,before.ai!.cards);
 assert.equal(applySpecialistSteps(next,packet),next);
 for(const wrong of [{...specialistSteps,taskId:'shared-task'},{...specialistSteps,rootTurnId:'other'}])
  assert.equal(applySpecialistSteps(before,{...packet,specialistSteps:wrong}),null);
 const hostSteps={...specialistSteps,source:'explicit_plan' as const};
 const host={...before,ai:{...before.ai!,specialistSteps:hostSteps}};
 assert.equal(applySpecialistSteps(host,packet)!.ai!.specialistSteps,hostSteps);
});
test('the first public fragment updates the reply phase without changing an unfinished checklist',()=>{
 const before=snapshot();
 before.superagent={task:{taskId:'shared-task',executionGoalId:'execution'}} as SessionSnapshot['superagent'];
 before.ai!.specialistSteps={taskId:'execution',rootTurnId:'turn',source:'checklist',
  steps:[{id:'lookup',title:'核对样例结果',status:'in_progress'}]};
 const phase={taskId:'execution',rootTurnId:'turn',phase:'writing' as const};
 const packet={...event(card('本次核对的结果')),specialistReplyPhase:phase};
 const writing=applyLiveText(before,packet)!;
 assert.equal(writing.ai!.specialistReplyPhase,phase);
 assert.equal(writing.ai!.specialistSteps,before.ai!.specialistSteps);
 assert.equal(applyLiveText(before,{...packet,specialistReplyPhase:{...phase,rootTurnId:'old'}})!.ai!.specialistReplyPhase,undefined);
 assert.equal(acceptSnapshot(writing,before),writing);
});
test('ACP public text prefixes update only an existing exact root execution card',()=>{
 const before=snapshot();before.ai!.cards.push({id:'acp',type:'operation',status:'running',at:'now',content:'',data:{source:'external_agent',external_run_id:'acp',root_turn_id:'turn'}});
 const prefix={target:'card' as const,id:'acp',cardType:'operation',content:'公开的 Codex 回复',rootTurnId:'turn'};
 const next=applyLiveText(before,event(prefix))!;
 assert.equal(next.ai!.cards.at(-1)!.content,prefix.content);assert.equal(next.ai!.cards.at(-1)!.type,'operation');
 assert.equal(applyLiveText(snapshot(),event(prefix)),null,'an unknown operation never becomes a public message');
 for(const data of [{source:'tool'},{source:'external_agent',external_run_id:'wrong',root_turn_id:'turn'},{source:'external_agent',external_run_id:'acp',root_turn_id:'turn',childSessionId:'child'}]){
  const wrong={...before,ai:{...before.ai!,cards:[{...before.ai!.cards.at(-1)!,data}]}};
  assert.equal(applyLiveText(wrong,event(prefix)),null);
 }
});
test('live card events create once and update only the addressed item without a snapshot',()=>{
 const before=snapshot(),first=applyLiveText(before,event(card('中文👩🏽‍💻')))!;
 assert.equal(first.ai!.cards.at(-1)!.content,'中文👩🏽‍💻');
 assert.equal(first.ai!.totalCards,2);
 const next=applyLiveText(first,event(card('中文👩🏽‍💻 新内容'),12))!;
 assert.equal(next.ai!.totalCards,2);assert.equal(next.ai!.cards.at(-1)!.content,'中文👩🏽‍💻 新内容');
 assert.equal(next.ai!.cards[0],before.ai!.cards[0]);assert.equal(next.messages,before.messages);
 assert.equal(next.sre,before.sre);assert.equal(next.resources,before.resources);assert.equal(next.ai!.agentRuns,before.ai!.agentRuns);
});
test('a native tool between public stages keeps its position even when it ends before the next frame',()=>{
 const before=snapshot();
 before.superagent={task:{taskId:'shared-task',executionGoalId:'execution'}} as SessionSnapshot['superagent'];
 const first=applyLiveText(before,event(card('第一阶段。')))!;
 const tool={id:'lookup',title:'list_project_files',status:'running' as const,at:card('').at,taskId:'execution',rootTurnId:'turn'};
 const start={...event(undefined,12),specialistToolUpdate:tool};
 const running=applySpecialistToolUpdate(first,start)!;
 const completed=applySpecialistToolUpdate(running,{...start,seq:13,specialistToolUpdate:{...tool,status:'completed'}})!;
 const next=applyLiveText(completed,event({...card('第二阶段。'),id:'next'},14))!;
 assert.deepEqual(next.ai!.cards.map(({id,status})=>[id,status]),[
  ['history','completed'],['reply','running'],['lookup','completed'],['next','running'],
 ]);
 assert.equal(next.ai!.totalCards,4);
 assert.equal(next.ai!.cards[1],first.ai!.cards[1]);
 assert.equal(applySpecialistToolUpdate(next,start),next);
 for(const specialistToolUpdate of [{...tool,taskId:'shared-task'},{...tool,rootTurnId:'earlier'},{...tool,id:'reply'}])
  assert.equal(applySpecialistToolUpdate(first,{...start,specialistToolUpdate}),null);
});
test('SRE text events preserve task, audit and history branches, and support a new response identity',()=>{
 const before=snapshot();
 const first=applyLiveText(before,event({target:'agent',id:'role',textId:'text-1',content:'核对中'}))!;
 const next=applyLiveText(first,event({target:'agent',id:'role',textId:'text-2',content:'下一步'},12))!;
 assert.equal(next.ai!.agentRuns![0]!.liveText,'下一步');assert.equal(next.ai!.agentRuns![0]!.liveTextId,'text-2');
 assert.equal(next.sre,before.sre);assert.equal(next.ai!.cards,before.ai!.cards);
});
test('duplicates, out-of-order events and late snapshots cannot erase or duplicate live text',()=>{
 const before=snapshot(),next=applyLiveText(before,event(card('最新正文'),15))!;
 assert.equal(applyLiveText(next,event(card('旧正文'),14)),next);
 assert.equal(applyLiveText(next,event(card('最新正文'),15)),next);
 assert.equal(acceptSnapshot(next,{...before,cursor:14}),next);
});
test('unknown targets, old turns, missing payloads and ended items require canonical snapshot recovery',()=>{
 const before=snapshot();
 assert.equal(applyLiveText(before,event(undefined)),null);
 assert.equal(applyLiveText(before,{...event(card('x')),sessionId:'other'}),null);
 assert.equal(applyLiveText(before,event({...card('x'),rootTurnId:'old'})),null);
 assert.equal(applyLiveText(before,event({target:'agent',id:'missing',textId:'x',content:'x'})),null);
 assert.equal(applyLiveText(before,event({target:'card',id:'history',cardType:'message',rootTurnId:'turn',content:'changed'})),null);
 const ended={...before,ai:{...before.ai!,status:'completed'}};
 assert.equal(applyLiveText(ended,event(card('x'))),null);
});
test('completion wins over queued live frames and final authoritative replacement is immediate',()=>{
 const before=snapshot(),streaming=applyLiveText(before,event(card('部分'),12))!;
 const final=acceptSnapshot(streaming,{...streaming,cursor:13,ai:{...streaming.ai!,status:'completed',cards:streaming.ai!.cards.map(c=>c.id==='reply'?{...c,content:'最终正文',status:'completed'}:c)}});
 assert.equal(applyLiveText(final,event(card('旧部分'),12)),final);
 assert.equal(final.ai!.cards.at(-1)!.content,'最终正文');
});


test('ACP segment prefixes replace public prose without replacing audit content or history nodes',()=>{
 const before=snapshot();before.ai!.cards.push({id:'acp',type:'operation',status:'running',at:'now',content:'过程',data:{source:'external_agent',external_run_id:'acp',root_turn_id:'turn',external_reply:{id:'first',content:'过程'}}});
 const prefix={target:'card' as const,id:'acp',cardType:'operation',content:'过程结论',rootTurnId:'turn',externalReply:{id:'final',content:'结论'}};
 const next=applyLiveText(before,event(prefix))!;
 assert.equal(next.ai!.cards.at(-1)!.content,'过程结论','original cumulative audit remains available');
 assert.deepEqual((next.ai!.cards.at(-1)!.data as any).external_reply,{id:'final',content:'结论'});
 assert.equal(next.messages,before.messages);assert.equal(next.ai!.cards[0],before.ai!.cards[0]);
 const appended=applyLiveText(next,event({...prefix,content:'过程结论完整',externalReply:{id:'final',content:'结论完整'}},12))!;
 assert.equal((appended.ai!.cards.at(-1)!.data as any).external_reply.content,'结论完整');
 assert.equal(applyLiveText(before,event({...prefix,rootTurnId:'other'})),null);
 assert.equal(applyLiveText(before,event({...card('x'),externalReply:prefix.externalReply})),null,'unrelated message SSE cannot acquire ACP ownership');
});

test('ACP tool counts and public prefixes compose in cursor order on the same worker card',()=>{
 const before=snapshot(),data={source:'external_agent',external_run_id:'acp',root_turn_id:'turn',taskId:'execution-goal'};
 before.superagent={task:{taskId:'task',executionGoalId:'execution-goal'}} as SessionSnapshot['superagent'];
 before.ai!.cards.push({id:'acp',type:'operation',status:'running',at:'now',content:'',data});
 const update={id:'acp',taskId:'execution-goal',rootTurnId:'turn',progress:{total:1,running:1,failed:0}};
 const start={...event(undefined),externalToolUpdate:update};
 const started=applyExternalToolUpdate(before,start)!;
 assert.equal(started.ai!.cards[0],before.ai!.cards[0]);assert.equal(started.messages,before.messages);
 const publicReply={id:'public',content:'收到公开正文'};
 const prose=applyLiveText(started,event({target:'card',id:'acp',cardType:'operation',rootTurnId:'turn',content:publicReply.content,externalReply:publicReply},12))!;
 const finish={...start,seq:13,externalToolUpdate:{...update,progress:{total:1,running:0,failed:0}}};
 const ended=applyExternalToolUpdate(prose,finish)!;
 assert.deepEqual(ended.ai!.cards.at(-1)!.data,{...data,external_reply:publicReply,external_tool_progress:finish.externalToolUpdate.progress});
 assert.equal(applyExternalToolUpdate(ended,start),ended);
 for(const externalToolUpdate of [{...update,taskId:'task'},{...update,rootTurnId:'old'},{...update,id:'other'},
  {...update,progress:{total:1,running:1,failed:1}}]){
  assert.equal(applyExternalToolUpdate(before,{...start,externalToolUpdate}),null);
 }
 assert.equal(applyExternalToolUpdate(before,{...start,sessionId:'other'}),null);
 assert.equal(applyExternalToolUpdate({...before,ai:{...before.ai!,status:'completed'}},start),null);
});
