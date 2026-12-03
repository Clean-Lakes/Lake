import type {AICard,AIView,Message,SessionSnapshot} from '../../shared/contracts';
import {approvalPresentation} from './approvalPresentation';
import type {GlyphName} from './Icons';
import {pilotWorkerInvocation,type PilotSpecialistRow} from './pilotSpecialistReplies';
import {matchesSpecialistInspection,type SpecialistInspectionTarget} from './specialistInspection';
import {specialistTaskSteps} from './specialistTaskListModel';
import {replyActivityStatus} from './turnStatus';

export type SpecialistConversationStep=ReturnType<typeof specialistTaskSteps>[number];
export type SpecialistConversationAction={
 label:string;
 title:string;
 at?:string;
 note?:string;
 tone?:'active'|'attention';
 icon:GlyphName;
 review?:boolean;
};
export type SpecialistConversationStepPhase='running'|'waiting_user'|'waiting_external'|'recorded';
export type SpecialistReportSource=SpecialistInspectionTarget&{id:string;rootTurnId:string};

const liveStates=new Set(['running','waiting_approval','waiting_input','waiting_external','queued']);
const cardRoot=(card:AICard)=>(card.data as {root_turn_id?:string}|undefined)?.root_turn_id;

function invocationSteps(snapshot:SessionSnapshot,rootTurnId:string,startAt:string){
 const cards=(snapshot.ai?.cards??[]).filter(card=>{
  const root=cardRoot(card);
  return root?root===rootTurnId:card.at>=startAt;
 });
 return specialistTaskSteps(snapshot,{cards});
}

export function specialistReportSource(projectId:string|undefined,message:Message):SpecialistReportSource|undefined{
 const {author}=message;
 if(!projectId||message.role!=='assistant'||message.conversation||!author?.workerId||
    !author.sessionId||!author.taskId||!author.roleId||!author.rootTurnId)return;
 return {projectId,sessionId:author.sessionId,taskId:author.taskId,roleId:author.roleId,rootTurnId:author.rootTurnId,id:message.id};
}

/** The same Worker can continue after a partial report. Only the report's SDK
 * invocation can supply its step summary, even when the canonical Task is reused. */
export function specialistReportSteps(source:SpecialistReportSource,snapshot:SessionSnapshot|undefined){
 const view=snapshot?.ai;
 const task=snapshot?.superagent?.task;
 if(!snapshot||!view||!task||!matchesSpecialistInspection(snapshot,source))return;
 if(view.rootTurnId===source.rootTurnId&&view.turnStartedAt&&!liveStates.has(view.replyStatus??view.status)&&
    !liveStates.has(view.status)&&!['queued','running','waiting_user','waiting_external'].includes(task.state))
  return invocationSteps(snapshot,source.rootTurnId,view.turnStartedAt);
 const recorded=specialistTaskSteps(snapshot,{cards:view.cards.filter(card=>cardRoot(card)===source.rootTurnId),includeGoal:false});
 return recorded.length?recorded:undefined;
}

function reviewAction(view:AIView|undefined,fallback:string,at?:string):SpecialistConversationAction{
 const question=view?.question?.questions?.[0];
 const approval=view?.pending??view?.pendingApprovals?.[0];
 const approvalTitle=approval?.call?.name?approvalPresentation(approval).title:undefined;
 const title=question?.title?.trim()||approvalTitle||fallback;
 return {label:'待确认',title,note:question?.reason?.trim(),icon:'alert',tone:'attention',review:true,at};
}

export function liveSpecialistExecution({
 row,snapshot,available,working,finished,
}:{
 row:PilotSpecialistRow;
 snapshot?:SessionSnapshot;
 available:boolean;
 working:boolean;
 finished:boolean;
}):{steps:SpecialistConversationStep[];action?:SpecialistConversationAction;phase:SpecialistConversationStepPhase}{
 const invocation=snapshot&&pilotWorkerInvocation(row,snapshot);
 const view=invocation?.view;
 const status=replyActivityStatus(view);
 const steps=snapshot&&invocation?invocationSteps(snapshot,invocation.rootTurnId,invocation.turnStartedAt):[];
 if(finished||['completed','failed','cancelled','interrupted','paused'].includes(status??''))return {steps,phase:'recorded'};
 if(!available)return {steps,phase:'recorded',action:steps.length?{
  label:'进度暂未更新',title:'正在重连',icon:'clock',
 }:undefined};

 const {phase,label,updatedAt}=row.activity;
 const taskState=row.worker.task.state;
 if(phase==='queued'&&taskState==='queued')return {steps,phase:'recorded',action:{label:'已接单',title:label,icon:'clock',at:updatedAt}};
 const pending=!!(view?.question?.id||view?.pending?.id||view?.pendingApprovals?.some(item=>item.id)||invocation&&snapshot?.hostKeyTrust);
 const input=phase==='waiting_input'||status==='waiting_input';
 const hostApproval=phase==='waiting_approval'||status==='waiting_approval';
 if(pending||steps.length&&(input||hostApproval||taskState==='waiting_user')){
  const fallback=phase==='waiting_input'||phase==='waiting_approval'?label:input?'等待你补充信息':'等待确认';
  return {steps,phase:'waiting_user',action:reviewAction(view,fallback,updatedAt)};
 }
 if(steps.length&&(status==='waiting_external'||phase==='waiting_external'||taskState==='waiting_external'))
  return {steps,phase:'waiting_external',action:{label:'等待外部结果',title:phase==='waiting_external'?label:'等待外部结果',icon:'clock',tone:'attention',at:updatedAt}};

 const activeStep=steps.find(step=>step.status==='running');
 if(working&&steps.length)
  return {steps,phase:'running',action:{label:'当前行动',title:(phase==='tool'?label:activeStep?.title)||label,
   icon:'lakeActivity',tone:'active',at:updatedAt}};
 return {steps,phase:'recorded'};
}
