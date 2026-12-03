import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {SessionEvent,SessionSnapshot,SpecialistReplyAuthor} from '../../shared/contracts';
import {SpecialistExecutionProcess} from './CodexActivity';
import {specialistActivity} from '../../shared/codex-activity';
import {api} from './api';
import {applyExternalToolUpdate,applyLiveText} from './liveTextUpdates';
import {acceptSnapshot} from './snapshotUpdates';
import {awaitingPilotReport,pilotSpecialistBinding,pilotSpecialistPresentation,pilotSpecialistToolLabel,specialistSnapshotMatches,type PilotReplyPresentation,type PilotSpecialistRow} from './pilotSpecialistReplies';
import {pilotIdentity} from './superAgentPresentation';
import {ReplyIdentity} from './ReplyIdentity';
import {AssistantMarkdown} from './AssistantMarkdown';
import {specialistReportMarkdown} from './assistantProse';
import {ReplyProcessStatus} from './ReplyProcessStatus';
import {usePageVisible} from './usePageVisible';
import {conversationPlanEntry} from './planConversation';
import {PlanReference,planMarkdown} from './PlanMode';
import {MessageAttachments} from './MessageAttachments';
import {SpecialistProcessLink} from './SpecialistProcessLink';
import {readSpecialistReportSnapshot,SpecialistConversationExecution,type SpecialistReportReader} from './SpecialistConversationExecution';
import {liveSpecialistExecution,specialistReportSource} from './specialistConversationExecutionModel';
import type {InspectSpecialist} from './SessionInspectorContext';
import {allowsAnimalThinking,turnStatus} from './turnStatus';
import {useSpecialistAppearance} from './SuperRoleAvatar';
import {lakeAvatarThinking} from './lakeAvatarThinking';
import {LiveTextMotionLabel} from './liveTextMotion';
import {PilotReplyContent,type PilotReplyContentState} from './PilotReplyContent';
import {specialistInterimText} from './SpecialistReplyCursor';
import {pilotWorkerFailure} from './superPilotActivity';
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

function useSpecialistReply(row:PilotSpecialistRow,connected:boolean,visible:boolean,subscribeWorkerEvents?:SubscribePilotWorkerEvents){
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
    if(frame===undefined)setState(current=>current?.binding===binding&&current.snapshot===snapshot&&!current.failed?current:{binding,snapshot,failed:false});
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
    const next=event.externalToolUpdate?applyExternalToolUpdate(latest??null,event):event.textUpdate?applyLiveText(latest??null,event):null;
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
    }else schedule();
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
 onInspectSpecialist?:InspectSpecialist;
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
  available={connected&&!state?.failed} visible={visible} reviewInInspector readReport={readSpecialistReportSnapshot}/>;
}

function PilotReplyProse({text,active,animateInitial,cursorAvatar}:{text:string;active:boolean;animateInitial?:boolean;cursorAvatar?:LakeAvatarName}){
 return <div className="ai-card ai-message"><AssistantMarkdown reveal={active} animateInitial={animateInitial} cursorAvatar={cursorAvatar}>{text}</AssistantMarkdown></div>;
}

/** Public reply presentation is separate from the exact-worker live subscription. */
export function PilotSpecialistReplyView({
 row,snapshot,livePacket,available=true,visible=true,onSpecialist,onInspectSpecialist,onInspectProcess,onObservedTurn,onReportPresented,
 arrive=false,arriveReport,taskLabel,reviewInInspector=false,readReport,
}:SpecialistReplyProps&{snapshot?:SessionSnapshot;livePacket?:boolean;available?:boolean;visible?:boolean;
 reviewInInspector?:boolean;readReport?:SpecialistReportReader}){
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
 const previous=useRef<PilotReplyPresentation&{observed:boolean}>(undefined),binding=pilotSpecialistBinding(row);
 const entry=pilotSpecialistPresentation(row,snapshot,previous.current);
 const awaitingReport=awaitingPilotReport(row,snapshot);
 const statusSnapshot=snapshot&&specialistSnapshotMatches(row,snapshot)&&(!row.continuity||!!row.observedRootTurnId&&snapshot.ai?.rootTurnId===row.observedRootTurnId)?snapshot:undefined;
 const observed=previous.current?.binding===binding&&previous.current.observed;
 useLayoutEffect(()=>{previous.current={binding,entry,observed:observed||!!statusSnapshot};});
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
 const moving=working||!!report&&available&&presented!==report.id&&workedBinding.current===binding;
 const reportEntry=report?conversationPlanEntry({id:report.id,at:report.createdAt,message:report},{planMode:snapshot?.conversationMode==='plan',live:false,currentPlanId:snapshot?.ai?.proposedPlan?.id}):undefined;
 const projected=reportEntry??(entry?.card?conversationPlanEntry({id:entry.card.id,at:entry.createdAt,card:entry.card},{planMode:snapshot?.conversationMode==='plan',live:moving,currentPlanId:snapshot?.ai?.proposedPlan?.id}):undefined);
 const failure=report?undefined:pilotWorkerFailure(row.worker);
 const text=failure??(projected?.card?.type==='plan_reference'?'':report?specialistReportMarkdown(planMarkdown(report.text)):
  specialistInterimText(entry?.card?.content??''));
 useLayoutEffect(()=>{
  if(entry?.reply?.turnId)onObservedTurn?.(row,entry.reply.turnId);
 },[entry?.reply?.turnId,onObservedTurn,row]);
 const observedRoot=entry?.reply?.turnId??row.observedRootTurnId;
 if(!report&&observedRoot&&row.reportedTurns.includes(observedRoot))return null;
 const transcript=report?.codexActivity??specialistActivity(statusSnapshot?.ai,row.worker.task.executionGoalId??row.worker.task.taskId,
  report?.author?.rootTurnId??entry?.reply?.turnId??row.observedRootTurnId??statusSnapshot?.ai?.rootTurnId);
 const hasActivity=transcript.some(item=>item.kind!=='text');
 const hasTranscriptProse=transcript.some(item=>item.kind==='text'&&!!item.text.trim());
 const showsTranscript=!failure&&(hasActivity||!report&&hasTranscriptProse);
 const collapseProcess=hasActivity&&!!report&&!!text.trim();
 const hasProse=!!text.trim()||hasTranscriptProse;
 const statusMotion=working&&visible&&!awaitingReport&&status?.phase!=='settled';
 const snapshotLabel=status&&(status.phase==='waiting'||status.phase==='settled'||row.activity.phase==='thinking'&&status.phase!=='thinking')?status.state:undefined;
 const updating=row.activity.phase==='updating';
 // A brief workspace gap must not hide a real question or failure. A terminal
 // workspace, however, owns its result handoff over a lagging live snapshot.
 const interruptionLabel=status&&(status.phase==='waiting'||status.phase==='settled'&&status.state!=='回复结束')?status.state:undefined;
 const label=available?(updating?(row.continuity==='terminal'?row.activity.label:interruptionLabel??row.activity.label):snapshotLabel??row.activity.label):'进度暂未更新，正在重连';
 const waitingLabel=status?.phase==='waiting'?status.state
  :['waiting_approval','waiting_input','waiting_external'].includes(row.activity.phase)?row.activity.label:undefined;
 const toolLabel=!hasProse&&working&&!awaitingReport&&!waitingLabel?pilotSpecialistToolLabel(row,statusSnapshot):undefined;
 const thinking=!toolLabel&&moving&&row.activity.phase==='thinking'&&allowsAnimalThinking(snapshot?.ai)&&(!status||status.phase==='thinking')&&!hasProse&&projected?.card?.type!=='plan_reference';
 const inlineWait=text&&available&&!report&&!awaitingReport&&!updating?waitingLabel:undefined;
 const bodyStatus=toolLabel??label;
 const planState=!failure&&projected?.card?.type==='plan_reference'?(projected.card.data as {state:'saved'|'writing'|'incomplete'}).state:undefined;
 const reportSource=report&&specialistReportSource(row.projectId,report);
 const execution=!planState&&!report?liveSpecialistExecution({
  row,snapshot:statusSnapshot,available,working,finished:!!failure||awaitingReport||row.continuity==='terminal',
 }):undefined;
 const showExecution=!!execution&&(!!execution.action||execution.steps.length>0);
 // The step card takes over ordinary tool progress. Keep the original prose
 // and exceptional operations in the reply and the full records in inspection.
 const visibleTranscript=execution?.steps.length&&onInspectSpecialist?transcript.filter(item=>
  item.kind==='text'||!['running','completed'].includes(item.status)):transcript;
 const contentState:PilotReplyContentState={
  binding,
  kind:planState?'plan':text||report?'prose':'status',id:report?.id??entry?.card?.id??'',
  text:planState??(report?text:text||(thinking?lakeAvatarThinking[appearance.icon].label:bodyStatus)),
  live:working&&visible&&!awaitingReport,
  liveToolProgress:!!toolLabel,
  arrive:!!text&&(report?arriveReport:working&&(!!livePacket||observed)),
 };
 const process=showsTranscript&&!planState&&visibleTranscript.length>0&&<SpecialistExecutionProcess key="process" items={visibleTranscript} live={working&&visible}
  animateInitial={livePacket||observed} report={report} cursorAvatar={working&&!awaitingReport?appearance.icon:undefined}
  collapse={collapseProcess} connected={available&&visible} onInspect={onInspectProcess}/>;
 const reply=<PilotReplyContent key="reply" state={contentState} onPresented={report?reportPresented:undefined} active={(moving||!!report&&!['failed','cancelled'].includes(row.worker.task.state))&&available&&visible}>
   {planState?<PlanReference state={planState}/>:showsTranscript&&!report?null:text?<PilotReplyProse text={text} active={working&&visible&&!awaitingReport} animateInitial={livePacket} cursorAvatar={working&&!awaitingReport?appearance.icon:undefined}/>:report||awaitingReport||showExecution?null:thinking?<ReplyProcessStatus><LiveTextMotionLabel active={statusMotion} glow className="pilot-specialist-thinking-label">{lakeAvatarThinking[appearance.icon].label}</LiveTextMotionLabel></ReplyProcessStatus>:<ReplyProcessStatus active={statusMotion}>{bodyStatus}</ReplyProcessStatus>}
   {report&&<MessageAttachments message={report} sessionId={report.sessionId}/>}
 </PilotReplyContent>;
 return <section className={`ai-chat-message ai-role-assistant pilot-specialist-reply${entering&&canAnimate?' reply-arrival':''}`}
  data-worker-id={row.worker.id} data-task-id={row.worker.task.taskId} data-phase={report?'settled':failure?'incomplete':row.activity.phase} data-report-id={report?.id} aria-label={`${row.author.name}的回复`}
  onFocus={entering?()=>setEntering(false):undefined}
  onAnimationEnd={entering?event=>{if(event.target===event.currentTarget&&event.animationName==='reply-arrival')setEntering(false);}:undefined}>
  <ReplyIdentity identity={pilotIdentity} author={report?.author??row.author} showBackendName={hasActivity} authorMotion={moving?'working':'still'} nameMotion={statusMotion} onSpecialist={onSpecialist}/>
  {taskLabel&&<small className="pilot-specialist-task-label">{taskLabel}</small>}
  {(showExecution||reportSource)&&<SpecialistConversationExecution key={binding} action={execution?.action} steps={execution?.steps}
   phase={execution?.phase} source={reportSource} snapshot={snapshot} readReport={readReport} available={available} visible={visible}
   author={row.author} onInspect={reviewInInspector?onInspectSpecialist:undefined}/>}
  {collapseProcess?[reply,process]:[process,reply]}
  {!collapseProcess&&<SpecialistProcessLink author={report?.author??row.author} reportId={report?.id} onInspect={onInspectSpecialist}
   active={statusMotion} liveStatus={execution?.action?undefined:showsTranscript?waitingLabel:inlineWait}/>}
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
      visible={visible} available={connected} onSpecialist={props.onSpecialist??props.onInspectSpecialist}/>
   : <PilotSpecialistReply key={row.worker.id} {...replyProps} connected={connected} subscribeWorkerEvents={subscribeWorkerEvents}/>;
 })}</div>;
}
