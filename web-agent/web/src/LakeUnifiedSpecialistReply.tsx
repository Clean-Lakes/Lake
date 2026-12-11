import {Fragment,useCallback,useContext,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type ReactNode,type RefObject} from 'react';
import type {CodexActivityItem} from '../../shared/codex-activity';
import {AgentBackendLogo} from './AgentBackendLogo';
import type {Message,Resource,SessionSnapshot,SpecialistReplyAuthor} from '../../shared/contracts';
import {currentSpecialistStep,specialistReplyPhaseForTurn,specialistStepsForTurn,type SpecialistSteps} from '../../shared/specialist-steps';
import {AssistantMarkdown} from './AssistantMarkdown';
import {BlurCrossfade} from './components/ui/blur-crossfade';
import {CitedAnswer,type CitedAnswerLabels} from './components/ui/cited-answer-clean';
import {revealConversationPreview} from './followScroll';
import {Glyph,ResourceIcon} from './Icons';
import {InlineExecutionRecords} from './InlineExecutionRecords';
import {LakeAgentTrail} from './LakeAgentTrail';
import {LakeAIAnswer} from './LakeAIAnswer';
import {continuePilotSpecialistTimeline,pilotSpecialistBinding,pilotSpecialistTimeline,pilotWorkerInvocation,specialistSnapshotMatches,type PilotSpecialistRow} from './pilotSpecialistReplies';
import {useSpecialistReply} from './PilotSpecialistConversation';
import type {SubscribePilotWorkerEvents} from './PilotWorkspace';
import {specialistElapsed} from './replyDurationState';
import {ReplyIdentity,type AssistantIdentity} from './ReplyIdentity';
import {ReplyFooter,ReplyProcessContext} from './ReplyFooter';
import {buildResourceNicknameResolver,resolveResourceNicknamesText,splitResourceNicknameParts,type ResourceNicknameLookup,type ResourceNicknameResolver} from './resourceDisplay';
import {buildSpecialistDualSummary} from './specialistReportSummary';
import {pilotWorkerFailure} from './superPilotActivity';
import {StatusText} from './StatusText';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import {compareTime} from './timeline';
import {turnStatus} from './turnStatus';
import {buildUnifiedCitedReport,computeUnifiedLifecycleStage,deriveLiveSpecialistFinding,unifiedSpecialistOutcome,type JointSummaryProgress,type UnifiedLiveSpecialistInput,type UnifiedSpecialistSourceInput} from './unifiedSpecialistModel';
import {usePageVisible} from './usePageVisible';
import {executionCard,nativeControlCard} from './workerExecutionModel';
import {quietCoordination} from './coordinationActivity';

const lakeCitedLabels:Partial<CitedAnswerLabels>={
 answerAria:'多专员联合结论',
 sourcesAria:'参与专员依据',
 sourceCount:count=>`${count} 位专员`,
 backedSummary:(cited,total)=>total>0?`共 ${total} 句结论，${cited} 句关联专员核查依据`:'',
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

function runtimeLabel(execution?:SpecialistReplyAuthor['execution']):string|undefined{
 if(!execution)return undefined;
 if(execution.kind==='acp'){
  if(execution.agent==='claude-code')return 'Claude Code';
  if(execution.agent==='codex')return 'Codex';
  return execution.agent;
 }
 return undefined;
}

function ResourceNicknameText({text,resolver}:{text:string;resolver:ResourceNicknameResolver}){
 const parts=splitResourceNicknameParts(text,resolver);
 return <>
  {parts.map((part,idx)=>part.kind==='resource'?(
   <span key={idx} className="lake-resource-nickname" data-resource-id={part.resource.id} title={part.resource.description||part.resource.name}>
    <ResourceIcon kind={part.resource.jumpServer?'jumpserver':part.resource.kind} size={11}/>
    <span>{part.resource.name}</span>
   </span>
  ):(
   <Fragment key={idx}>{part.text}</Fragment>
  ))}
 </>;
}

function mapStepNicknames(steps:SpecialistSteps|undefined,resolver:ResourceNicknameResolver):SpecialistSteps|undefined{
 if(!steps)return undefined;
 let changed=false;
 const mapped=steps.steps.map(step=>{
  const nextTitle=resolveResourceNicknamesText(step.title,resolver);
  if(nextTitle===step.title)return step;
  changed=true;
  return {...step,title:nextTitle};
 });
 return changed?{...steps,steps:mapped}:steps;
}

function UnifiedSparkle(){
 return <svg viewBox="0 0 16 16" className="lake-unified-sparkle" aria-hidden="true">
  <path className="lake-unified-sparkle__big" d="M6.5 2.2c.2 0 .36.14.4.33.53 2.6 1.4 3.48 4 4.02a.4.4 0 0 1 0 .79c-2.6.53-3.47 1.4-4 4a.4.4 0 0 1-.8 0c-.53-2.6-1.4-3.47-4-4a.4.4 0 0 1 0-.79c2.6-.54 3.47-1.42 4-4.02a.4.4 0 0 1 .4-.33Z"/>
  <path className="lake-unified-sparkle__small" d="M12 9.6c.12 0 .22.08.25.2.28 1.3.72 1.75 2.03 2.03a.25.25 0 0 1 0 .49c-1.31.28-1.75.72-2.03 2.03a.25.25 0 0 1-.5 0c-.28-1.31-.72-1.75-2.03-2.03a.25.25 0 0 1 0-.49c1.31-.28 1.75-.73 2.03-2.03a.25.25 0 0 1 .25-.2Z"/>
 </svg>;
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
 if(status==='incomplete'||status==='reported'){
  return <span className="lake-unified-mark" data-state={status} aria-hidden="true">
   <Glyph name={status==='reported'?'document':'circleAlert'} size={12}/>
  </span>;
 }
 if(status==='failed'){
  return <span className="lake-unified-mark" data-state="failed" aria-hidden="true">
   <svg viewBox="0 0 16 16" width="12" height="12"><path d="M5 5l6 6M11 5l-6 6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>
  </span>;
 }
 return <span className="lake-unified-mark" data-state={status} aria-hidden="true">
  <svg viewBox="0 0 16 16" width="14" height="14">
   <circle className="lake-unified-mark__track" cx="8" cy="8" r="5.8"/>
   <circle className="lake-unified-mark__arc" cx="8" cy="8" r="5.8"/>
  </svg>
 </span>;
}

function useSmoothHeightGlide(boxRef:RefObject<HTMLDivElement|null>,innerRef:RefObject<HTMLDivElement|null>){
 const prevH=useRef(0);
 useLayoutEffect(()=>{
  const box=boxRef.current;
  const inner=innerRef.current;
  if(!box||!inner||typeof ResizeObserver==='undefined')return;
  let timer=0;
  const reduced=()=>typeof window!=='undefined'&&!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const measure=()=>{
   const nextH=Math.ceil(inner.offsetHeight);
   if(nextH<=0)return;
   if(inner.querySelector('.lake-unified-fold[data-animating="true"]')){
    window.clearTimeout(timer);
    box.style.height='';
    prevH.current=nextH;
    return;
   }
   const oldH=prevH.current;
   if(oldH<=0){
    prevH.current=nextH;
    return;
   }
   if(reduced()||Math.abs(nextH-oldH)<2){
    prevH.current=nextH;
    return;
   }
   if(box.closest('[data-busy]')){
    prevH.current=nextH;
    return;
   }
   const fromH=Math.ceil(box.getBoundingClientRect().height)||oldH;
   prevH.current=nextH;
   window.clearTimeout(timer);
   box.style.transition='none';
   box.style.height=`${fromH}px`;
   void box.offsetHeight;
   box.style.transition='';
   box.style.height=`${nextH}px`;
   timer=window.setTimeout(()=>{
    box.style.height='';
   },300);
  };
  measure();
  const ro=new ResizeObserver(measure);
  ro.observe(inner);
  return ()=>{
   ro.disconnect();
   window.clearTimeout(timer);
   box.style.height='';
   box.style.transition='';
  };
 },[boxRef,innerRef]);
}

function UnifiedFold({open,keepMounted=false,children}:{open:boolean;keepMounted?:boolean;children:ReactNode}){
 const foldRef=useRef<HTMLDivElement>(null);
 const [rendered,setRendered]=useState(()=>keepMounted||open);
 const [shown,setShown]=useState(()=>open);
 const [animating,setAnimating]=useState(false);

 useEffect(()=>{
  const reduced=typeof window!=='undefined'&&!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if(reduced){
   setRendered(keepMounted||open);
   setShown(open);
   setAnimating(false);
   return;
  }
  if(open){
   setAnimating(true);
   setRendered(true);
   let raf1=0;
   let raf2=0;
   let doneTimer=0;
   raf1=window.requestAnimationFrame(()=>{
    void foldRef.current?.offsetHeight;
    raf2=window.requestAnimationFrame(()=>{
     setShown(true);
     doneTimer=window.setTimeout(()=>setAnimating(false),300);
    });
   });
   return ()=>{
    window.cancelAnimationFrame(raf1);
    window.cancelAnimationFrame(raf2);
    window.clearTimeout(doneTimer);
   };
  }
  if(!rendered){
   setShown(false);
   setAnimating(false);
   return;
  }
  setAnimating(true);
  setShown(false);
  const closeTimer=window.setTimeout(()=>{
   setAnimating(false);
   if(!keepMounted)setRendered(false);
  },280);
  return ()=>window.clearTimeout(closeTimer);
 },[open,keepMounted,rendered]);

 if(!rendered)return null;
 return <div ref={foldRef} className="lake-unified-fold" data-open={shown?'true':undefined} data-animating={animating?'true':undefined} inert={!shown||undefined}>
  <div className="lake-unified-fold__clip">{children}</div>
 </div>;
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
 allowTaskFallback=true,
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
 const outcome=unifiedSpecialistOutcome(row.worker.task,report,pilotWorkerFailure(row.worker));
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
 const concluding=!outcome&&!hasTrailingTool&&(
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
 const status:UnifiedLiveSpecialistInput['status']=outcome?.status??(waiting?'waiting'
  :!available||row.activity.phase==='tool'||activity.some(i=>i.kind!=='text'&&i.kind!=='task')||totalSteps>0?'running'
  :'thinking');
 const idleLabel=allowTaskFallback&&row.worker.task.title.trim()?row.worker.task.title.trim()
  :(row.activity.label&&row.activity.label!=='思考中'?row.activity.label:'正在接入只读通道');
 const statusLabel=outcome?.statusLabel??(waiting?(turn?.state??row.activity.label??'等待确认')
  :concluding?'正在整理结论'
  :activeStep?.title.trim()||idleLabel);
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
 row,connected,visible,subscribeWorkerEvents,externalSnapshot,onObservedTurn,onReportPresented,onState,allowTaskFallback,
}:{
 row:PilotSpecialistRow;
 connected:boolean;
 visible:boolean;
 subscribeWorkerEvents?:SubscribePilotWorkerEvents;
 externalSnapshot?:SessionSnapshot;
 onObservedTurn?:(row:PilotSpecialistRow,root:string)=>void;
 onReportPresented?:(id:string)=>void;
 onState?:(workerId:string,state:ObservedWorkerState)=>void;
 allowTaskFallback:boolean;
}){
 const state=useUnifiedRowState(row,connected,visible,subscribeWorkerEvents,externalSnapshot,onObservedTurn,onReportPresented,allowTaskFallback);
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

/** Single unified reply host for multi-specialist turns (live Scheme 1 card -> BlurCrossfade -> Scheme A frameless CitedAnswer + unified bottom bar). */
export function LakeUnifiedSpecialistReply({
 rows,
 savedReports=[],
 jointSummaryText,
 jointSummaryProgress,
 conclusionEntryId,
 footerReportId,
 embeddedInLakeReply=false,
 assistantIdentity,
 resources,
 resourceNicknames,
 dispatchText,
 sessionId,
 connected=true,
 subscribeWorkerEvents,
 workerSnapshots,
 onObservedTurn,
 onReportPresented,
 onSpecialist,
 onInspectProcess,
 taskLabels,
}:{
 rows:readonly PilotSpecialistRow[];
 savedReports?:readonly Message[];
 jointSummaryText?:string;
 jointSummaryProgress?:JointSummaryProgress;
 conclusionEntryId?:string;
 footerReportId?:string;
 embeddedInLakeReply?:boolean;
 assistantIdentity?:AssistantIdentity;
 resources?:readonly Resource[];
 resourceNicknames?:ResourceNicknameLookup;
 dispatchText?:string;
 sessionId:string;
 connected?:boolean;
 subscribeWorkerEvents?:SubscribePilotWorkerEvents;
 workerSnapshots?:ReadonlyMap<string,SessionSnapshot>;
 onObservedTurn?:(row:PilotSpecialistRow,root:string)=>void;
 onReportPresented?:(id:string)=>void;
 onSpecialist?:(author:SpecialistReplyAuthor)=>void;
 onInspectProcess?:()=>void;
 taskLabels?:ReadonlyMap<string,string>;
}){
 const visible=usePageVisible();
 const processId=useId();
 const glideBoxRef=useRef<HTMLDivElement>(null);
 const glideInnerRef=useRef<HTMLDivElement>(null);
 const reportPreviewRef=useRef<HTMLDivElement>(null);
 const cancelPreviewReveal=useRef<(()=>void)|undefined>(undefined);
 useEffect(()=>()=>cancelPreviewReveal.current?.(),[]);
 useSmoothHeightGlide(glideBoxRef,glideInnerRef);

 const [liveStates,setLiveStates]=useState<ReadonlyMap<string,ObservedWorkerState>>(()=>new Map());
 const [expandedWorkerId,setExpandedWorkerId]=useState<string|null>(null);
 const [showProcess,setShowProcess]=useState(false);
 const {footer:coordinationFooter}=useContext(ReplyProcessContext);

 const distinctTaskCount=new Set(rows.map(r=>r.worker.task.title.trim()).filter(Boolean)).size;
 const allowTaskFallback=distinctTaskCount>1;

 const targetResourceIds=useMemo(()=>rows.flatMap(r=>(r.worker.task.resources??[]).flatMap(res=>res.assetRef?[res.assetRef]:[])),[rows]);
 const resolver=useMemo(()=>resourceNicknames?.({targetResourceIds,dispatchText})
  ??buildResourceNicknameResolver({resources,targetResourceIds,dispatchText}),
  [resourceNicknames,resources,targetResourceIds,dispatchText]);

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
  const outcome=unifiedSpecialistOutcome(row.worker.task,row.finalReport,pilotWorkerFailure(row.worker));
  const waiting=['waiting_approval','waiting_input','waiting_external'].includes(row.activity.phase);
  const status:UnifiedLiveSpecialistInput['status']=outcome?.status??(waiting?'waiting'
   :totalSteps>0||activity.some(i=>i.kind!=='text'&&i.kind!=='task')||row.activity.phase==='tool'?'running'
   :'thinking');
  const activeTitle=currentSpecialistStep(steps)?.title?.trim();
  const fallbackIdle=allowTaskFallback&&row.worker.task.title.trim()
   ?row.worker.task.title.trim()
   :(row.activity.label&&row.activity.label!=='思考中'?row.activity.label:'正在接入只读通道');
  return {
   id:pilotSpecialistBinding(row),
   workerId:row.worker.id,
   name:row.author.name,
   roleId:row.author.roleId,
   avatarId:row.author.avatarId,
   execution:row.author.execution,
   taskTitle:taskLabels?.get(row.worker.id)||row.worker.task.title.trim()||row.author.name,
   status,
   statusLabel:outcome?.statusLabel??(waiting?(row.activity.label||'等待确认'):(activeTitle||fallbackIdle)),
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
    ...unifiedSpecialistOutcome(undefined,msg)!,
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
 const hasJointConclusion=!!jointSummaryText?.trim();
 const stage=computeUnifiedLifecycleStage(allLiveItems,{
  hasJointConclusion,
  jointSummaryProgress,
 });
 const wasWorkingRef=useRef(stage!=='settled');
 if(stage!=='settled')wasWorkingRef.current=true;
 const shouldAnimateReveal=stage==='settled'&&wasWorkingRef.current&&connected;

 const sourceInputs:UnifiedSpecialistSourceInput[]=[
  ...rows.flatMap((row,index)=>{
   const observed=liveStates.get(row.worker.id);
   if(observed?.settledSource&&observed.settledSource.message?.id===row.finalReport?.id)return [observed.settledSource];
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
 // The live roster is in dispatch order. On reopen only the saved reports
 // remain, so assign numbers consistently from their saved publication order.
 sourceInputs.sort((a,b)=>compareTime(a.createdAt??'',b.createdAt??'')||
  (a.message?.id??a.id).localeCompare(b.message?.id??b.id));

 const formatNickname=useCallback((text:string)=>resolveResourceNicknamesText(text,resolver),[resolver]);
 const citedModel=stage==='settled'&&sourceInputs.length
  ?buildUnifiedCitedReport(sourceInputs,{jointSummaryText,formatText:formatNickname})
  :undefined;
 const sourceById=new Map(sourceInputs.map(source=>[source.id,source]));
 const citedSources=citedModel?.sources.map(source=>{
  const input=sourceById.get(source.id);
  if(!input)return source;
  const mappedSteps=mapStepNicknames(input.steps,resolver);
  const totalStepCount=mappedSteps?.steps.length??0;
  const doneStepCount=mappedSteps?.steps.filter(s=>s.status==='completed').length??0;
  const hasOps=!!input.activity?.some(a=>a.kind!=='text'&&a.kind!=='task');
  const extra=(totalStepCount>0||hasOps)?(
   <div className="lake-cited-steps">
    <div className="lake-cited-steps__head">
     <span className="lake-cited-steps__label">执行步骤</span>
     {totalStepCount>0&&<span className="lake-cited-steps__count">{doneStepCount}/{totalStepCount}</span>}
    </div>
    <LakeAgentTrail progress={mappedSteps} activity={[...(input.activity??[])]} live={false} fallbackToActivity defaultCollapseSubsteps={!totalStepCount}/>
   </div>
  ):undefined;
  return {
   ...source,
   title:input.name,
   date:runtimeLabel(input.execution),
   quote:undefined,
   highlight:undefined,
   icon:<SuperRoleAvatar name={input.name} roleId={input.roleId} avatarId={input.avatarId} size={16} motion="still"/>,
   extra,
  };
 })??[];
 const findings=allLiveItems
  .map(deriveLiveSpecialistFinding)
  .filter((f):f is NonNullable<typeof f>=>!!f)
  .slice(-4);

 const totalDoneSteps=allLiveItems.reduce((sum,item)=>sum+item.doneSteps,0);
 const totalPlannedSteps=allLiveItems.reduce((sum,item)=>sum+item.totalSteps,0);
 const reportCount=allLiveItems.filter(item=>item.settled).length;
 const crossfadeId=stage==='settled'?'answer':'working';
 const activeCopyText=hasJointConclusion?citedModel?.markdown??'':'';
 const firstReport=sourceInputs[0]?.message;
 const lastReport=sourceInputs.at(-1)?.message;
 const coordinationReportId=footerReportId??lastReport?.id??firstReport?.id;
 const coordinationRecords=coordinationFooter?.records&&coordinationReportId&&coordinationFooter.reportId===coordinationReportId
  ?coordinationFooter.records
  :undefined;
 const durationText=specialistElapsed(citedModel?.totalDurationMs);

 const targetResourceName=resolver.fallbackResource?.name;
 const cardTitleText=targetResourceName
   ?`并行排查 · ${targetResourceName}`
   :`并行排查 · ${allLiveItems.length} 位专员`;
 const cardCountText=totalPlannedSteps>0&&allLiveItems.every(item=>item.totalSteps>0)
  ?`${totalDoneSteps}/${totalPlannedSteps}`
  :reportCount>0?`${reportCount}/${allLiveItems.length} 份报告`
  :`${allLiveItems.length} 位专员`;

 const workingMotion=connected&&visible&&(jointSummaryProgress==='summarizing'||liveItems.some((item,index)=>{
  const phase=rows[index]?.activity.phase;
  return !item.settled&&(item.status==='thinking'||item.status==='running')&&(phase==='thinking'||phase==='tool');
 }));
 const standaloneIdentity=!embeddedInLakeReply&&stage!=='settled'&&(
  <ReplyIdentity
   identity={assistantIdentity??{name:'Lake',pilot:true}}
   compact
   motion="working"
   nameMotion={workingMotion}
   metadata={<StatusText className="lake-unified-working-status" active={workingMotion}>
    {stage==='thinking'?'准备并行核查':stage==='synthesizing'?'正在汇总结论':`正在协同 ${allLiveItems.length} 位专员核查`}
   </StatusText>}
  />
 );

 return <section
  className="ai-chat-message ai-role-assistant pilot-specialist-reply lake-unified-specialist-reply"
  data-unified-stage={stage}
  data-embedded={embeddedInLakeReply?'':undefined}
  aria-label={`Lake 协同 ${allLiveItems.length} 位专员的联合回复`}>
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
   allowTaskFallback={allowTaskFallback}
  />)}

  {standaloneIdentity}

  <div className="pilot-specialist-reply-content">
   <div className="pilot-specialist-reply-body">
    <BlurCrossfade id={crossfadeId} morph="height" inlineStyles={false} disabled={!connected} className="lake-reply-crossfade">
     {stage!=='settled'?(
      <div ref={glideBoxRef} className="lake-unified-height-glide">
       <div ref={glideInnerRef} className="lake-unified-height-inner">
        <div className="lake-unified-card">
         <div className="lake-unified-card__head">
          <span className="lake-unified-card__title">
           <ResourceNicknameText text={cardTitleText} resolver={resolver}/>
          </span>
          <span className="lake-unified-card__count">{cardCountText}</span>
         </div>

         <div className="lake-unified-card__rows">
          {allLiveItems.map(item=>{
           const expanded=expandedWorkerId===item.workerId||item.status==='waiting';
           const hasDetails=item.totalSteps>0||item.activity.some(a=>a.kind!=='text'&&a.kind!=='task');
           const mappedSteps=mapStepNicknames(item.steps,resolver);
           return <div key={item.id} className="lake-unified-specialist-row" data-worker-id={item.workerId} data-state={item.status}>
            <button type="button" className="lake-unified-specialist-btn" aria-expanded={expanded}
             onClick={()=>{
              if(!expanded)onInspectProcess?.();
              setExpandedWorkerId(cur=>cur===item.workerId?null:item.workerId);
             }}>
             <span className="lake-unified-row-avatar" aria-hidden="true">
              <SuperRoleAvatar roleId={item.roleId} name={item.name} motion={connected&&(item.status==='running'||item.status==='thinking')?'working':'still'}/>
             </span>
             <strong className="lake-unified-specialist-name">{item.name}</strong>
             <AgentBackendLogo backend={item.execution}/>
             <span className="lake-unified-specialist-status">
              <ResourceNicknameText text={item.statusLabel} resolver={resolver}/>
             </span>
             <span className="lake-unified-specialist-meta">
              <SpecialistRowMark status={item.status}/>
              {item.status==='waiting'
               ?<span className="lake-unified-badge" data-tone="warning">待确认</span>
               :item.totalSteps>0?<span>{item.doneSteps}/{item.totalSteps}</span>
               :(item.status==='running'||item.status==='thinking')&&<span>执行中</span>}
              {hasDetails&&<Glyph name="next" size={11} className="lake-unified-row-chevron"/>}
             </span>
            </button>
            <UnifiedFold open={expanded&&hasDetails}>
             <div className="lake-unified-subtrail">
              <LakeAgentTrail progress={mappedSteps} activeId={item.activeStepId} activity={item.activity}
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
            <div key={finding.workerId} className="lake-unified-finding" data-worker-finding={finding.workerId}>
             <span className="lake-unified-badge" data-tone={finding.tone}>{finding.badge}</span>
             <span className="lake-unified-finding__text">
              <strong>{finding.name}：</strong>
              <ResourceNicknameText text={finding.text} resolver={resolver}/>
             </span>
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
      </div>
     ):(
      <div data-conversation-entry={conclusionEntryId} className="lake-unified-settled-wrap">
       {(durationText||coordinationRecords)&&(
        <div className="lake-unified-timing-head">
         <ReplyFooter
          duration={durationText}
          action={coordinationRecords?{
           text:'执行过程',
           label:'查看执行过程',
           controls:processId,
           expanded:showProcess,
           onClick:()=>{
            if(!showProcess)onInspectProcess?.();
            setShowProcess(v=>!v);
           },
          }:undefined}
         />
         {coordinationRecords&&(
          <InlineExecutionRecords id={processId} open={showProcess}>
           {coordinationRecords}
          </InlineExecutionRecords>
         )}
        </div>
       )}
       <LakeAIAnswer sessionId={sessionId} id={conclusionEntryId??lastReport?.id??firstReport?.id} text={activeCopyText} createdAt={lastReport?.createdAt??firstReport?.createdAt} streaming={false} animate={wasWorkingRef.current} smoothHeight={false} showActions={hasJointConclusion}>
        {citedModel&&(
         <CitedAnswer
          inlineStyles={false}
          frameless
          hideHead
          animate={false}
          previewRef={reportPreviewRef}
          onPreviewChange={id=>{
           cancelPreviewReveal.current?.();
           cancelPreviewReveal.current=undefined;
           if(!id)return;
           onInspectProcess?.();
           const panel=reportPreviewRef.current;
           if(panel)cancelPreviewReveal.current=revealConversationPreview(panel);
          }}
          className="lake-cited-answer"
          segments={hasJointConclusion?citedModel.conciseSegments:[]}
          body={hasJointConclusion&&<AssistantMarkdown className="lake-unified-markdown" arrive={shouldAnimateReveal}>{citedModel.markdown}</AssistantMarkdown>}
          sources={citedSources}
          labels={lakeCitedLabels}
          onOpenSource={src=>{
           const match=sourceById.get(src.id);
           if(match?.message?.author)onSpecialist?.(match.message.author);
          }}
         />
        )}
       </LakeAIAnswer>
      </div>
     )}
    </BlurCrossfade>
   </div>
  </div>
 </section>;
}
