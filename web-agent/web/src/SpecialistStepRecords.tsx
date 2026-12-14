import type {AICard} from '../../shared/contracts';
import type {CodexActivityItem} from '../../shared/codex-activity';
import type {SpecialistSteps} from '../../shared/specialist-steps';
import {CodexActivity} from './CodexActivity';
import {DisclosureSummary} from './DisclosureSummary';
import {LakeAgentTrail} from './LakeAgentTrail';

export function SpecialistStepRecords({progress,activeId,activity,nativeCalls=[],live=false,reportText,chronological=false}:{
 progress?:SpecialistSteps;activeId?:string;activity:CodexActivityItem[];nativeCalls?:AICard[];live?:boolean;reportText?:string;chronological?:boolean;
}){
 const steps=progress?.steps??[];
 const stepIds=new Set(steps.map(step=>step.id));
 const hasOperations=activity.some(item=>item.kind!=='text'&&item.kind!=='task');
 const showActivityTrail=steps.length===0&&hasOperations;
 const showTrail=steps.length>0||showActivityTrail;
 const other=showActivityTrail||chronological&&!steps.length?[]:activity.filter(item=>item.kind==='text'
  ?!chronological&&!!item.text.trim()&&item.text.trim()!==reportText?.trim()
  :!item.stepId||!stepIds.has(item.stepId));
 return <>
  {chronological&&!showTrail&&<CodexActivity items={activity} reportText={reportText} stageSummary/>}
  {steps.length>0&&<section className="specialist-step-records" aria-label="任务步骤">
   <div className="specialist-step-heading">任务步骤</div>
   <LakeAgentTrail progress={progress} activeId={activeId} activity={activity} nativeCalls={nativeCalls} live={live}/>
  </section>}
  {showActivityTrail&&<section className="specialist-step-records" aria-label="任务步骤">
   <div className="specialist-step-heading">执行步骤</div>
   <LakeAgentTrail activity={activity} nativeCalls={nativeCalls} live={live} fallbackToActivity defaultCollapseSubsteps/>
  </section>}
  {other.length>0&&(steps.length>0
   ?<details className="reply-coordination-records"><DisclosureSummary>其他执行记录</DisclosureSummary><CodexActivity items={other} reportText={reportText}/></details>
   :<CodexActivity items={other} reportText={reportText}/>)}
 </>;
}
