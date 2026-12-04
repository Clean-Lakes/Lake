import type {AICard} from '../../shared/contracts';
import type {CodexActivityItem} from '../../shared/codex-activity';
import type {SpecialistSteps} from '../../shared/specialist-steps';
import {CodexActivity} from './CodexActivity';
import {DisclosureSummary} from './DisclosureSummary';
import {ToolStep} from './ThinkingTimeline';

export function SpecialistStepRecords({progress,activeId,activity,nativeCalls=[],live=false,reportText,chronological=false}:{
 progress?:SpecialistSteps;activeId?:string;activity:CodexActivityItem[];nativeCalls?:AICard[];live?:boolean;reportText?:string;chronological?:boolean;
}){
 const steps=progress?.steps??[];
 const stepIds=new Set(steps.map(step=>step.id));
 const other=chronological?[]:activity.filter(item=>item.kind==='text'
  ?!!item.text.trim()&&item.text.trim()!==reportText?.trim()
  :!item.stepId||!stepIds.has(item.stepId));
 return <>
  {chronological&&<CodexActivity items={activity} reportText={reportText} stageSummary/>}
  {steps.length>0&&<section className="specialist-step-records" aria-label="任务步骤">
   <div className="specialist-step-heading">任务步骤</div>
   <ol>{steps.map(step=>{
    const calls=activity.filter(item=>item.kind!=='text'&&item.stepId===step.id);
    const native=nativeCalls.filter(card=>(card.data as {stepId?:string}|undefined)?.stepId===step.id);
    return <li key={step.id} data-step-id={step.id} aria-current={step.id===activeId?'step':undefined}>
     <span className="specialist-record-title">{step.title}</span>
     {!chronological&&calls.length>0&&<CodexActivity items={calls} live={live}/>}
     {!chronological&&native.length>0&&<ol className="thinking-steps">{native.map(card=><ToolStep key={card.id} card={card} active={live&&card.status==='running'}/>)}</ol>}
    </li>;
   })}</ol>
  </section>}
  {other.length>0&&(steps.length>0
   ?<details className="reply-coordination-records"><DisclosureSummary>其他执行记录</DisclosureSummary><CodexActivity items={other} reportText={reportText}/></details>
   :<CodexActivity items={other} reportText={reportText}/>)}
 </>;
}
