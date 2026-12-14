import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {CodexAppServer} from './acp/codex-app-server';
import {codexToolDetail,CodexOutputBuffer,publicCommand} from './acp/codex-activity';
import {externalMessageId} from './acp/public-text';
import {captureSpecialistActivity,specialistClosingMessages,legacyCommandBodies} from './codex-conversation';
import {specialistActivity} from '../../web-agent/shared/codex-activity';
import type {AICard,AIView} from '../../web-agent/shared/contracts';
import type {ExternalRun,ExternalEvent} from './acp/types';
import {commitSpecialistSteps,recordSpecialistReplyPhase,specialistChecklistResult} from './specialist-steps';

const at='2026-11-25T01:00:00Z';
const run={id:'run',purpose:'worker',agent:'codex',taskId:'task',rootTurnId:'root'} as ExternalRun;
const operation=():AICard=>({id:'run',type:'operation',at,status:'running',content:'',data:{
 source:'external_agent',external_run_id:'run',external_agent:'codex',root_turn_id:'root',taskId:'task'}});
test('saved steps are stable through progress updates and receipts stay with the step where they started',()=>{
 const todo={content:'核对今天的样例记录',status:'in_progress'};
 const steps=specialistChecklistResult(JSON.stringify({todos:[todo]}),undefined,value=>value)!;
 const plan={taskId:'task',rootTurnId:'root',source:'checklist' as const,steps};
 const view={rootTurnId:'root'} as AIView;
 assert.equal(commitSpecialistSteps(view,{...plan,rootTurnId:'old'}),undefined);
 assert.equal(commitSpecialistSteps(view,plan),plan);
 assert.equal(view.specialistReplyPhase?.phase,'working');
 recordSpecialistReplyPhase(view,'task','root','writing');
 assert.equal(commitSpecialistSteps(view,{...plan,steps:structuredClone(steps)}),undefined);
 assert.equal(commitSpecialistSteps(view,{...plan,source:'plan',steps:[]}),undefined);
 const pending={id:'next-step',title:'核对样例结果',status:'pending' as const};
 assert.ok(commitSpecialistSteps(view,{...plan,steps:[...steps,pending]}));
 assert.equal(view.specialistReplyPhase?.phase,'writing','updating the same checklist does not bring back the step');
 recordSpecialistReplyPhase(view,'task','old','working');
 assert.equal(view.specialistReplyPhase?.phase,'writing');
 const file=operation();
 const receipt:ExternalEvent={kind:'tool',callId:'first',status:'running',displayKind:'read',detail:'today.json',sequence:1,at};
 captureSpecialistActivity(run,receipt,file,steps[0]!.id);
 const complete=specialistChecklistResult(JSON.stringify({todos:[{...todo,status:'completed'}]}),undefined,value=>value)!;
 assert.equal(complete[0]!.id,steps[0]!.id);
 assert.equal(complete[0]!.status,'completed');
 assert.equal(commitSpecialistSteps(view,{...plan,steps:complete})?.steps,complete);
 const finished=captureSpecialistActivity(run,{...receipt,kind:'tool_update',status:'completed',sequence:2},file,'next-step')?.codexItem;
 assert.ok(finished&&finished.kind!=='text');
 assert.equal(finished.stepId,steps[0]!.id);
 assert.ok(commitSpecialistSteps(view,{...plan,steps:[...complete,{...pending,status:'in_progress'}]}));
 assert.equal(view.specialistReplyPhase?.phase,'working','a distinct step can resume after a public update');
});
test('only messages first spoken after a successful work_finish belong to the report handoff',()=>{
 const text=(publicTextId:string):ExternalEvent=>({kind:'text',publicTextId,sequence:1,at});
 const finish:ExternalEvent={kind:'tool_update',title:'work_finish',status:'completed',sequence:2,at};
 const events=[text('stage'),finish,text('stage'),text('closing'),text('closing')];
 assert.deepEqual([...specialistClosingMessages({...run,events})],[['closing','']]);
 assert.equal(specialistClosingMessages({...run,events:[{...finish,status:'failed'},text('retry')]}).size,0);
 assert.equal(specialistClosingMessages({...run,events,childSessionId:'child'}).size,0);
 assert.equal(specialistClosingMessages({...run,agent:'antigravity',events}).size,0);
 assert.deepEqual([...specialistClosingMessages({...run,agent:'claude-code',events:[text('stage'),{...finish,toolSource:'lake-bridge'},text('closing')]})],[['closing','']]);
});
test('anonymous Antigravity text preserves the last progress once a report is submitted',()=>{
 const publicTextId=externalMessageId(run.id,'session');
 const stage:ExternalEvent={kind:'text',publicTextId,publicText:'正在比较。',sequence:1,at};
 const finish:ExternalEvent={kind:'tool_update',title:'work_finish',status:'completed',toolSource:'lake-bridge',sequence:2,at};
 const closing:ExternalEvent={...stage,publicText:'正在比较。\n\n已完成对比。',sequence:3};
 const antigravity:ExternalRun={...run,agent:'antigravity',externalSessionId:'session',events:[stage,finish,closing]};
 const card=operation();
 assert.equal(captureSpecialistActivity(antigravity,stage,card)?.codexItem?.text,stage.publicText);
 assert.equal(captureSpecialistActivity(antigravity,closing,card),undefined);
 assert.equal(specialistClosingMessages(antigravity).get(publicTextId),stage.publicText);
 for(const unaccepted of [{...finish,completionDeferred:true as const},{...finish,status:'failed'}]){
   const waiting={...antigravity,events:[stage,unaccepted,closing]};
   assert.equal(captureSpecialistActivity(waiting,closing,card)?.codexItem?.text,closing.publicText);
   assert.equal(specialistClosingMessages(waiting).size,0);
 }
});
test('Codex wire appends commentary in place around concrete calls and streams complete output lines',async t=>{
 const card=operation(), seen:string[]=[];
 const adapter=new CodexAppServer({executable:process.execPath,args:[join(__dirname,'test-fixtures/codex-app-server-wire.cjs')],cwd:process.cwd(),env:{LAKE_WIRE_SCENARIO:'inline-activity'}},update=>{
   if(update.kind==='usage'||update.kind==='context'||update.kind==='input')return;
   const event:ExternalEvent=update.kind==='text'?{kind:'text',publicText:update.messageText,publicTextId:update.messageId,sequence:1,at}:{...update,sequence:1,at};
   const item=captureSpecialistActivity(run,event,card)?.codexItem;
   if(item&&item.kind!=='text'&&item.output)seen.push(item.status+' '+item.output);
 });
 t.after(()=>adapter.close());
 const signal=AbortSignal.timeout(6000);
 await adapter.initialize(signal);await adapter.openSession({cwd:process.cwd()},signal);await adapter.exec('demo',signal);
 const items=specialistActivity({cards:[card]},'task','root');
 assert.deepEqual(items.map(item=>[item.kind,item.text]),[['text','检查服务'],['read','inspector.yaml'],['text','核对日志'],['command','journalctl -u inspector -n 20']]);
 assert.deepEqual(seen,['running scan started','completed scan finished']);
 assert.deepEqual(specialistActivity({cards:[card]},'other','root'),[]);
 assert.deepEqual(specialistActivity({cards:[card]},'task','other'),[]);
});
test('only root workers contribute, file contents and sensitive commands stay outside the transcript',()=>{
 const card=operation(),event:ExternalEvent={kind:'tool',callId:'a',displayKind:'read',detail:'file',status:'running',sequence:1,at};
 for(const other of [{...run,purpose:'child' as const},{...run,childSessionId:'x'},{...run,rootTurnId:undefined}])
   assert.equal(captureSpecialistActivity(other,event,card),undefined);
 assert.equal(codexToolDetail({type:'mcpToolCall',tool:'Read',arguments:{path:'file'},result:{content:[{text:'private file contents'}]}})?.preview,undefined);
 const hidden=codexToolDetail({type:'commandExecution',command:'cat .env',aggregatedOutput:'secret value'});
 assert.equal(hidden?.detail,'cat .env');assert.equal(hidden?.preview,undefined);
 const lines=new CodexOutputBuffer();
 assert.equal(lines.append('-----BEGIN RSA PRIV'),undefined);
 assert.equal(lines.append('ATE KEY-----\nkey bytes\n'),'敏感输出已隐藏');
 assert.equal(lines.append('-----END RSA PRIVATE KEY-----\nsafe\n'),'safe');
});
test('desktop operation identity is retained across updates without publishing tool arguments',()=>{
 const detail=codexToolDetail({type:'mcpToolCall',server:'cua_repl',tool:'js',arguments:{code:'fixture window input'}});
 assert.deepEqual(detail,{displayKind:'integration',displayTarget:'desktop',detail:'桌面操作',suppressOutput:true});
 assert.equal(codexToolDetail({type:'mcpToolCall',server:'other',tool:'js',arguments:{code:'cua_repl'}})?.displayTarget,undefined);
 const card=operation();
 const start:ExternalEvent={kind:'tool',callId:'window',status:'running',sequence:1,at,...detail};
 captureSpecialistActivity(run,start,card);
 captureSpecialistActivity(run,{kind:'tool_update',callId:'window',displayKind:'integration',status:'completed',sequence:2,at},card);
 const items=specialistActivity({cards:[card]},'task','root');
 assert.equal(items.length,1);
 assert.deepEqual(items[0],{id:'["run","window"]',kind:'integration',displayTarget:'desktop',text:'桌面操作',status:'completed',at,endedAt:at,output:undefined});
});
test('successful checklist snapshots record additions and explicit completions once, in the original turn',async t=>{
 const card=operation();
 const adapter=new CodexAppServer({executable:process.execPath,args:[join(__dirname,'test-fixtures/codex-app-server-wire.cjs')],
  cwd:process.cwd(),env:{LAKE_WIRE_SCENARIO:'inline-checklist'}},update=>{
   if(update.kind==='usage'||update.kind==='context'||update.kind==='input')return;
  const event:ExternalEvent=update.kind==='text'?{kind:'text',publicText:update.messageText,publicTextId:update.messageId,sequence:1,at}:{...update,sequence:1,at};
  captureSpecialistActivity(run,event,card);
 });
 t.after(()=>adapter.close());
 const signal=AbortSignal.timeout(6000);
 await adapter.initialize(signal);await adapter.openSession({cwd:process.cwd()},signal);await adapter.exec('demo',signal);
 const items=specialistActivity({cards:[card]},'task','root');
 assert.deepEqual(items.map(item=>item.kind==='text'?[item.kind,item.text]:[item.text,item.taskState??item.status,!!item.createdTask]),[
  ['核对巡检记录','in_progress',true],['补查历史','pending',true],['更新任务清单','failed',false],
  ['text','巡检记录已核对。'],['核对巡检记录','completed',false],['补查历史','removed',false],
  ['整理回执','in_progress',true],['整理回执','completed',false],
 ]);
 assert.equal(new Set(items.map(item=>item.id)).size,items.length);
});
test('command text keeps newlines, masks literals before clipping, and withholds risky output',()=>{
 const script='pwd\n'+('ls -al\n'.repeat(90))+'date';
 assert.equal(publicCommand(script),script);
 assert.equal(publicCommand("export API_TOKEN='fixture example'\npwd"),'export API_TOKEN=[已脱敏]\npwd');
 assert.equal(publicCommand("tool --token 'fixture value' --list"),"tool --token [已脱敏] --list");
 const scriptWithReference="python3 - <<'PY'\nprint(1)\npassword = get_value('fixture')\nprint(2)\nPY";
 for(const example of [scriptWithReference,scriptWithReference.replace('password =','user, password =')])
   assert.equal(publicCommand(example),example.replace("get_value('fixture')",'[已脱敏]'));
 assert.doesNotMatch(publicCommand('curl -H "Authorization: Bearer "fixture https://example.test'),/fixture/);
 for(const cmd of ['curl -H "Authorization: Bearer fixture example" https://example.test',
   'echo -----BEGIN OPENSSH PRIVATE KEY-----\nfixture\n-----END OPENSSH PRIVATE KEY-----',
   'PASSWORD="fixture\ncontinued value"\necho ok','curl https://u:fixture@example.test/']){
   const call=codexToolDetail({type:'commandExecution',command:cmd,aggregatedOutput:'fixture'});
   assert.doesNotMatch(call!.detail,/fixture|continued value/);assert.equal(call!.preview,undefined);
 }
 assert.doesNotMatch(publicCommand('x'.repeat(32765)+'fixture',s=>s.replaceAll('fixture','[已脱敏]')),/fix/);
});
test('historical Bash receipts require unique, fully contained calls, including when calls overlap',()=>{
 const events=(callId:string,start:string,end:string):ExternalEvent[]=>[
   {kind:'tool',callId,displayKind:'command',title:'Bash',detail:'内容已隐藏',status:'running',at:start,sequence:1},
   {kind:'tool_update',callId,displayKind:'command',title:'Bash',detail:'内容已隐藏',status:'completed',at:end,sequence:2}];
 const history={...run,events:events('a','10','30')};
 const receipt={at:'11',completedAt:'29',command:'ls .env'};
 const recover=(record:ExternalRun,rows:typeof receipt[])=>[...legacyCommandBodies(record,rows,s=>s).values()];
 assert.deepEqual(recover(history,[receipt]),['ls .env']);
 assert.deepEqual(recover(history,[receipt,receipt]),[]);
 assert.deepEqual(recover({...history,events:[...history.events,...events('b','20','35')]},[receipt]),[]);
 assert.deepEqual(recover(history,[{...receipt,completedAt:'31'}]),[]);
});
