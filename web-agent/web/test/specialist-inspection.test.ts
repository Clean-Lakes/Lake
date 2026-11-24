import assert from 'node:assert/strict';
import test from 'node:test';
import type {SessionEvent,SessionSnapshot,SpecialistReplyAuthor,SuperWorker,SuperWorkspace} from '../../shared/contracts';
import {applySpecialistInspectionText,InspectionRequestGuard,matchesSpecialistInspection,selectedRoleInspection,snapshotInspectionTarget,specialistInspectionWorker,watchSpecialistExecution,workerInspectionTarget} from '../src/specialistInspection';
import {inspectedCanonicalTask,latestInspectorSelection} from '../src/sessionInspectorModel';

const worker:SuperWorker={id:'worker',roleId:'role',roleName:'检查专员',sessionId:'worker-session',assignmentState:'parked',task:{taskId:'task',sessionId:'worker-session',projectId:'project',title:'样例任务',state:'completed',acceptanceState:'pass',revision:1,summary:'正式结果',originRootTurnId:'task-origin'}};
const author:SpecialistReplyAuthor={kind:'specialist',name:'检查专员',workerId:worker.id,roleId:worker.roleId,sessionId:worker.sessionId,taskId:worker.task.taskId,rootTurnId:'sdk-root',channelSessionId:'channel'};
const workspace={active:true,project:{projectId:'project'},workers:[worker]} as SuperWorkspace;
function snapshot():SessionSnapshot{return {session:{id:worker.sessionId,projectId:'project',workspaceRole:'worker'},superagent:{roleId:worker.roleId,task:{...worker.task}},ai:{session:worker.sessionId,rootTurnId:'task-origin',status:'completed',cards:[]}} as unknown as SessionSnapshot;}

test('a public specialist author resolves only its exact worker within the current Pilot project',()=>{
 assert.equal(specialistInspectionWorker(author,workspace,'project'),worker);
 for(const patch of [{workerId:'other'},{sessionId:'other'},{taskId:'other'},{roleId:'other'},{taskId:undefined},{roleId:undefined}])
  assert.equal(specialistInspectionWorker({...author,...patch},workspace,'project'),undefined);
 assert.equal(specialistInspectionWorker(author,workspace,'another-project'),undefined);
 assert.equal(specialistInspectionWorker(author,{...workspace,workers:[]},'project'),undefined,'a removed historical worker is not replaced by the latest channel task');
 assert.equal(specialistInspectionWorker(author,{...workspace,workers:[{...worker,task:{...worker.task,projectId:'other'}}]},'project'),undefined);
 assert.equal(specialistInspectionWorker(author,{...workspace,workers:[{...worker,task:{...worker.task,sessionId:'other'}}]},'project'),undefined);
 assert.equal(workerInspectionTarget(worker,'other'),undefined);
});

test('initial and polling snapshots must keep session, project, canonical task and role ownership',()=>{
 const expected=workerInspectionTarget(worker,'project')!,original=snapshot();
 assert.equal(matchesSpecialistInspection(original,expected),true);
 assert.deepEqual(snapshotInspectionTarget(original),expected);
 for(const next of [
  {...original,session:{...original.session,id:'other'}},
  {...original,session:{...original.session,projectId:'other'}},
  {...original,session:{...original.session,workspaceRole:'role' as const}},
  {...original,superagent:{...original.superagent!,roleId:'other'}},
  {...original,superagent:{...original.superagent!,task:{...worker.task,taskId:'other'}}},
  {...original,superagent:{...original.superagent!,task:{...worker.task,sessionId:'other'}}},
  {...original,superagent:{...original.superagent!,task:{...worker.task,projectId:'other'}}},
 ])assert.equal(matchesSpecialistInspection(next,expected),false);
 assert.equal(matchesSpecialistInspection({...original,ai:{...original.ai!,rootTurnId:'real-sdk-root'}},expected),true,'a task inspection never equates task origin with the live SDK root');
 const pilot={...original,session:{...original.session,workspaceRole:'router' as const},superagent:{...original.superagent!,roleId:'pilot:project'}};
 assert.equal(matchesSpecialistInspection(pilot,{...expected,roleId:'pilot:project'}),true);
 assert.equal(matchesSpecialistInspection({...pilot,superagent:{...pilot.superagent,roleId:'role'}},expected),false,'ordinary specialists cannot borrow a router session');
});

test('completed tasks can explicitly open execution while a missing goal still resolves the exact canonical records',()=>{
 const saved=snapshot(),selection={...latestInspectorSelection(saved,'execution'),followLatest:false};
 assert.deepEqual(selection,{sessionId:worker.sessionId,canonicalGoalId:worker.task.taskId,tab:'execution',followLatest:false});
 assert.equal(saved.superagent?.goal,undefined);
 assert.equal(inspectedCanonicalTask(saved,selection),saved.superagent!.task);
 assert.equal(inspectedCanonicalTask(saved,{...selection,sessionId:'another-worker'}),undefined);
 assert.equal(inspectedCanonicalTask(saved,{...selection,canonicalGoalId:'new-task'}),undefined);
 assert.equal(inspectedCanonicalTask({...saved,superagent:{...saved.superagent!,task:{...worker.task,projectId:'another-project'}}},selection),undefined);
});

test('returning from a specialist to a completed Pilot history keeps its exact execution tab',()=>{
 const pilot={...worker,id:'pilot-old',roleId:'pilot:project',sessionId:'pilot-session',task:{...worker.task,taskId:'pilot-old-task',sessionId:'pilot-session'}};
 const newer={...pilot,id:'pilot-new',task:{...pilot.task,taskId:'pilot-new-task'}};
 const selection={sessionId:pilot.sessionId,canonicalGoalId:pilot.task.taskId,tab:'execution' as const};
 const target=selectedRoleInspection(selection,[worker,newer,pilot]);
 assert.equal(target?.worker,pilot,'a newer Pilot result cannot replace the selected history');
 assert.equal(target?.tab,'execution','a completed summary cannot change the requested process tab');
 const saved={...snapshot(),session:{...snapshot().session,id:pilot.sessionId,workspaceRole:'router' as const},superagent:{roleId:pilot.roleId,task:pilot.task}};
 assert.equal(latestInspectorSelection(saved,target!.tab).tab,'execution');
 assert.equal(selectedRoleInspection({...selection,tab:'plan'},[pilot])?.tab,'plan');
 assert.equal(selectedRoleInspection({...selection,sessionId:worker.sessionId},[pilot]),undefined);
 assert.equal(selectedRoleInspection({...selection,followLatest:true},[pilot]),undefined);
});

test('out-of-order opening and refresh responses cannot overwrite a new target or reopen a closed inspector',async()=>{
 const guard=new InspectionRequestGuard(),committed:string[]=[];
 let resolveFirst!:(value:string)=>void;
 const first=guard.begin(),pending=new Promise<string>(resolve=>{resolveFirst=resolve;});
 const late=pending.then(value=>{if(first.current())committed.push(value);});
 const firstRefresh=guard.capture(),second=guard.begin();
 assert.equal(first.signal.aborted,true);assert.equal(first.current(),false);assert.equal(firstRefresh(),false);
 if(second.current())committed.push('second');
 resolveFirst('stale-first');await late;
 assert.deepEqual(committed,['second']);
 const refresh=guard.capture();guard.cancel();
 assert.equal(second.signal.aborted,true);assert.equal(second.current(),false);assert.equal(refresh(),false);
 const reopened=guard.begin();assert.equal(reopened.current(),true);assert.equal(refresh(),false,'reopening never revalidates a prior refresh');
 guard.cancel();assert.equal(reopened.current(),false);
});

test('live tool text applies only to the inspected worker and its current SDK turn',()=>{
 const saved=snapshot(),target=snapshotInspectionTarget(saved)!;
 const running:SessionSnapshot={...saved,cursor:4,ai:{...saved.ai!,status:'running',rootTurnId:'sdk-root',cards:[],totalCards:0}};
 const update:SessionEvent={sessionId:worker.sessionId,seq:5,type:'session',createdAt:'2026-11-24T00:00:00Z',
  textUpdate:{target:'card',id:'thinking',cardType:'thinking',content:'开始读取工具结果',at:'2026-11-24T00:00:00Z',rootTurnId:'sdk-root'}};
 assert.equal(applySpecialistInspectionText(running,target,update)?.ai?.cards[0]?.content,'开始读取工具结果');
 assert.equal(applySpecialistInspectionText(running,{...target,taskId:'other-task'},update),null);
 assert.equal(applySpecialistInspectionText(running,target,{...update,sessionId:'other-worker'}),null);
 assert.equal(applySpecialistInspectionText(running,target,{...update,textUpdate:{...update.textUpdate!,rootTurnId:'old-turn'}}),null);
 assert.equal(applySpecialistInspectionText({...running,ai:{...running.ai!,rootTurnId:'new-turn'}},target,update),null);
});

test('the open inspector batches worker events, serializes reads and falls back during reconnect',async t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 const page=Object.assign(new EventTarget(),{hidden:false});
 const connections:FixtureStream[]=[];
 class FixtureStream extends EventTarget {
  onopen?:()=>void;
  onerror?:()=>void;
  closed=false;
  constructor(readonly url:string){super();connections.push(this);}
  close(){this.closed=true;}
  emit(seq:number,type='session',sessionId=worker.sessionId,textUpdate?:SessionEvent['textUpdate']){
   this.dispatchEvent(new MessageEvent(type,{data:JSON.stringify({sessionId,seq,type,textUpdate})}));
  }
 }
 const savedSource=Object.getOwnPropertyDescriptor(globalThis,'EventSource');
 const savedDocument=Object.getOwnPropertyDescriptor(globalThis,'document');
 Object.defineProperty(globalThis,'EventSource',{configurable:true,value:FixtureStream});
 Object.defineProperty(globalThis,'document',{configurable:true,value:page});
 const reads:AbortSignal[]=[],textSequences:number[]=[];
 let finishFirstRead!:()=>void;
 const firstRead=new Promise<void>(resolve=>{finishFirstRead=resolve;});
 const stop=watchSpecialistExecution(worker.sessionId,10,async signal=>{
  reads.push(signal);
  if(reads.length===1)await firstRead;
 },event=>{textSequences.push(event.seq);return true;});
 t.after(()=>{
  stop();
  if(savedSource)Object.defineProperty(globalThis,'EventSource',savedSource);else Reflect.deleteProperty(globalThis,'EventSource');
  if(savedDocument)Object.defineProperty(globalThis,'document',savedDocument);else Reflect.deleteProperty(globalThis,'document');
 });

 const stream=connections[0]!;
 assert.equal(stream.url,'/api/sessions/worker-session/events?after=10');
 stream.onopen?.();
 stream.emit(100,'session','other-worker');
 stream.emit(10); // repeated cursor
 stream.emit(11,'message',worker.sessionId,{target:'card',id:'detail',content:'实时内容'});
 t.mock.timers.tick(1000);
 assert.deepEqual(textSequences,[11]);
 assert.equal(reads.length,0,'a healthy stream does not run the fallback poll or fetch for an applied text event');
 stream.emit(12,'action');
 stream.emit(13,'terminal');
 t.mock.timers.tick(100);
 assert.equal(reads.length,1);
 stream.emit(14,'evidence');
 t.mock.timers.tick(100);
 assert.equal(reads.length,1,'the next read waits for the in-flight read');
 finishFirstRead();
 await firstRead;await Promise.resolve();await Promise.resolve();
 assert.equal(reads.length,2,'events received during a read cause a catch-up read');

 stream.onerror?.();
 t.mock.timers.tick(100);
 await Promise.resolve();
 assert.equal(reads.length,3);
 t.mock.timers.tick(900);
 await Promise.resolve();
 assert.equal(reads.length,4,'a disconnected inspector polls the same task');
 stream.onopen?.();
 t.mock.timers.tick(100);
 await Promise.resolve();
 assert.equal(reads.length,5,'reconnecting performs a final snapshot read');
 t.mock.timers.tick(1000);
 assert.equal(reads.length,5);

 page.hidden=true;page.dispatchEvent(new Event('visibilitychange'));
 assert.ok(stream.closed);
 stream.emit(15);
 t.mock.timers.tick(2000);
 assert.equal(reads.length,5);
 page.hidden=false;page.dispatchEvent(new Event('visibilitychange'));
 assert.match(connections[1]!.url, /after=14$/);
 stop();
 assert.ok(connections[1]!.closed);
 assert.ok(reads.every(signal=>signal.aborted));
});
