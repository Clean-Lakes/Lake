import {useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import type {SessionEvent,SessionSnapshot,SpecialistReplyAuthor} from '../../shared/contracts';
import type {CodexActivityItem} from '../../shared/codex-activity';
import {currentSpecialistStep,specialistReplyPhaseForTurn,specialistStepsForTurn} from '../../shared/specialist-steps';
import {api} from './api';
import {applyExternalToolUpdate,applyLiveText,applySpecialistSteps,applySpecialistToolUpdate} from './liveTextUpdates';
import {acceptSnapshot} from './snapshotUpdates';
import {awaitingPilotReport,continuePilotSpecialistTimeline,pilotSpecialistBinding,pilotSpecialistHasOperations,pilotSpecialistPresentation,pilotSpecialistTimeline,pilotWorkerInvocation,specialistSnapshotMatches,type PilotReplyPresentation,type PilotSpecialistRow} from './pilotSpecialistReplies';
import {pilotIdentity} from './superAgentPresentation';
import {ReplyIdentity} from './ReplyIdentity';
import {AssistantMarkdown} from './AssistantMarkdown';
import {DeferredDisclosure} from './DisclosureSummary';
import {specialistReportMarkdown} from './assistantProse';
import {ReplyProcessStatus} from './ReplyProcessStatus';
import {usePageVisible} from './usePageVisible';
import {conversationPlanEntry} from './planConversation';
import {PlanReference,planMarkdown} from './PlanMode';
import {MessageAttachments} from './MessageAttachments';
import {SpecialistReplyFlow} from './SpecialistReplyFlow';
import {LakeAgentTrail} from './LakeAgentTrail';
import {quietCoordination} from './coordinationActivity';
import {executionCard,nativeControlCard} from './workerExecutionModel';
import {LakeAIAnswer} from './LakeAIAnswer';
import {turnStatus} from './turnStatus';
import {useSpecialistAppearance} from './SuperRoleAvatar';
import {PilotReplyContent,type PilotReplyContentState} from './PilotReplyContent';
import {buildSpecialistDualSummary,type SpecialistSummaryView} from './specialistReportSummary';
import {SpecialistSummarySwitch} from './SpecialistSummarySwitch';
import {SpecialistReplyCursor,SpecialistReplyCursorTail,specialistInterimText} from './SpecialistReplyCursor';
import {useReplyWaitingMotion} from './replyWaitingMotion';
import {isPreparationLabel,pilotWorkerFailure} from './superPilotActivity';
import type {LakeAvatarName} from './lakeAvatarCatalog';
import type {SubscribePilotWorkerEvents} from './PilotWorkspace';

export async function loadPilotSpecialistSnapshot(row:PilotSpecialistRow,signal?:AbortSignal){
 // Task-scoped inspector snapshots replace the SDK invocation root with the
 // task's origin root. Live prose needs the current invocation and exact owner.
 const snapshot=await api.snapshot(row.worker.sessionId,signal);
 return specialistSnapshotMatches(row,snapshot)?snapshot:undefined;
}

/** Settled, delivered slots stay retired without polling their worker forever. */
export function shouldSubscribePilotReply(row:PilotSpecialistRow){
 return !pilotWorkerFailure(row.worker)&&!(row.continuity==='terminal'&&(row.finalReport||
  row.observedRootTurnId&&row.reportedTurns.includes(row.observedRootTurnId)));
}

export function useSpecialistReply(row:PilotSpecialistRow,connected:boolean,visible:boolean,subscribeWorkerEvents?:SubscribePilotWorkerEvents){
 const binding=pilotSpecialistBinding(row),subscribe=shouldSubscribePilotReply(row);
 const [state,setState]=useState<{binding:string;snapshot?:SessionSnapshot;failed:boolean;livePacket?:boolean}>();
 useEffect(()=>{
  if(!connected||!visible||!subscribe)return;
  const controller=new AbortController();let disposed=false,busy=false,queued=false,healthy=false,streamOpen=false;
  let latest=state?.binding===binding?state.snapshot:undefined,frame:number|undefined,timer:ReturnType<typeof setTimeout>|undefined,stream:EventSource|undefined;
  let snapshotFailureSince:number|undefined;
  let frameHasText=false;
  const refresh=async()=>{
   if(busy){queued=true;return;}busy=true;
   try{
    const next=await loadPilotSpecialistSnapshot(row,AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]));
    if(disposed)return;
    snapshotFailureSince=undefined;
    healthy=streamOpen;
    // A response for a superseded binding cannot replace this row's prose.
    if(next&&(!latest||next.cursor>=latest.cursor)){
     if(next.ai?.rootTurnId!==latest?.ai?.rootTurnId)frameHasText=false;
     latest=acceptSnapshot(latest??null,next);
    }
    const snapshot=latest;
    if(frame===undefined)setState(current=>current?.binding===binding&&current.snapshot===snapshot&&!current.failed?current:{binding,snapshot,failed:false,
     livePacket:current?.binding===binding&&current.snapshot?.ai?.rootTurnId===snapshot?.ai?.rootTurnId&&current.livePacket});
   }catch{
    if(disposed)return;
    healthy=false;
    const now=Date.now();
    snapshotFailureSince??=now;
    if(now-snapshotFailureSince>=1500)setState({binding,snapshot:latest,failed:true});
   }
   finally{busy=false;if(queued&&!disposed){queued=false;void refresh();}}
  };
  const schedule=()=>{if(!timer)timer=setTimeout(()=>{timer=undefined;void refresh();},100);};
  const receive=(event:SessionEvent)=>{
   try{
    if(event.sessionId!==row.worker.sessionId||!Number.isSafeInteger(event.seq)||latest&&event.seq<=latest.cursor)return;
    const next=event.specialistSteps?applySpecialistSteps(latest??null,event)
     :event.externalToolUpdate?applyExternalToolUpdate(latest??null,event)
     :event.specialistToolUpdate?applySpecialistToolUpdate(latest??null,event):event.textUpdate?applyLiveText(latest??null,event):null;
    if(next){
     latest=next;frameHasText||=!!event.textUpdate;
     if(frame===undefined)frame=requestAnimationFrame(()=>{
      frame=undefined;if(disposed)return;
      const snapshot=latest,hasText=frameHasText;
      frameHasText=false;snapshotFailureSince=undefined;
      healthy=streamOpen;
      setState(current=>({binding,snapshot,failed:false,livePacket:hasText||
       current?.binding===binding&&current.snapshot?.ai?.rootTurnId===snapshot?.ai?.rootTurnId&&current.livePacket}));
     });
    }else if(!event.conversationProgress)schedule();
   }catch{schedule();}
  };
  const connection=(open:boolean)=>{streamOpen=open;healthy=open;if(open)void refresh();};
  const unsubscribe=subscribeWorkerEvents?.(row.worker.sessionId,{receive,connection});
  if(!busy)void refresh();
  if(!subscribeWorkerEvents&&typeof EventSource!=='undefined'){
   stream=new EventSource(api.eventsUrl(row.worker.sessionId,latest?.cursor??0),{withCredentials:true});
   const receiveMessage=(incoming:MessageEvent<string>)=>{
    try{receive(JSON.parse(incoming.data));}catch{schedule();}
   };
   stream.onopen=()=>connection(true);
   stream.onerror=()=>{connection(false);void refresh();};
   stream.onmessage=receiveMessage;
   for(const type of ['session','specialist'])stream.addEventListener(type,receiveMessage as EventListener);
  }
  const poll=setInterval(()=>{if(!healthy)void refresh();},2000);
  return()=>{disposed=true;controller.abort();unsubscribe?.();stream?.close();clearInterval(poll);if(timer)clearTimeout(timer);if(frame!==undefined)cancelAnimationFrame(frame);};
 },[binding,connected,visible,subscribe,subscribeWorkerEvents]);
 return state?.binding===binding?state:undefined;
}

type ObservedTurn=(row:PilotSpecialistRow,root:string)=>void;
type ReportPresented=(id:string)=>void;
type SpecialistReplyProps={
 row:PilotSpecialistRow;
 onSpecialist?:(author:SpecialistReplyAuthor)=>void;
 onInspectProcess?:()=>void;
 onObservedTurn?:ObservedTurn;
 onReportPresented?:ReportPresented;
 arrive?:boolean;
 arriveReport?:boolean;
 taskLabel?:string;
};

function PilotSpecialistReply({row,connected,subscribeWorkerEvents,...props}:SpecialistReplyProps&{
 connected:boolean;subscribeWorkerEvents?:SubscribePilotWorkerEvents;
}){
 const visible=usePageVisible(),state=useSpecialistReply(row,connected,visible,subscribeWorkerEvents);
 return <PilotSpecialistReplyView {...props} row={row} snapshot={state?.snapshot} livePacket={state?.livePacket}
  available={connected&&!state?.failed} visible={visible}/>;
}

function PilotReplyProse({text,active,settled,cursorAvatar,paceBursts,pendingConclusion}:{text:string;active:boolean;settled?:boolean;cursorAvatar?:LakeAvatarName;paceBursts?:boolean;pendingConclusion?:boolean}){
 return <div className="ai-card ai-message">
  <AssistantMarkdown reveal={settled?false:active} animateInitial={false} finishPending={!!settled} cursorAvatar={settled?undefined:cursorAvatar} paceBursts={paceBursts}>{text}</AssistantMarkdown>
  {pendingConclusion&&<p className="lake-concise-pending" role="status">正在整理详细指标并汇总结论…</p>}
 </div>;
}

function OpeningStageProse({text,cursorAvatar}:{text:string;cursorAvatar?:LakeAvatarName}){
 const body=useRef<HTMLDivElement>(null);
 useReplyWaitingMotion(body,text,!!cursorAvatar);
 return <div ref={body} className="ai-markdown assistant-prose pilot-specialist-opening-stage"><p>{cursorAvatar?<SpecialistReplyCursorTail avatar={cursorAvatar}>{text}</SpecialistReplyCursorTail>:text}</p></div>;
}

function LiveProseStageRow({enter,children}:{enter:boolean;children:ReactNode}){
 const rowRef=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const el=rowRef.current;
  if(!enter||!el)return;
  if(typeof window!=='undefined'&&window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  const targetH=el.scrollHeight;
  if(targetH<=0)return;
  el.style.transition='none';
  el.style.overflow='hidden';
  el.style.height='0px';
  void el.offsetHeight;
  el.style.transition='';
  el.style.height=`${targetH}px`;
  const timer=window.setTimeout(()=>{
   el.style.height='';
   el.style.overflow='';
  },360);
  return ()=>window.clearTimeout(timer);
 },[]);
 return <div ref={rowRef} className="lake-live-prose-row" data-enter={enter||undefined}><div className="lake-live-prose-row__inner">{children}</div></div>;
}

function LiveTrailSlot({enter,children}:{enter:boolean;children:ReactNode}){
 const slotRef=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const el=slotRef.current;
  if(!enter||!el)return;
  if(typeof window!=='undefined'&&window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  const targetH=el.scrollHeight;
  if(targetH<=0)return;
  el.style.transition='none';
  el.style.overflow='hidden';
  el.style.height='0px';
  void el.offsetHeight;
  el.style.transition='';
  el.style.height=`${targetH}px`;
  const timer=window.setTimeout(()=>{
   el.style.height='';
   el.style.overflow='';
  },350);
  return ()=>window.clearTimeout(timer);
 },[]);
 return <div ref={slotRef} className="lake-live-trail-slot" data-enter={enter||undefined}><div className="lake-live-trail-slot__inner">{children}</div></div>;
}

const FINAL_REPORT_LEAD_RE=/^(?:#{1,4}\s+\S|\*\*|(?:观测时间|复测时间|实测时间|检查时间|巡检时间|排查时间|最终结论|综合结论|核心结论|结论|总结|小结|概况|排查结果|核对结果|复测结果|结果|处理建议|处置建议)[：:])/u;

export function isLikelyFinalReportLead(text:string):boolean{
 return FINAL_REPORT_LEAD_RE.test(text.trimStart());
}

export function resolvePilotConcludingState({
 report,failure,planState,checklistComplete,writing,awaitingReport,hasLatestSegment,hasProse,hasTrailingTool,hasStreamingDual,isFinalReportLead=false,previouslyConcluded,
}:{
 report:boolean;
 failure:boolean;
 planState:boolean;
 checklistComplete:boolean;
 writing:boolean;
 awaitingReport:boolean;
 hasLatestSegment:boolean;
 hasProse:boolean;
 hasTrailingTool:boolean;
 hasStreamingDual:boolean;
 isFinalReportLead?:boolean;
 previouslyConcluded:boolean;
}):boolean{
 if(report||failure||planState)return false;
 if(checklistComplete&&writing&&hasLatestSegment)return true;
 if(hasTrailingTool)return false;
 if(checklistComplete&&awaitingReport&&hasProse)return true;
 if(hasLatestSegment&&(hasStreamingDual||isFinalReportLead))return true;
 if(previouslyConcluded&&hasProse)return true;
 return false;
}

type PublicProse={id:string;text:string;root:string};
type PublicTimeline={root:string;items:CodexActivityItem[]};

export function pilotSpecialistTimelineStages({
 transcript,writing,awaitingReport:_awaitingReport,stageEnd,
}:{
 transcript:readonly CodexActivityItem[];
 writing:boolean;
 awaitingReport?:boolean;
 stageEnd:number;
}):CodexActivityItem[]{
 const end=writing&&stageEnd>=0?stageEnd+1:undefined;
 return transcript.slice(0,end).filter(item=>item.kind==='text'?!!item.text.trim():item.kind!=='task')
  .map(item=>item.kind==='text'?{...item,text:specialistInterimText(item.text)}:item);
}

/** Public reply presentation is separate from the exact-worker live subscription. */
export function PilotSpecialistReplyView({
 row,snapshot,livePacket,available=true,visible=true,onSpecialist,onInspectProcess,onObservedTurn,onReportPresented,
 arrive=false,arriveReport,taskLabel,
}:SpecialistReplyProps&{snapshot?:SessionSnapshot;livePacket?:boolean;available?:boolean;visible?:boolean}){
 const canAnimate=available&&visible;
 const [entering,setEntering]=useState(()=>arrive&&canAnimate&&typeof window!=='undefined'&&
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
 useLayoutEffect(()=>{
  if(!entering)return;
  const preference=window.matchMedia('(prefers-reduced-motion: reduce)');
  if(!canAnimate||preference.matches){setEntering(false);return;}
  const changed=(event:MediaQueryListEvent)=>{if(event.matches)setEntering(false);};
  preference.addEventListener('change',changed);
  return ()=>preference.removeEventListener('change',changed);
 },[canAnimate,entering]);
 const appearance=useSpecialistAppearance(row.author);
 const previous=useRef<PilotReplyPresentation&{observed:boolean;prose?:PublicProse;timeline?:PublicTimeline}>(undefined),binding=pilotSpecialistBinding(row);
 const entry=pilotSpecialistPresentation(row,snapshot,previous.current);
 const awaitingReport=awaitingPilotReport(row,snapshot);
 const statusSnapshot=snapshot&&specialistSnapshotMatches(row,snapshot)&&(!row.continuity||!!row.observedRootTurnId&&snapshot.ai?.rootTurnId===row.observedRootTurnId)?snapshot:undefined;
 const invocation=statusSnapshot&&pilotWorkerInvocation(row,statusSnapshot);
 const observed=previous.current?.binding===binding&&previous.current.observed;
 const status=statusSnapshot?.ai?turnStatus(undefined,statusSnapshot.ai,statusSnapshot.ai.cards,statusSnapshot.ai.turnStartedAt??row.sourceCreatedAt,Date.now()):undefined;
 const candidate=row.finalReport;
 const report=candidate&&(!entry?.reply?.turnId||entry.reply.turnId===candidate.author?.rootTurnId||
  candidate.id===row.worker.pilotReport?.messageId||candidate.replyToMessageId===row.sourceMessageId&&Date.parse(candidate.createdAt)>=Date.parse(entry.createdAt))?candidate:undefined;
 const executing=row.activity.phase==='thinking'||row.activity.phase==='tool';
 // The worker can finish before the workspace learns that its report is pending.
 const working=!report&&available&&status?.phase!=='waiting'&&
  (awaitingReport?(executing||!!row.worker.pilotReport):executing&&
    (status?.phase!=='settled'||status.state==='回复结束'));
 const workedBinding=useRef('');
 useLayoutEffect(()=>{if(working)workedBinding.current=binding;},[working,binding]);
 const [presented,setPresented]=useState('');
 const reportPresented=useCallback((id:string)=>{setPresented(id);onReportPresented?.(id);},[onReportPresented]);
 const [summaryViewState,setSummaryViewState]=useState<{binding:string;view:SpecialistSummaryView}>({binding,view:'concise'});
 const summaryView:SpecialistSummaryView=summaryViewState.binding===binding?summaryViewState.view:'concise';
 const initialProseIdsRef=useRef<{binding:string;ids:Set<string>}|null>(null);
 const initialTrailRef=useRef<{binding:string;hadTrail:boolean}|null>(null);
 const initialConcludingRef=useRef<{binding:string;wasConcluding:boolean}|null>(null);
 const concludedRef=useRef<{binding:string;root?:string}|null>(null);
 const moving=working||!!report&&available&&presented!==report.id&&workedBinding.current===binding;
 const reportEntry=report?conversationPlanEntry({id:report.id,at:report.createdAt,message:report},{planMode:snapshot?.conversationMode==='plan',live:false,currentPlanId:snapshot?.ai?.proposedPlan?.id}):undefined;
 const projected=reportEntry??(entry?.card?conversationPlanEntry({id:entry.card.id,at:entry.createdAt,card:entry.card},{planMode:snapshot?.conversationMode==='plan',live:moving,currentPlanId:snapshot?.ai?.proposedPlan?.id}):undefined);
 const failure=report?undefined:pilotWorkerFailure(row.worker);
 const executionId=row.worker.task.executionGoalId??row.worker.task.taskId;
 const root=report?.author?.rootTurnId??invocation?.rootTurnId??row.observedRootTurnId;
 const progress=report
  ?specialistStepsForTurn(report.specialistSteps,executionId,root)??specialistStepsForTurn(statusSnapshot?.ai?.specialistSteps,executionId,root)
  :specialistStepsForTurn(invocation?.view.specialistSteps,executionId,invocation?.rootTurnId);
 const priorTimeline=previous.current?.binding===binding&&previous.current.timeline?.root===root?previous.current.timeline:undefined;
 const currentTimeline=report?.codexActivity??pilotSpecialistTimeline(statusSnapshot?.ai,executionId,root);
 const transcript=awaitingReport&&priorTimeline&&!report?priorTimeline.items:continuePilotSpecialistTimeline(priorTimeline?.items,currentTimeline);
 const latestSegment=transcript.filter(item=>item.kind==='text'&&!!item.text.trim()).at(-1);
 const sourceProse=root&&latestSegment?{id:latestSegment.id,text:latestSegment.text,root}
  :root&&entry?.card?.content?.trim()?{id:entry.card.id,text:entry.card.content,root}:undefined;
 const previousProse=previous.current?.binding===binding&&previous.current.prose?.root===root?previous.current.prose:undefined;
 const prose=awaitingReport?previousProse??sourceProse:sourceProse??(row.continuity||!available?previousProse:undefined);
 const currentStep=currentSpecialistStep(progress);
 const writing=specialistReplyPhaseForTurn(invocation?.view.specialistReplyPhase,executionId,root)==='writing';
 const text=failure??(projected?.card?.type==='plan_reference'?'':report?specialistReportMarkdown(planMarkdown(report.text)):
  prose?specialistInterimText(prose.text):'');
 const planState=!failure&&projected?.card?.type==='plan_reference'?(projected.card.data as {state:'saved'|'writing'|'incomplete'}).state:undefined;
 const checklistComplete=!!progress?.steps.length&&progress.steps.every(step=>step.status==='completed');
 const stageEnd=latestSegment?transcript.lastIndexOf(latestSegment):-1;
 const hasTrailingTool=stageEnd>=0&&transcript.slice(stageEnd+1).some(item=>item.kind!=='text'&&item.kind!=='task');
 const latestSegmentText=latestSegment?specialistInterimText(latestSegment.text):'';
 const latestStreamingDual=!report&&!failure&&!planState&&!hasTrailingTool&&!!latestSegment
  ?buildSpecialistDualSummary(latestSegmentText,{streaming:true})
  :undefined;
 const isFinalReportLead=!report&&!failure&&!planState&&!hasTrailingTool&&!!latestSegment&&isLikelyFinalReportLead(latestSegmentText);
 const previouslyConcluded=!!concludedRef.current&&concludedRef.current.binding===binding&&concludedRef.current.root===root;
 const concluding=resolvePilotConcludingState({
  report:!!report,
  failure:!!failure,
  planState:!!planState,
  checklistComplete,
  writing,
  awaitingReport,
  hasLatestSegment:!!latestSegment,
  hasProse:!!prose,
  hasTrailingTool,
  hasStreamingDual:!!latestStreamingDual,
  isFinalReportLead,
  previouslyConcluded,
 });
 if(!initialConcludingRef.current||initialConcludingRef.current.binding!==binding){
  initialConcludingRef.current={binding,wasConcluding:concluding};
 }
 useLayoutEffect(()=>{
  if(concluding)concludedRef.current={binding,root};
  else if(hasTrailingTool||(concludedRef.current&&(concludedRef.current.binding!==binding||concludedRef.current.root!==root))){
   concludedRef.current=null;
  }
 },[concluding,hasTrailingTool,binding,root]);
 const timelineItems=transcript.filter(item=>item.kind!=='task'&&(item.kind!=='text'||!!item.text.trim()));
 const hasTimelineWork=!!progress?.steps.length||transcript.some(item=>item.kind!=='text'&&item.kind!=='task');
 const showTimeline=!report&&!failure&&!planState&&timelineItems.length>0&&(!!latestSegment||!prose)&&(hasTimelineWork||!concluding);
 const dualSummary=planState||failure||showTimeline?undefined
  :report?buildSpecialistDualSummary(text)
  :concluding?(latestStreamingDual??buildSpecialistDualSummary(text,{streaming:true}))
  :undefined;
 const displayedText=dualSummary&&summaryView==='concise'?dualSummary.concise:text;
 const observedRoot=entry?.reply?.turnId??(invocation&&(progress||latestSegment)?invocation.rootTurnId:row.observedRootTurnId);
 useLayoutEffect(()=>{
  previous.current={binding,entry,prose:!report?prose:previousProse,observed:observed||!!statusSnapshot,
   timeline:root&&transcript.length?{root,items:transcript}:undefined};
 });
 useLayoutEffect(()=>{
  if(observedRoot)onObservedTurn?.(row,observedRoot);
 },[observedRoot,onObservedTurn,row]);
 if(!report&&observedRoot&&row.reportedTurns.includes(observedRoot))return null;
 const hasActivity=transcript.some(item=>item.kind!=='text');
 const proseMotion=working&&visible&&!awaitingReport;
 const statusActive=working&&!awaitingReport&&status?.phase!=='settled';
 const statusMotion=statusActive&&visible;
 const updating=row.activity.phase==='updating';
 // A brief workspace gap must not hide a real question or failure. A terminal
 // workspace, however, owns its result handoff over a lagging live snapshot.
 const interruptionLabel=status&&(status.phase==='waiting'||status.phase==='settled'&&status.state!=='回复结束')?status.state:undefined;
 const preparing=isPreparationLabel(row.activity.label);
 const waitingLabel=status?.phase==='waiting'&&status.state!=='排队等待'?status.state
  :!preparing&&['waiting_approval','waiting_input','waiting_external'].includes(row.activity.phase)?row.activity.label:undefined;
 const label=!available?'进度暂未更新，正在重连':preparing?waitingLabel
  :updating&&row.continuity==='terminal'?row.activity.label
  :interruptionLabel??waitingLabel??(updating||row.activity.phase==='queued'?row.activity.label:undefined);
 const inlineWait=available&&!report&&!awaitingReport&&!updating?waitingLabel:undefined;
 const activeStep=statusActive&&!writing&&!inlineWait&&!failure&&!planState&&
  currentStep?.title.trim()&&currentStep.title!=='内容已隐藏'?currentStep:undefined;
 const openingStageTitle=!report&&!failure&&!text.trim()&&!planState&&(working||hasActivity)
  ?row.worker.task.title.trim():'';
 const nativeCalls=invocation?.view.cards.filter(card=>{
  const data=card.data as {stepId?:string;source?:string;taskId?:string;root_turn_id?:string;agentRunId?:string;childSessionId?:string}|undefined;
  return !!data?.stepId&&data.source!=='external_agent'&&data.taskId===executionId&&data.root_turn_id===root&&!data.agentRunId&&!data.childSessionId&&
   executionCard(card)&&!nativeControlCard(card)&&!quietCoordination(card)&&!['TodoWrite','todo_write','TodoRead'].includes(card.title??'');
 })??[];
 const hasOperations=!!failure||hasActivity||pilotSpecialistHasOperations(row,statusSnapshot);
 const bodyStatus=!report&&!awaitingReport&&!inlineWait?label:undefined;
 const previouslyPublished=!!previousProse||!!previous.current?.prose&&previous.current.binding===binding;
 const showOpeningStage=!report&&!latestSegment&&!!openingStageTitle;
 const contentState:PilotReplyContentState={
  binding,
  kind:planState?'plan':text||report||showTimeline?'prose':'status',id:report?.id??(showTimeline?root:prose?.id)??'',
  text:planState??(text||openingStageTitle||bodyStatus||''),
  live:working&&visible&&!awaitingReport,
  settled:!!report,
  timeline:showTimeline,
  arrive:!showTimeline&&!!text&&(report?arriveReport&&!previouslyPublished:working&&(!!livePacket||observed)),
 };
 const stages=showTimeline?pilotSpecialistTimelineStages({transcript,writing,awaitingReport,stageEnd}):[];
 const hasToolStages=stages.some(item=>item.kind!=='text'&&item.kind!=='task');
 const hasChecklist=!!progress?.steps.length;
 const hasTrailCard=showTimeline&&(hasChecklist||hasToolStages);
 const trailTitle=hasTrailCard&&!showOpeningStage?row.worker.task.title.trim()||undefined:undefined;
 const taskHeading=taskLabel?.trim();
 if(!initialTrailRef.current||initialTrailRef.current.binding!==binding){
  initialTrailRef.current={binding,hadTrail:hasTrailCard};
 }
 const trailEnters=!initialTrailRef.current.hadTrail;
 let body:ReactNode;
 if(planState)body=<PlanReference state={planState}/>;
 else if(showTimeline){
  const proseStages=stages.filter((item):item is Extract<CodexActivityItem,{kind:'text'}>=>item.kind==='text'&&!!item.text.trim());
  const latestProseStage=proseStages.at(-1);
  const visibleProseStages=concluding&&latestProseStage?proseStages.filter(item=>item!==latestProseStage):proseStages;
  const currentProseStages=hasTrailCard?visibleProseStages.slice(-1):visibleProseStages;
  const earlierProgress=hasTrailCard?visibleProseStages.slice(0,-1):[];
  if(!initialProseIdsRef.current||initialProseIdsRef.current.binding!==binding){
   initialProseIdsRef.current={binding,ids:new Set(visibleProseStages.map(item=>item.id))};
  }
  body=<div className="ai-card ai-message">
   {showOpeningStage&&<OpeningStageProse key="opening-stage" text={openingStageTitle} cursorAvatar={proseMotion?appearance.icon:undefined}/>}
   {(hasChecklist||hasToolStages)&&<LiveTrailSlot key="agent-trail" enter={trailEnters}><LakeAgentTrail
    title={trailTitle}
    progress={hasChecklist?progress:undefined}
    activeId={activeStep?.id}
    activity={stages}
    nativeCalls={nativeCalls}
    live={proseMotion}
    fallbackToActivity
    includeUnassigned
    defaultCollapseSubsteps={!hasChecklist}
   /></LiveTrailSlot>}
   {currentProseStages.map(item=>{
    const current=!concluding&&item===latestProseStage;
    const isNewStage=!initialProseIdsRef.current!.ids.has(item.id);
    return <LiveProseStageRow key={item.id} enter={isNewStage}><AssistantMarkdown className={hasTrailCard?'specialist-latest-progress':undefined}
     reveal={proseMotion&&current} animateInitial={false} finishPending={false} paceBursts
     cursorAvatar={proseMotion&&current&&!showOpeningStage?appearance.icon:undefined}>{item.text}</AssistantMarkdown></LiveProseStageRow>;
   })}
   {earlierProgress.length>0&&<DeferredDisclosure key={JSON.stringify([binding,root])} className="specialist-progress-history"
    summary={<>进展记录 <span>· {earlierProgress.length} 条</span></>}>
    <ol className="specialist-progress-history-list" aria-label="较早的进展">
     {earlierProgress.map(item=><li key={item.id}>
      <AssistantMarkdown className="specialist-progress-history-text">{item.text}</AssistantMarkdown>
     </li>)}
    </ol>
   </DeferredDisclosure>}
   {concluding&&<LiveProseStageRow key="concluding-pending" enter={!initialConcludingRef.current.wasConcluding}><p className="lake-concise-pending" role="status">正在整理并汇总结论…</p></LiveProseStageRow>}
   {!visibleProseStages.length&&!concluding&&!showOpeningStage&&proseMotion&&<SpecialistReplyCursor avatar={appearance.icon}/>}
  </div>;
 }
 else if(displayedText)body=<PilotReplyProse text={displayedText} active={proseMotion} settled={!!report}
  paceBursts={!!latestSegment} cursorAvatar={proseMotion?appearance.icon:undefined}
  pendingConclusion={!report&&!!dualSummary&&summaryView==='concise'&&!dualSummary.hasConclusion&&proseMotion}/>;
 else if(openingStageTitle)body=<div className="ai-card ai-message"><OpeningStageProse key="opening-stage" text={openingStageTitle} cursorAvatar={proseMotion?appearance.icon:undefined}/></div>;
 else if(bodyStatus)body=<ReplyProcessStatus>{bodyStatus}</ReplyProcessStatus>;
 const summarySwitch=dualSummary
  ?<SpecialistSummarySwitch value={summaryView} onChange={view=>setSummaryViewState({binding,view})}/>
  :undefined;
 const reply=<PilotReplyContent state={contentState} crossfadeTimeline contentVariant={dualSummary?summaryView:undefined} onPresented={report?reportPresented:undefined} active={(moving||!!report&&!['failed','cancelled'].includes(row.worker.task.state))&&available&&visible}>
   {body}
   {report&&<MessageAttachments message={report} sessionId={report.sessionId}/>}
 </PilotReplyContent>;
 const author=report?.author??(root?{...row.author,rootTurnId:root}:row.author);
 const records=report?transcript:transcript.filter(item=>
  (showTimeline?item.kind!=='text':item.id!==prose?.id)&&!nativeCalls.some(card=>card.id===item.id));
 return <section className={`ai-chat-message ai-role-assistant pilot-specialist-reply${entering&&canAnimate?' reply-arrival':''}`}
  data-worker-id={row.worker.id} data-task-id={row.worker.task.taskId} data-phase={report?'settled':failure?'incomplete':row.activity.phase} data-report-id={report?.id} aria-label={`${row.author.name}的回复`}
  onFocus={entering?()=>setEntering(false):undefined}
  onAnimationEnd={entering?event=>{if(event.target===event.currentTarget&&event.animationName==='reply-arrival')setEntering(false);}:undefined}>
  <SpecialistReplyFlow binding={binding} author={author} report={report} progress={progress} step={showTimeline?undefined:activeStep} animateStep={statusMotion}
   activity={records} nativeCalls={nativeCalls} waiting={inlineWait} hasOperations={hasOperations}
   live={available&&!report&&!failure} onInspect={onInspectProcess}
   wrapReply={(proseNode, trailing) => (
    <LakeAIAnswer
     sessionId={report?.sessionId}
     id={report?.id}
     text={report&&!planState?text:''}
     createdAt={report?.createdAt}
     streaming={!report}
     showActions={!!report&&!planState}
     afterAnswer={trailing}
    >
     {proseNode}
    </LakeAIAnswer>
   )}
   renderHeader={(metadata,mergedBackend=false)=><>
    <ReplyIdentity identity={pilotIdentity} author={author} showBackendName={!mergedBackend&&(hasActivity||!!progress?.steps.length)} hideBackend={mergedBackend} authorMotion={moving?'working':'still'}
     nameMotion={statusMotion} onSpecialist={onSpecialist} metadata={metadata} trailing={summarySwitch}/>
    {taskHeading&&taskHeading!==openingStageTitle&&taskHeading!==trailTitle&&<small className="pilot-specialist-task-label">{taskHeading}</small>}
   </>}>{reply}</SpecialistReplyFlow>
  {!report&&text&&(!available||updating&&!awaitingReport)&&<small className="pilot-specialist-connection" role="status">{label}</small>}
 </section>;
}

export function PilotSpecialistConversation({
 rows,connected=true,arriving,reportArrives,taskLabels,subscribeWorkerEvents,workerSnapshots,...props
}:Omit<SpecialistReplyProps,'row'|'arrive'|'arriveReport'|'taskLabel'>&{
 rows:PilotSpecialistRow[];connected?:boolean;reportArrives?:(id:string)=>boolean;
 arriving?:ReadonlySet<string>;
 taskLabels?:ReadonlyMap<string,string>;subscribeWorkerEvents?:SubscribePilotWorkerEvents;
 workerSnapshots?:ReadonlyMap<string,SessionSnapshot>;
}){
 const visible=usePageVisible();
 if(!rows.length)return null;
 return <div className="pilot-specialist-conversation">{rows.map(row=>{
  const replyProps={...props,row,arrive:arriving?.has(row.worker.id),arriveReport:!!row.finalReport&&reportArrives?.(row.finalReport.id),taskLabel:taskLabels?.get(row.worker.id)};
  return workerSnapshots
   ? <PilotSpecialistReplyView key={row.worker.id} {...replyProps} snapshot={workerSnapshots.get(row.worker.sessionId)}
      visible={visible} available={connected} onSpecialist={props.onSpecialist}/>
   : <PilotSpecialistReply key={row.worker.id} {...replyProps} connected={connected} subscribeWorkerEvents={subscribeWorkerEvents}/>;
 })}</div>;
}
