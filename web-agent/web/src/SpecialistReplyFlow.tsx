import {useContext,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import type {AICard,Message,SpecialistReplyAuthor} from '../../shared/contracts';
import type {CodexActivityItem} from '../../shared/codex-activity';
import type {SpecialistStep,SpecialistSteps} from '../../shared/specialist-steps';
import {CodexOperationIcon,codexOperationGlyph,liveStepCallLabel} from './CodexActivity';
import {DeferredDisclosure} from './DisclosureSummary';
import {Glyph,type GlyphName} from './Icons';
import {InlineExecutionRecords} from './InlineExecutionRecords';
import {ReplyFooter,PilotCoordinationRecords,ReplyProcessContext} from './ReplyFooter';
import {ReplyExecutionSource,TaskExecutionRecords} from './TaskExecutionRecords';
import {SpecialistStepRecords} from './SpecialistStepRecords';
import {StatusText} from './StatusText';
import {progressGlyph,toolDescription} from './activity';
import {specialistElapsed} from './replyDurationState';

/** The report header and live step share a disclosure while the body stays mounted. */
export function SpecialistReplyFlow({binding,author,report,progress,step,animateStep,activity,nativeCalls,waiting,hasOperations,live,onInspect,renderHeader,children}:{
 binding:string;author:SpecialistReplyAuthor;report?:Message;progress?:SpecialistSteps;step?:SpecialistStep;animateStep:boolean;
 activity:CodexActivityItem[];nativeCalls:AICard[];waiting?:string;
 hasOperations:boolean;live:boolean;onInspect?:()=>void;renderHeader:(metadata?:ReactNode,mergedBackend?:boolean)=>ReactNode;children:ReactNode;
}){
 const id=useId();
 const [disclosure,setDisclosure]=useState<{binding:string;reportId?:string;open:boolean}>();
 const visited=disclosure?.binding===binding&&disclosure.reportId===report?.id;
 const open=visited&&disclosure.open;
 const {footer}=useContext(ReplyProcessContext);
 const {projectId}=useContext(ReplyExecutionSource)??{};
 const lastStep=useRef<{binding:string;step:SpecialistStep;glyph:GlyphName}>(undefined);
 const isOperation=(item:CodexActivityItem):item is Exclude<CodexActivityItem,{kind:'text'}>=>item.kind!=='text'&&item.kind!=='task';
 const allOps=step?activity.filter(isOperation):[];
 const stepCalls=step?allOps.filter(item=>item.stepId===step.id):[];
 const stepNative=step?nativeCalls.filter(card=>(card.data as {stepId?:string}|undefined)?.stepId===step.id):[];
 const runningCall=stepCalls.filter(item=>item.status==='running').at(-1)
  ??allOps.filter(item=>item.status==='running').at(-1);
 const latestCall=runningCall??stepCalls.at(-1)??allOps.at(-1);
 const runningNative=stepNative.filter(card=>card.status==='running'||card.status==='pending').at(-1)
  ??(step?nativeCalls.filter(card=>card.status==='running'||card.status==='pending').at(-1):undefined);
 const latestNative=runningNative??stepNative.at(-1)
  ??(step?nativeCalls.at(-1):undefined);
 const previous=lastStep.current?.binding===binding?lastStep.current:undefined;
 const glyph=runningCall?codexOperationGlyph(runningCall)
  :runningNative?progressGlyph(runningNative)
  :latestCall?codexOperationGlyph(latestCall)
  :latestNative?progressGlyph(latestNative)
  :'lakeWorkflow';
 useLayoutEffect(()=>{if(step)lastStep.current={binding,step,glyph};},[binding,step,glyph]);
 const totalCalls=stepCalls.length+stepNative.length||(runningCall||runningNative?1:0);
 let liveMeta:string|undefined;
 if(step){
  if(runningCall){
   const action=liveStepCallLabel(runningCall);
   liveMeta=totalCalls>1?`正在${action} · 第 ${totalCalls} 项操作`:`正在${action}`;
  }else if(runningNative){
   const action=toolDescription(runningNative);
   liveMeta=totalCalls>1?`正在${action} · 第 ${totalCalls} 项操作`:`正在${action}`;
  }else if(totalCalls>1){
   liveMeta=`已执行 ${totalCalls} 项操作`;
  }
 }
 const painted=step??previous?.step;
 const moving=!!step&&animateStep;
 const target=projectId&&author.roleId&&author.taskId?{projectId,roleId:author.roleId,taskId:author.taskId,sessionId:author.sessionId}:undefined;
 const duration=specialistElapsed(report?.author?.durationMs);
 const reportAction=!!(target||progress?.steps.length||activity.length);
 const toggle=()=>{if(!open)onInspect?.();setDisclosure({binding,reportId:report?.id,open:!open});};
 const action={controls:id,expanded:open,sessionId:author.sessionId,taskId:author.taskId,
  label:`查看${author.name}的执行过程`,onClick:toggle};
 const waitingAction=target&&waiting?{...action,text:waiting,label:waiting}:undefined;
 const reportStatus=report&&footer?.reportId===report.id?footer.status:undefined;
 const hasMetadata=!!report&&!!(reportAction||duration||reportStatus);
 const metadata=hasMetadata?<ReplyFooter inline backend={author.execution} duration={duration}
  status={reportStatus} action={reportAction?action:undefined}/>:undefined;
 const flow=<div className="pilot-specialist-flow" data-settlement={!!report||undefined}>
  {children}
  {!report&&<div className="specialist-live-step-slot" data-shown={!!step||undefined} aria-hidden={!step} inert={!step}>
   <div>
    {painted&&<button type="button" className="specialist-live-step" aria-expanded={open} aria-controls={id}
     data-specialist-process={author.taskId} data-specialist-session={author.sessionId} onClick={toggle}>
     <span key={painted.id} className="specialist-live-step-caption">
      <CodexOperationIcon glyph={step?glyph:previous?.glyph??'lakeWorkflow'} active={moving}/>
      <span aria-live="polite"><StatusText active={moving} text={/^正在/.test(painted.title)?painted.title:`正在${painted.title}`}/></span>
     </span>
     {liveMeta&&<span className="specialist-live-step-meta">{liveMeta}</span>}
     <Glyph name="next" size={12} className="turn-duration-chevron"/>
    </button>}
   </div>
  </div>}
  {!report&&!step&&waiting&&<div className="specialist-waiting-entry" aria-live={waitingAction?'polite':undefined}>
   <ReplyFooter liveStatus={waitingAction?undefined:waiting} action={waitingAction}/>
  </div>}
  <InlineExecutionRecords id={id} open={open}>
   {visited&&<>
    <SpecialistStepRecords progress={progress} activeId={step?.id} activity={activity} nativeCalls={nativeCalls} live={live} reportText={report?.text} chronological={!!report}/>
    {target&&(waiting
     ?<TaskExecutionRecords target={target} workerId={author.workerId} root={author.rootTurnId} live={live} hideChecklist/>
     :(hasOperations||report)&&<DeferredDisclosure className="reply-coordination-records" summary="原始执行记录">
      <TaskExecutionRecords target={target} workerId={author.workerId} root={author.rootTurnId} live={live} hideChecklist/>
     </DeferredDisclosure>)}
    <PilotCoordinationRecords reportId={report?.id} workerId={author.workerId}/>
   </>}
  </InlineExecutionRecords>
 </div>;
 return <>{renderHeader(metadata,hasMetadata&&!!author.execution)}{flow}</>;
}
