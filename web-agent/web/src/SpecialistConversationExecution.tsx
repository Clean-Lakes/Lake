import {useContext,useEffect,useState} from 'react';
import type {SessionSnapshot,SpecialistReplyAuthor} from '../../shared/contracts';
import {api} from './api';
import {DisclosureSummary} from './DisclosureSummary';
import {Glyph,type GlyphName} from './Icons';
import {ReplyProcessContext} from './ReplyFooter';
import {sessionInspectorId,type InspectSpecialist} from './SessionInspectorContext';
import {specialistReportSteps,type SpecialistConversationAction,type SpecialistConversationStep,
 type SpecialistConversationStepPhase,type SpecialistReportSource} from './specialistConversationExecutionModel';

export type SpecialistReportReader=(source:SpecialistReportSource,signal:AbortSignal)=>Promise<SessionSnapshot|undefined>;
type ReportRead={key:string;steps?:SpecialistConversationStep[];failed?:boolean};

// The ordinary Worker snapshot exposes the real invocation root. Task-scoped
// snapshots substitute the goal's original root even when the Worker resumed.
export const readSpecialistReportSnapshot:SpecialistReportReader=(source,signal)=>api.snapshot(source.sessionId,signal);

const stepLabels:Record<string,{label:string;glyph:GlyphName}>={
 completed:{label:'已完成',glyph:'check'},
 running:{label:'执行中',glyph:'loader'},
 waiting_user:{label:'待确认',glyph:'alert'},
 waiting_external:{label:'等待外部结果',glyph:'clock'},
 recorded:{label:'上次进行至此',glyph:'clock'},
 pending:{label:'待执行',glyph:'clock'},
 queued:{label:'排队中',glyph:'clock'},
 paused:{label:'已暂停',glyph:'pause'},
 blocked:{label:'未完成',glyph:'alert'},
 failed:{label:'执行失败',glyph:'alert'},
 cancelled:{label:'已停止',glyph:'stop'},
 unknown:{label:'结果不确定',glyph:'alert'},
};

function ConversationStepList({steps,phase}:{steps:SpecialistConversationStep[];phase:SpecialistConversationStepPhase}){
 const running=steps.filter(step=>step.status==='running').length;
 const explicitWait=steps.some(step=>step.status===phase);
 return <ol aria-label="已登记的任务步骤">{steps.map(step=>{
  let status=step.status;
  if(status==='running'&&phase!=='running')status=phase!=='recorded'&&!explicitWait&&running===1?phase:'recorded';
  const current=status==='running'||phase!=='recorded'&&status===phase;
  const presentation=Object.hasOwn(stepLabels,status)?stepLabels[status]!:{label:'状态未报告',glyph:'clock' as const};
  return <li key={step.id} data-state={status} aria-current={current?'step':undefined}>
   <Glyph name={presentation.glyph} className="specialist-conversation-step-icon" size={14}/>
   <span>{step.title}</span><small>{presentation.label}</small>
  </li>;
 })}</ol>;
}

function ConversationAction({action,onReview}:{action:SpecialistConversationAction;onReview?:()=>void}){
 const date=action.at?new Date(action.at):undefined;
 const time=date&&Number.isFinite(date.getTime())?date.toLocaleTimeString('zh-CN',{hour12:false}):undefined;
 const hasTitle=action.title!==action.label;
 return <div className="specialist-conversation-action" data-tone={action.tone}>
  <span className="specialist-conversation-action-icon"><Glyph name={action.icon} size={15}/></span>
  <strong className="specialist-conversation-action-label" role={hasTitle?undefined:'status'}>{action.label}</strong>
  {time&&<time dateTime={action.at}>{time}</time>}
  {hasTitle&&<p role="status">{action.title}</p>}
  {(action.note||onReview)&&<div className="specialist-conversation-action-footer">
   {action.note&&<span>{action.note}</span>}
   {onReview&&<button type="button" aria-controls={sessionInspectorId} onClick={event=>{
    event.currentTarget.focus({preventScroll:true});
    onReview();
   }}>
    查看确认<Glyph name="next" size={12}/>
   </button>}
  </div>}
 </div>;
}

export function SpecialistConversationExecution({
 action,steps:liveSteps,phase='recorded',source,snapshot,readReport,author,onInspect,available=true,visible=true,
}:{
 action?:SpecialistConversationAction;
 steps?:SpecialistConversationStep[];
 phase?:SpecialistConversationStepPhase;
 source?:SpecialistReportSource;
 snapshot?:SessionSnapshot;
 readReport?:SpecialistReportReader;
 author?:SpecialistReplyAuthor;
 onInspect?:InspectSpecialist;
 available?:boolean;
 visible?:boolean;
}){
 const {pilot}=useContext(ReplyProcessContext);
 const [choice,setChoice]=useState<{key:string;open:boolean}>();
 const [read,setRead]=useState<ReportRead>();
 const reportKey=source?JSON.stringify([source.projectId,source.sessionId,source.taskId,source.roleId,source.rootTurnId,source.id]):'';
 const saved=read?.key===reportKey?read:undefined;
 const suppliedSteps=source?specialistReportSteps(source,snapshot):undefined;
 const steps=source?suppliedSteps??saved?.steps:liveSteps;
 const hasSteps=!!steps?.length;
 const canDisclose=source?(hasSteps||!!readReport):hasSteps;
 const open=choice?.key===reportKey?choice.open:!source&&!!action;
 const needsRead=!!source&&!!readReport&&open&&available&&!suppliedSteps&&!saved;
 useEffect(()=>{
  if(!needsRead||!source||!readReport)return;
  const controller=new AbortController();
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]);
  void readReport(source,signal).then(snapshot=>{
   if(!controller.signal.aborted)setRead({key:reportKey,steps:specialistReportSteps(source,snapshot)});
  },()=>{
   if(!controller.signal.aborted)setRead({key:reportKey,failed:true});
  });
  return ()=>controller.abort();
 },[needsRead,reportKey,readReport]);
 if(!action&&!canDisclose)return null;
 const completed=steps?.filter(step=>step.status==='completed').length??0;
 const onReview=available&&action?.review&&author&&onInspect?()=>onInspect(author,pilot):undefined;
 return <section className="specialist-conversation-execution" aria-label="专员执行进度" data-compact={!action||undefined} data-hidden={!visible||undefined}>
  {action&&<ConversationAction action={action} onReview={onReview}/>}
  {canDisclose&&<details open={open} className="specialist-conversation-steps">
   <DisclosureSummary onClick={event=>{event.preventDefault();setChoice({key:reportKey,open:!open});}}>
    <strong>任务步骤</strong>
    {hasSteps&&<span className="specialist-conversation-step-progress">
     <span className="specialist-conversation-step-meter" aria-hidden="true" style={{gap:Math.min(3,18/steps!.length)}}>
      {steps!.map(step=><span key={step.id} data-complete={step.status==='completed'||undefined}/>)}
     </span>
     <span>{`${completed} / ${steps!.length} 已完成`}</span>
    </span>}
   </DisclosureSummary>
   {open&&(hasSteps?<ConversationStepList steps={steps!} phase={phase}/>:<div className="specialist-conversation-steps-message" role="status">
    {saved?.failed?<>任务步骤读取失败。<button type="button" onClick={()=>setRead(undefined)}>重试</button></>:
     needsRead?'正在读取任务步骤…':!available&&!saved?'连接恢复后可读取任务步骤。':
      suppliedSteps||saved?.steps?'这轮没有已登记的任务步骤。':'这轮的步骤记录不可用。'}
   </div>)}
  </details>}
 </section>;
}
