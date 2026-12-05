import {createContext,useCallback,useContext,useEffect,useRef,useState} from 'react';
import {specialistActivity} from '../../shared/codex-activity';
import {specialistStepsForTurn,type SpecialistSteps} from '../../shared/specialist-steps';
import type {SessionSnapshot,SuperWorkspace} from '../../shared/contracts';
import {api} from './api';
import {CodexActivity} from './CodexActivity';
import {DeferredDisclosure} from './DisclosureSummary';
import {ExecutionDetailsOpen} from './InlineExecutionRecords';
import {ObjectReferencesProvider} from './AssistantMarkdown';
import {SpecialistTaskControls} from './SpecialistTaskControls';
import {TaskProgress} from './TaskProgress';
import {matchesSpecialistInspection,watchSpecialistExecution,type SpecialistInspectionTarget} from './specialistInspection';
import {WorkerExecutionTree} from './WorkerExecutionTree';
import {SpecialistStepRecords} from './SpecialistStepRecords';
import {pilotSpecialistTimeline} from './pilotSpecialistReplies';

export const ReplyExecutionSource=createContext<{
 projectId:string;
 connected:boolean;
 workspace?:SuperWorkspace|null;
 workerSnapshots?:ReadonlyMap<string,SessionSnapshot>;
} | undefined>(undefined);

export function TaskExecutionRecords({target,workerId,root,progress,live=false,hideChecklist=false,chronological=false,reportText}:{
 target:SpecialistInspectionTarget;workerId?:string;root?:string;progress?:SpecialistSteps;live?:boolean;hideChecklist?:boolean;
 chronological?:boolean;reportText?:string;
}){
 const {projectId,sessionId,taskId,roleId}=target;
 const source=useContext(ReplyExecutionSource);
 const open=useContext(ExecutionDetailsOpen);
 const snapshots=source?.workerSnapshots;
 const embedded=snapshots?.get(sessionId);
 const supplied=embedded&&matchesSpecialistInspection(embedded,target)?embedded:undefined;
 const key=JSON.stringify([projectId,sessionId,taskId,roleId]);
 const [record,setRecord]=useState<{key:string;snapshot?:SessionSnapshot;error?:true}>();
 const current=record?.key===key?record:undefined;
 const snapshot=supplied??current?.snapshot;
 const cursor=useRef(snapshot?.cursor??0);
 cursor.current=snapshot?.cursor??0;
 const reload=useCallback(async(signal?:AbortSignal)=>{
  if(!open||snapshots||projectId!==source?.projectId)return;
  try{
   const timeout=AbortSignal.timeout(12000);
   const next=await api.snapshot(sessionId,signal?AbortSignal.any([signal,timeout]):timeout,taskId);
   if(signal?.aborted)return;
   if(!matchesSpecialistInspection(next,{projectId,sessionId,taskId,roleId}))throw new Error('Execution identity changed');
   setRecord(previous=>previous?.key===key&&previous.snapshot&&previous.snapshot.cursor>next.cursor?previous:{key,snapshot:next});
  }catch{
   if(!signal?.aborted)setRecord({key,error:true});
  }
 },[open,snapshots,projectId,source?.projectId,sessionId,taskId,roleId,key]);
 useEffect(()=>{
  const request=new AbortController();
  void reload(request.signal);
  return ()=>request.abort();
 },[reload]);
 const state=snapshot?.superagent?.task.state;
 const running=live&&!!state&&!['completed','failed','cancelled'].includes(state);
 useEffect(()=>{
  if(!open||!source?.connected||snapshots||!running)return;
  return watchSpecialistExecution(sessionId,cursor.current,reload,()=>false);
 },[open,source?.connected,snapshots,running,sessionId,reload]);

 if(!open&&!snapshot)return null;
 if(!snapshot){
  if(snapshots)return <p className="execution-detail-note">这次执行没有可查看的记录。</p>;
  if(current?.error)return <div className="execution-detail-note" role="status">暂时无法读取这次执行记录。 <button type="button" className="text-button" onClick={()=>void reload()}>重试</button></div>;
  return <p className="execution-detail-note" role="status">正在读取执行记录…</p>;
 }
 const worker=source?.workspace?.workers.find(item=>item.id===workerId&&item.sessionId===sessionId&&
  item.roleId===roleId&&item.task.taskId===taskId);
 const canAct=!!worker&&running&&!!source?.connected&&!snapshots;
 const executionId=snapshot.superagent?.task.executionGoalId??taskId;
 const activity=chronological?pilotSpecialistTimeline(snapshot.ai,executionId,root):specialistActivity(snapshot.ai,executionId,root);
 const steps=hideChecklist?undefined:specialistStepsForTurn(progress??snapshot.ai?.specialistSteps,executionId,root);
 const originalRecords=<WorkerExecutionTree snapshot={snapshot} worker={worker} connected={canAct} onUpdated={()=>void reload()} compact/>;
 return <ObjectReferencesProvider resources={snapshot.resources} tasks={snapshot.ai?.agentRuns}>
  {canAct&&<SpecialistTaskControls snapshot={snapshot} connected={canAct} onUpdated={reload}/>}
  {steps?.steps.length?<SpecialistStepRecords progress={steps} activity={[]}/>
   :!hideChecklist&&<TaskProgress cards={snapshot.ai?.cards??[]} executionId={executionId} historical={!running}/>}
  {(chronological?activity.length>0:activity.some(item=>item.kind!=='text'))
   ? <><CodexActivity items={activity} live={canAct&&snapshot.ai?.status==='running'} reportText={reportText} stageSummary={chronological}/>
    <DeferredDisclosure className="reply-coordination-records" summary="原始执行记录">{originalRecords}</DeferredDisclosure>
   </>
   : originalRecords}
 </ObjectReferencesProvider>;
}
