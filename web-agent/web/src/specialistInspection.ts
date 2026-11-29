import type {SessionEvent,SessionSnapshot,SpecialistReplyAuthor,SuperWorker,SuperWorkspace} from '../../shared/contracts';
import {api} from './api';
import {applyLiveText} from './liveTextUpdates';
import type {InspectorSelection} from './SessionInspectorContext';

export type SpecialistInspectionTarget={projectId:string;sessionId:string;taskId:string;roleId:string};

/** A history disclosure's selected tab survives the task snapshot fetch. */
export function selectedRoleInspection(selection:InspectorSelection,workers:readonly SuperWorker[]){
 if(!selection.canonicalGoalId||selection.followLatest)return;
 const worker=workers.find(value=>value.sessionId===selection.sessionId&&value.task.taskId===selection.canonicalGoalId);
 return worker?{worker,tab:selection.tab}:undefined;
}

/** A public author points to one worker, never the channel's most recent task. */
export function specialistInspectionWorker(author:SpecialistReplyAuthor,workspace:SuperWorkspace|null|undefined,projectId:string){
 if(!projectId||workspace?.project?.projectId!==projectId||!author.workerId||!author.sessionId||!author.taskId||!author.roleId)return;
 return workspace.workers.find(worker=>worker.id===author.workerId&&worker.sessionId===author.sessionId&&worker.roleId===author.roleId&&
  worker.task.taskId===author.taskId&&worker.task.sessionId===author.sessionId&&(!worker.task.projectId||worker.task.projectId===projectId));
}

export function workerInspectionTarget(worker:SuperWorker,projectId:string):SpecialistInspectionTarget|undefined{
 if(!projectId||!worker.sessionId||!worker.roleId||!worker.task.taskId||worker.task.sessionId!==worker.sessionId||worker.task.projectId&&worker.task.projectId!==projectId)return;
 return {projectId,sessionId:worker.sessionId,taskId:worker.task.taskId,roleId:worker.roleId};
}

export function snapshotInspectionTarget(snapshot:SessionSnapshot):SpecialistInspectionTarget|undefined{
 const task=snapshot.superagent?.task,roleId=snapshot.superagent?.roleId;
 if(!task||!roleId||!snapshot.session.projectId||task.sessionId!==snapshot.session.id||task.projectId&&task.projectId!==snapshot.session.projectId)return;
 return {projectId:snapshot.session.projectId,sessionId:snapshot.session.id,taskId:task.taskId,roleId};
}

/** Used on the initial read and every later refresh. Task-scoped snapshots may
 * rewrite ai.rootTurnId, so it is deliberately not an invocation identity here. */
export function matchesSpecialistInspection(snapshot:SessionSnapshot,target:SpecialistInspectionTarget){
 const task=snapshot.superagent?.task;
 return snapshot.session.id===target.sessionId&&snapshot.session.projectId===target.projectId&&
  (snapshot.session.workspaceRole==='worker'||(snapshot.session.workspaceRole==='router'||snapshot.session.workspaceRole==='group')&&target.roleId===`pilot:${target.projectId}`)&&
  snapshot.superagent?.roleId===target.roleId&&task?.taskId===target.taskId&&task.sessionId===target.sessionId&&
  (!task.projectId||task.projectId===target.projectId);
}

export function applySpecialistInspectionText(snapshot:SessionSnapshot,target:SpecialistInspectionTarget,event:SessionEvent){
 const root=event.textUpdate?.rootTurnId;
 if(snapshot.session.workspaceRole!=='worker'||!matchesSpecialistInspection(snapshot,target)||
  !root||root!==snapshot.ai?.rootTurnId)return null;
 return applyLiveText(snapshot,event);
}

/** A visible task gets its own session cursor. The task-scoped snapshot is
 * authoritative for steps, tool outcomes, approvals and the finished report. */
export function watchSpecialistExecution(
 sessionId:string,
 cursor:number,
 refresh:(signal:AbortSignal)=>Promise<void>,
 receiveText:(event:SessionEvent)=>boolean,
){
 const requests=new AbortController();
 let stream:EventSource|undefined;
 let poll:ReturnType<typeof setInterval>|undefined;
 let scheduled:ReturnType<typeof setTimeout>|undefined;
 let reading=false,queued=false,reconnect=false;
 const read=async()=>{
  if(requests.signal.aborted||document.hidden)return;
  if(reading){queued=true;return;}
  reading=true;
  try{await refresh(requests.signal);}
  finally{
   reading=false;
   if(queued){queued=false;void read();}
  }
 };
 const schedule=()=>{
  if(scheduled!==undefined)return;
  scheduled=setTimeout(()=>{scheduled=undefined;void read();},100);
 };
 const startPolling=()=>{
  if(poll===undefined)poll=setInterval(()=>void read(),1000);
 };
 const stopPolling=()=>{clearInterval(poll);poll=undefined;};
 const disconnect=()=>{
  stream?.close();stream=undefined;
  stopPolling();
  clearTimeout(scheduled);scheduled=undefined;
 };
 const connect=()=>{
  if(document.hidden)return;
  startPolling();
  if(typeof EventSource==='undefined')return;
  const connection=new EventSource(api.eventsUrl(sessionId,cursor),{withCredentials:true});
  stream=connection;
  connection.onopen=()=>{
   if(stream!==connection)return;
   stopPolling();
   if(reconnect)schedule();
   reconnect=true;
  };
  connection.onerror=()=>{
   if(stream!==connection)return;
   reconnect=true;
   startPolling();
   schedule();
  };
  const receive=(message:MessageEvent<string>)=>{
   if(stream!==connection)return;
   let event:SessionEvent|null;
   try{event=JSON.parse(message.data) as SessionEvent|null;}catch{return;}
   if(event?.sessionId!==sessionId||!Number.isSafeInteger(event.seq)||event.seq<=cursor)return;
   cursor=event.seq;
   if(!event.textUpdate||!receiveText(event))schedule();
  };
  connection.onmessage=receive;
  for(const type of ['session','message','specialist','evidence','action','terminal']){
   connection.addEventListener(type,receive as EventListener);
  }
 };
 const visibility=()=>{
  disconnect();
  if(!document.hidden){connect();schedule();}
 };
 document.addEventListener('visibilitychange',visibility);
 connect();
 return ()=>{
  document.removeEventListener('visibilitychange',visibility);
  requests.abort();
  disconnect();
 };
}

/** Closing or choosing another target invalidates both pending opens and
 * already in-flight refreshes, even when the transport cannot be aborted. */
export class InspectionRequestGuard {
 private version=0;
 private controller:AbortController|undefined;
 cancel(){this.version++;this.controller?.abort();this.controller=undefined;}
 capture(){const version=this.version;return ()=>this.version===version;}
 begin(){
  this.cancel();const controller=new AbortController();this.controller=controller;
  const current=this.capture();
  return {signal:controller.signal,current:()=>current()&&!controller.signal.aborted};
 }
}
