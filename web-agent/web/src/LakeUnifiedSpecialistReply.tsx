import {useCallback,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import type {CodexActivityItem} from '../../shared/codex-activity';
import type {Message,SessionSnapshot,SpecialistReplyAuthor} from '../../shared/contracts';
import {currentSpecialistStep,specialistReplyPhaseForTurn,specialistStepsForTurn} from '../../shared/specialist-steps';
import {BlurCrossfade} from './components/ui/blur-crossfade';
import {CitedAnswer,type CitedAnswerLabels} from './components/ui/cited-answer-clean';
import {Glyph} from './Icons';
import {LakeAgentTrail} from './LakeAgentTrail';
import {LakeAIAnswer} from './LakeAIAnswer';
import {LiveTextMotionLabel} from './liveTextMotion';
import {continuePilotSpecialistTimeline,pilotSpecialistBinding,pilotSpecialistTimeline,pilotWorkerInvocation,specialistSnapshotMatches,type PilotSpecialistRow} from './pilotSpecialistReplies';
import {useSpecialistReply} from './PilotSpecialistConversation';
import type {SubscribePilotWorkerEvents} from './PilotWorkspace';
import {specialistElapsed} from './replyDurationState';
import {SpecialistStepRecords} from './SpecialistStepRecords';
import {SpecialistSummarySwitch} from './SpecialistSummarySwitch';
import {buildSpecialistDualSummary,type SpecialistSummaryView} from './specialistReportSummary';
import {pilotWorkerFailure} from './superPilotActivity';
import {TaskSpecialistAvatars} from './TaskSpecialistAvatars';
import {turnStatus} from './turnStatus';
import {buildUnifiedCitedReport,computeUnifiedLifecycleStage,deriveLiveSpecialistFinding,type UnifiedLiveSpecialistInput,type UnifiedSpecialistSourceInput} from './unifiedSpecialistModel';
import {usePageVisible} from './usePageVisible';
import {executionCard,nativeControlCard} from './workerExecutionModel';
import {quietCoordination} from './coordinationActivity';

const lakeCitedLabels:Partial<CitedAnswerLabels>={
 answerAria:'多专员联合结论',
 sourcesAria:'参与专员依据',
 sourceCount:count=>`${count} 位专员`,
 backedSummary:(cited,total)=>`共 ${total} 句结论，${cited} 句关联专员核查依据`,
 citedIn:(site,count)=>`${site} · 支撑其中 ${count} 处结论`,
 notCited:site=>`${site} · 已核查记录`,
 quoteFrom:site=>`${site} 原始核查摘要`,
 quoteCopied:'已复制该专员依据',
 copyQuote:'复制原文依据',
 copied:'已复制',
 openSource:'查看记录',
 closeSource:'收起',
 showMore:count=>`展开其余 ${count} 位专员`,
 readingSources:count=>`正在整合 ${count} 位专员依据`,
 writingAnswer:'正在输出联合结论',
};

function UnifiedSparkle(){
 return <svg viewBox="0 0 16 16" className="lake-unified-sparkle" aria-hidden="true">
  <path className="lake-unified-sparkle__big" d="M6.5 2.2c.2 0 .36.14.4.33.53 2.6 1.4 3.48 4 4.02a.4.4 0 0 1 0 .79c-2.6.53-3.47 1.4-4 4a.4.4 0 0 1-.8 0c-.53-2.6-1.4-3.47-4-4a.4.4 0 0 1 0-.79c2.6-.54 3.47-1.42 4-4.02a.4.4 0 0 1 .4-.33Z"/>
  <path className="lake-unified-sparkle__small" d="M12 9.6c.12 0 .22.08.25.2.28 1.3.72 1.75 2.03 2.03a.25.25 0 0 1 0 .49c-1.31.28-1.75.72-2.03 2.03a.25.25 0 0 1-.5 0c-.28-1.31-.72-1.75-2.03-2.03a.25.25 0 0 1 0-.49c1.31-.28 1.75-.73 2.03-2.03a.25.25 0 0 1 .25-.2Z"/>
 </svg>;
}

function UnifiedFold({open,children}:{open:boolean;children:ReactNode}){
 const [settledOpen,setSettledOpen]=useState(false);
 useLayoutEffect(()=>{
  if(!open){setSettledOpen(false);return;}
  if(typeof window==='undefined'||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
   setSettledOpen(true);
   return;
  }
  const raf=requestAnimationFrame(()=>setSettledOpen(true));
  return ()=>cancelAnimationFrame(raf);
 },[open]);
 if(!open)return null;
 return <div className="lake-unified-fold" data-open={settledOpen||undefined}><div className="lake-unified-fold__clip">{children}</div></div>;
}

function SpecialistRowMark({status}:{status:UnifiedLiveSpecialistInput['status']}){
 if(status==='done'){
  return <span className="lake-unified-mark" data-state="done" aria-hidden="true">
   <svg viewBox="0 0 16 16" width="14" height="14"><path d="M4.5 8.2L7 10.6L11.5 5.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
  </span>;
 }
 if(status==='waiting'){
  return <span className="lake-unified-mark" data-state="waiting" aria-hidden="true"/>;
 }
 if(status==='failed'){
  return <span className="lake-unified-mark" data-state="failed" aria-hidden="true">
   <svg viewBox="0 0 16 16" width="12" height="12"><path d="M5 5l6 6M11 5l-6 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>
  </span>;
 }
 return <span className="lake-unified-mark" data-state={status} aria-hidden="true">
  <svg viewBox="0 0 16 16" width="16" height="16">
   <circle className="lake-unified-mark__track" cx="8" cy="8" r="6"/>
   <circle className="lake-unified-mark__arc" cx="8" cy="8" r="6"/>
  </svg>
 </span>;
}

type ObservedWorkerState={
 live:UnifiedLiveSpecialistInput;
 settledSource?:UnifiedSpecialistSourceInput;
 observedRoot?:string;
 author:SpecialistReplyAuthor;
};

function useUnifiedRowState(
 row:PilotSpecialistRow,
 connected:boolean,
 visible:boolean,
 subscribeWorkerEvents?:SubscribePilotWorkerEvents,
 externalSnapshot?:SessionSnapshot,
 onObservedTurn?:(row:PilotSpecialistRow,root:string)=>void,
 onReportPresented?:(id:string)=>void,
):ObservedWorkerState{
 const subscribed=useSpecialistReply(row,connected&&!externalSnapshot,visible,subscribeWorkerEvents);
 const snapshot=externalSnapshot??subscribed?.snapshot;
 const available=externalSnapshot?connected:connected&&!subscribed?.failed;
 const binding=pilotSpecialistBinding(row);
 const prevTimelineRef=useRef<{binding:string;root?:string;items:CodexActivityItem[]}>(undefined);
 const statusSnapshot=snapshot&&specialistSnapshotMatches(row,snapshot)&&(!row.continuity||!!row.observedRootTurnId&&snapshot.ai?.rootTurnId===row.observedRootTurnId)?snapshot:undefined;
 const invocation=statusSnapshot&&pilotWorkerInvocation(row,statusSnapshot);
 const executionId=row.worker.task.executionGoalId??row.worker.task.taskId;
 const root=row.finalReport?.author?.rootTurnId??invocation?.rootTurnId??row.observedRootTurnId;
 const observedRoot=invocation?invocation.rootTurnId:row.observedRootTurnId;
 useLayoutEffect(()=>{
  if(observedRoot)onObservedTurn?.(row,observedRoot);
 },[observedRoot,onObservedTurn,row]);
 useLayoutEffect(()=>{
  if(row.finalReport?.id)onReportPresented?.(row.finalReport.id);
 },[row.finalReport?.id,onReportPresented]);

 const report=row.finalReport;
 const failure=report?undefined:pilotWorkerFailure(row.worker);
 const progress=report
  ?specialistStepsForTurn(report.specialistSteps,executionId,root)??specialistStepsForTurn(statusSnapshot?.ai?.specialistSteps,executionId,root)
  :specialistStepsForTurn(invocation?.view.specialistSteps,executionId,invocation?.rootTurnId);
 const priorItems=prevTimelineRef.current?.binding===binding&&prevTimelineRef.current.root===root?prevTimelineRef.current.items:undefined;
 const currentItems=report?.codexActivity??pilotSpecialistTimeline(statusSnapshot?.ai,executionId,root);
 const activity=continuePilotSpecialistTimeline(priorItems,currentItems);
 useLayoutEffect(()=>{
  if(activity.length)prevTimelineRef.current={binding,root,items:activity};
 },[binding,root,activity]);

 const latestSegment=activity.filter(item=>item.kind==='text'&&!!item.text.trim()).at(-1);
 const stageEnd=latestSegment?activity.lastIndexOf(latestSegment):-1;
 const hasTrailingTool=stageEnd>=0&&activity.slice(stageEnd+1).some(item=>item.kind!=='text'&&item.kind!=='task');
 const writing=specialistReplyPhaseForTurn(invocation?.view.specialistReplyPhase,executionId,root)==='writing';
 const checklistComplete=!!progress?.steps.length&&progress.steps.every(step=>step.status==='completed');
 const concluding=!report&&!failure&&!hasTrailingTool&&(
  checklistComplete&&(writing&&!!latestSegment||row.continuity==='terminal')||
  !!latestSegment&&!!buildSpecialistDualSummary(latestSegment.text,{streaming:true})
 );
 const nativeCalls=invocation?.view.cards.filter(card=>{
  const data=card.data as {stepId?:string;source?:string;taskId?:string;root_turn_id?:string;agentRunId?:string;childSessionId?:string}|undefined;
  return !!data?.stepId&&data.source!=='external_agent'&&data.taskId===executionId&&data.root_turn_id===root&&!data.agentRunId&&!data.childSessionId&&
   executionCard(card)&&!nativeControlCard(card)&&!quietCoordination(card)&&!['TodoWrite','todo_write','TodoRead'].includes(card.title??'');
 })??[];

 const turn=statusSnapshot?.ai?turnStatus(undefined,statusSnapshot.ai,statusSnapshot.ai.cards,statusSnapshot.ai.turnStartedAt??row.sourceCreatedAt,Date.now()):undefined;
 const activeStep=currentSpecialistStep(progress);
 const totalSteps=progress?.steps.length??0;
 const doneSteps=progress?.steps.filter(s=>s.status==='completed').length??0;
 const waiting=turn?.phase==='waiting'||['waiting_approval','waiting_input','waiting_external'].includes(row.activity.phase);
 const taskDone=report||row.worker.task.state==='completed';
 const status:UnifiedLiveSpecialistInput['status']=failure?'failed'
  :taskDone?'done'
  :waiting?'waiting'
  :!available||row.activity.phase==='tool'||activity.some(i=>i.kind!=='text'&&i.kind!=='task')||totalSteps>0?'running'
  :'thinking';
 const statusLabel=failure??(taskDone?'已完成'
  :waiting?(turn?.state??row.activity.label??'等待确认')
  :concluding?'正在整理结论'
  :activeStep?.title.trim()||row.worker.task.title.trim()||row.activity.label||'正在分析');
 const startMs=Date.parse(row.sourceCreatedAt),nowMs=Date.now();
 const elapsedMs=report?.author?.durationMs??(Number.isFinite(startMs)&&nowMs>=startMs?nowMs-startMs:undefined);
 const author=report?.author??(root?{...row.author,rootTurnId:root}:row.author);

 const live:UnifiedLiveSpecialistInput={
  id:binding,
  workerId:row.worker.id,
  name:row.author.name,
  roleId:row.author.roleId,
  avatarId:row.author.avatarId,
  execution:author.execution,
  taskTitle:row.worker.task.title.trim()||row.author.name,
  status,
  statusLabel,
  doneSteps,
  totalSteps,
  activeStepId:activeStep?.id,
  steps:progress,
  activity,
  nativeCalls,
  concluding,
  findingText:report?.text??latestSegment?.text,
  elapsedMs,
  updatedAt:row.activity.updatedAt,
  settled:!!report,
 };

 const settledSource=report?{
  id:row.worker.id,
  workerId:row.worker.id,
  name:report.author?.name??row.author.name,
  roleId:report.author?.roleId??row.author.roleId,
  avatarId:report.author?.avatarId??row.author.avatarId,
  execution:report.author?.execution??author.execution,
  taskTitle:row.worker.task.title.trim(),
  durationMs:report.author?.durationMs,
  text:report.text,
  createdAt:report.createdAt,
  message:report,
  steps:progress,
  activity,
 }:undefined;

 return {live,settledSource,observedRoot,author};
}

function UnifiedWorkerObserver({
 row,connected,visible,subscribeWorkerEvents,externalSnapshot,onObservedTurn,onReportPresented,onState,
}:{
 row:PilotSpecialistRow;
 connected:boolean;
 visible:boolean;
 subscribeWorkerEvents?:SubscribePilotWorkerEvents;
 externalSnapshot?:SessionSnapshot;
 onObservedTurn?:(row:PilotSpecialistRow,root:string)=>void;
 onReportPresented?:(id:string)=>void;
 onState?:(workerId:string,state:ObservedWorkerState)=>void;
}){
 const state=useUnifiedRowState(row,connected,visible,subscribeWorkerEvents,externalSnapshot,onObservedTurn,onReportPresented);
 const lastAct=state.live.activity.at(-1);
 const signature=JSON.stringify([
  state.observedRoot,
  state.live.id,
  state.live.status,
  state.live.statusLabel,
  state.live.doneSteps,
  state.live.totalSteps,
  state.live.activeStepId,
  state.live.concluding,
  state.live.findingText,
  state.live.settled,
  state.live.activity.length,
  lastAct?.id,
  lastAct&&'status' in lastAct?lastAct.status:undefined,
  state.live.nativeCalls.length,
  state.settledSource?.id,
  state.settledSource?.text,
  state.settledSource?.durationMs,
 ]);
 const latestRef=useRef(state);
 latestRef.current=state;
 useLayoutEffect(()=>{
  onState?.(row.worker.id,latestRef.current);
 },[row.worker.id,signature,onState]);
 return null;
}

/** Single unified reply host for multi-specialist turns (stages 1-3 card -> BlurCrossfade -> frameless CitedAnswer). */
export function LakeUnifiedSpecialistReply({
 rows,
 savedReports=[],
 jointSummaryText,
 jointSummarizing=false,
 sessionId,
 connected=true,
 subscribeWorkerEvents,
 workerSnapshots,
 onObservedTurn,
 onReportPresented,
 onSpecialist,
 onInspectProcess,
 taskLabels,
 archivedReportsNode,
}: {
 rows:readonly PilotSpecialistRow[];
 savedReports?:readonly Message[];
 jointSummaryText?:string;
 jointSummarizing?:boolean;
 sessionId:string;
 connected?:boolean;
 subscribeWorkerEvents?:SubscribePilotWorkerEvents;
 workerSnapshots?:ReadonlyMap<string,SessionSnapshot>;
 onObservedTurn?:(row:PilotSpecialistRow,root:string)=>void;
 onReportPresented?:(id:string)=>void;
 onSpecialist?:(author:SpecialistReplyAuthor)=>void;
 onInspectProcess?:()=>void;
 taskLabels?:ReadonlyMap<string,string>;
 archivedReportsNode?:ReactNode;
}){
 const visible=usePageVisible();
 const descId=useId();
 const [liveStates,setLiveStates]=useState<ReadonlyMap<string,ObservedWorkerState>>(()=>new Map());
 const [expandedWorkerId,setExpandedWorkerId]=useState<string|null>(null);
 const [showArchivedProcess,setShowArchivedProcess]=useState(false);
 const [summaryView,setSummaryView]=useState<SpecialistSummaryView>('concise');

 const handleWorkerState=useCallback((workerId:string,next:ObservedWorkerState)=>{
  setLiveStates(prev=>{
   const cur=prev.get(workerId);
   if(cur===next)return prev;
   const copy=new Map(prev);
   copy.set(workerId,next);
   return copy;
  });
 },[]);

 // Build deterministic baseline list synchronously for SSR + first paint, overlay live observed state when mounted.
 const liveItems:UnifiedLiveSpecialistInput[]=rows.map(row=>{
  const observed=liveStates.get(row.worker.id);
  if(observed)return observed.live;
  const externalSnap=workerSnapshots?.get(row.worker.sessionId);
  const statusSnap=externalSnap&&specialistSnapshotMatches(row,externalSnap)?externalSnap:undefined;
  const executionId=row.worker.task.executionGoalId??row.worker.task.taskId;
  const root=row.finalReport?.author?.rootTurnId??statusSnap?.ai?.rootTurnId??row.observedRootTurnId;
  const steps=row.finalReport
   ?specialistStepsForTurn(row.finalReport.specialistSteps,executionId,root)
   :specialistStepsForTurn(statusSnap?.ai?.specialistSteps,executionId,root);
  const activity=row.finalReport?.codexActivity??pilotSpecialistTimeline(statusSnap?.ai,executionId,root);
  const latestSeg=activity.filter(i=>i.kind==='text'&&!!i.text.trim()).at(-1);
  const totalSteps=steps?.steps.length??0;
  const doneSteps=steps?.steps.filter(s=>s.status==='completed').length??0;
  const failure=row.finalReport?undefined:pilotWorkerFailure(row.worker);
  const waiting=['waiting_approval','waiting_input','waiting_external'].includes(row.activity.phase);
  const done=!!row.finalReport||row.worker.task.state==='completed';
  const status:UnifiedLiveSpecialistInput['status']=failure?'failed'
   :done?'done'
   :waiting?'waiting'
   :totalSteps>0||activity.some(i=>i.kind!=='text'&&i.kind!=='task')||row.activity.phase==='tool'?'running'
   :'thinking';
  return {
   id:pilotSpecialistBinding(row),
   workerId:row.worker.id,
   name:row.author.name,
   roleId:row.author.roleId,
   avatarId:row.author.avatarId,
   execution:row.author.execution,
   taskTitle:taskLabels?.get(row.worker.id)||row.worker.task.title.trim()||row.author.name,
   status,
   statusLabel:failure??(done?'已完成':waiting?row.activity.label:(currentSpecialistStep(steps)?.title||row.worker.task.title.trim()||row.activity.label||'正在分析')),
   doneSteps,
   totalSteps,
   activeStepId:currentSpecialistStep(steps)?.id,
   steps,
   activity,
   nativeCalls:[],
   findingText:row.finalReport?.text??latestSeg?.text,
   settled:!!row.finalReport,
  };
 });

 const savedAsLive:UnifiedLiveSpecialistInput[]=savedReports
  .filter(msg=>!rows.some(r=>r.finalReport?.id===msg.id))
  .map(msg=>{
   const author=msg.author!;
   return {
    id:`saved:${msg.id}`,
    workerId:author.workerId,
    name:author.name,
    roleId:author.roleId,
    avatarId:author.avatarId,
    execution:author.execution,
    taskTitle:taskLabels?.get(author.workerId)||author.name,
    status:'done',
    statusLabel:'已完成',
    doneSteps:msg.specialistSteps?.steps.filter(s=>s.status==='completed').length??0,
    totalSteps:msg.specialistSteps?.steps.length??0,
    steps:msg.specialistSteps,
    activity:msg.codexActivity??[],
    nativeCalls:[],
    findingText:msg.text,
    elapsedMs:author.durationMs,
    settled:true,
   };
  });

 const allLiveItems=[...liveItems,...savedAsLive];
 const stage=computeUnifiedLifecycleStage(allLiveItems,{
  hasJointConclusion:!!jointSummaryText?.trim(),
  jointSummarizing,
 });
 const wasWorkingRef=useRef(stage!=='settled');
 if(stage!=='settled')wasWorkingRef.current=true;
 const revealConsumedRef=useRef(false);
 const [revealDone,setRevealDone]=useState(()=>stage==='settled');
 const shouldAnimateReveal=stage==='settled'&&wasWorkingRef.current&&connected&&!revealConsumedRef.current;
 const handleRevealChange=useCallback((revealing:boolean)=>{
  if(!revealing){
   revealConsumedRef.current=true;
   setRevealDone(true);
  }else{
   setRevealDone(false);
  }
 },[]);
 const handleSummaryViewChange=useCallback((view:SpecialistSummaryView)=>{
  revealConsumedRef.current=true;
  setRevealDone(true);
  setSummaryView(view);
 },[]);

 const sourceInputs:UnifiedSpecialistSourceInput[]=[
  ...rows.flatMap((row,index)=>{
   const observed=liveStates.get(row.worker.id);
   if(observed?.settledSource)return [observed.settledSource];
   if(!row.finalReport)return [];
   const item=liveItems[index]!;
   return [{
    id:row.worker.id,
    workerId:row.worker.id,
    name:row.finalReport.author?.name??row.author.name,
    roleId:row.finalReport.author?.roleId??row.author.roleId,
    avatarId:row.finalReport.author?.avatarId??row.author.avatarId,
    execution:row.finalReport.author?.execution??row.author.execution,
    taskTitle:item.taskTitle,
    durationMs:row.finalReport.author?.durationMs,
    text:row.finalReport.text,
    createdAt:row.finalReport.createdAt,
    message:row.finalReport,
    steps:item.steps,
    activity:item.activity,
   }];
  }),
  ...savedReports
   .filter(msg=>!rows.some(r=>r.finalReport?.id===msg.id))
   .map(msg=>({
    id:msg.author?.workerId||msg.id,
    workerId:msg.author?.workerId||msg.id,
    name:msg.author?.name??'专员',
    roleId:msg.author?.roleId,
    avatarId:msg.author?.avatarId,
    execution:msg.author?.execution,
    taskTitle:taskLabels?.get(msg.author?.workerId??'')||msg.author?.name,
    durationMs:msg.author?.durationMs,
    text:msg.text,
    createdAt:msg.createdAt,
    message:msg,
    steps:msg.specialistSteps,
    activity:msg.codexActivity,
   })),
 ];

 const citedModel=stage==='settled'&&sourceInputs.length
  ?buildUnifiedCitedReport(sourceInputs,{jointSummaryText})
  :undefined;
 const findings=allLiveItems
  .map(deriveLiveSpecialistFinding)
  .filter((f):f is NonNullable<typeof f>=>!!f)
  .slice(-4);

 const members=allLiveItems.map(item=>({
  key:item.workerId||item.id,
  roleId:item.roleId,
  name:item.name,
  moving:stage!=='settled'&&item.status!=='done'&&item.status!=='failed',
 }));

 const durationText=specialistElapsed(citedModel?.totalDurationMs);
 const totalDoneSteps=allLiveItems.reduce((sum,item)=>sum+(item.totalSteps>0?item.doneSteps:item.status==='done'?1:0),0);
 const totalPlannedSteps=allLiveItems.reduce((sum,item)=>sum+(item.totalSteps>0?item.totalSteps:1),0);
 const crossfadeId=stage==='settled'
  ?(summaryView==='detailed'&&citedModel?.hasDualView?'answer:detailed':'answer')
  :'working';
 const activeCopyText=citedModel
  ?(summaryView==='concise'?citedModel.copyText.concise:citedModel.copyText.detailed)
  :'';
 const firstReport=sourceInputs[0]?.message;

 return <section className="ai-chat-message ai-role-assistant pilot-specialist-reply lake-unified-specialist-reply"
  data-unified-stage={stage} aria-label={`Pilot 协同 ${allLiveItems.length} 位专员的联合回复`}>
  {rows.map(row=><UnifiedWorkerObserver
   key={row.worker.id}
   row={row}
   connected={connected}
   visible={visible}
   subscribeWorkerEvents={subscribeWorkerEvents}
   externalSnapshot={workerSnapshots?.get(row.worker.sessionId)}
   onObservedTurn={onObservedTurn}
   onReportPresented={onReportPresented}
   onState={handleWorkerState}
  />)}

  <div className="response-identity">
   <TaskSpecialistAvatars members={members} descriptionId={descId} connected={connected} inline/>
   <strong>
    {stage!=='settled'
     ?<LiveTextMotionLabel active={connected} glow leading className="reply-author-name-motion">Pilot 联合专员</LiveTextMotionLabel>
     :'Pilot 联合专员'}
   </strong>
   <span className="reply-timing-meta">
    {stage==='settled'
     ?<button type="button" className="turn-duration-toggle" aria-expanded={showArchivedProcess}
       onClick={()=>{if(!showArchivedProcess)onInspectProcess?.();setShowArchivedProcess(v=>!v);}}>
       <span>{`${allLiveItems.length} 位专员${durationText?` · 用时 ${durationText}`:''}`}</span>
       <Glyph name="next" size={12} className="turn-duration-chevron"/>
      </button>
     :<span>{stage==='thinking'?`正在拆解 ${allLiveItems.length} 项专项任务`:stage==='synthesizing'?`正在汇总 ${allLiveItems.length} 位专员结果`:`协同 ${allLiveItems.length} 位专员并行排查`}</span>}
   </span>
   {stage==='settled'&&citedModel?.hasDualView&&(
    <SpecialistSummarySwitch value={summaryView} onChange={handleSummaryViewChange}/>
   )}
  </div>

  <div className="pilot-specialist-reply-content">
   <div className="pilot-specialist-reply-body">
    <BlurCrossfade id={crossfadeId} morph="height" inlineStyles={false} disabled={!connected} className="lake-reply-crossfade">
     {stage!=='settled'?(
      <div className="ai-card ai-message">
       <div className="lake-unified-card">
        <div className="lake-unified-card__head">
         <span className="lake-unified-card__title">
          {stage==='thinking'?'思考并拆解协同排查路径':`协同排查 · ${allLiveItems.length} 位专员`}
         </span>
         <span className="lake-unified-card__count">{totalDoneSteps}/{totalPlannedSteps}</span>
        </div>

        <div className="lake-unified-card__rows">
         {allLiveItems.map(item=>{
          const expanded=expandedWorkerId===item.workerId||item.status==='waiting';
          const hasDetails=item.totalSteps>0||item.activity.some(a=>a.kind!=='text'&&a.kind!=='task');
          return <div key={item.id} className="lake-unified-specialist-row" data-worker-id={item.workerId} data-state={item.status}>
           <button type="button" className="lake-unified-specialist-btn" aria-expanded={expanded}
            onClick={()=>{
             if(!expanded)onInspectProcess?.();
             setExpandedWorkerId(cur=>cur===item.workerId?null:item.workerId);
            }}>
            <SpecialistRowMark status={item.status}/>
            <strong className="lake-unified-specialist-name">{item.name}</strong>
            <span className="lake-unified-specialist-status">{item.statusLabel}</span>
            <span className="lake-unified-specialist-meta">
             {item.status==='waiting'
              ?<span className="lake-unified-badge" data-tone="warning">待确认</span>
              :<span>{item.totalSteps>0?`${item.doneSteps}/${item.totalSteps}`:item.status==='done'?'已完成':'执行中'}</span>}
            </span>
           </button>
           <UnifiedFold open={expanded&&hasDetails}>
            <div className="lake-unified-subtrail">
             <LakeAgentTrail progress={item.steps} activeId={item.activeStepId} activity={item.activity}
              nativeCalls={item.nativeCalls} live={connected&&item.status==='running'} fallbackToActivity defaultCollapseSubsteps={!item.totalSteps}/>
            </div>
           </UnifiedFold>
          </div>;
         })}
        </div>

        {findings.length>0&&(
         <div className="lake-unified-findings">
          <div className="lake-unified-findings__label">实时汇总线索</div>
          {findings.map(finding=>(
           <div key={finding.id} className="lake-unified-finding">
            <span className="lake-unified-badge" data-tone={finding.severity}>{finding.badge}</span>
            <span className="lake-unified-finding__text"><strong>{finding.name}：</strong>{finding.text}</span>
           </div>
          ))}
         </div>
        )}
       </div>

       {stage==='synthesizing'&&(
        <div className="lake-concise-pending-row">
         <UnifiedSparkle/>
         <p className="lake-concise-pending" role="status">正在合并 {allLiveItems.length} 位专员证据并汇总结论…</p>
        </div>
       )}
      </div>
     ):(
      <LakeAIAnswer sessionId={sessionId} id={firstReport?.id} text={activeCopyText} createdAt={firstReport?.createdAt} streaming={shouldAnimateReveal&&!revealDone} animate={wasWorkingRef.current} showActions>
       <UnifiedFold open={showArchivedProcess}>
        <div className="lake-unified-archive">
         {sourceInputs.map(src=>(
          <div key={src.id} className="lake-unified-subtrail">
           <SpecialistStepRecords progress={src.steps} activity={[...(src.activity??[])]} reportText={src.text} chronological/>
          </div>
         ))}
        </div>
       </UnifiedFold>
       {citedModel&&(
        <CitedAnswer
         inlineStyles={false}
         frameless
         hideHead
         animate={shouldAnimateReveal}
         onRevealChange={handleRevealChange}
         className="lake-cited-answer"
         segments={summaryView==='concise'?citedModel.conciseSegments:citedModel.detailedSegments}
         sources={citedModel.sources}
         labels={lakeCitedLabels}
         onOpenSource={src=>{
          const match=sourceInputs.find(s=>s.id===src.id);
          if(match?.message?.author)onSpecialist?.(match.message.author);
         }}
        />
       )}
      </LakeAIAnswer>
     )}
    </BlurCrossfade>
   </div>
  </div>
  {archivedReportsNode}
 </section>;
}
