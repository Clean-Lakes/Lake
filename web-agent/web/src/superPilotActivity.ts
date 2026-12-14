import type {SessionSnapshot,SuperWorker,SuperWorkerActivity,SuperWorkspace,WorkSession} from '../../shared/contracts';
import type {LakeAvatarName} from '../../shared/specialist-avatars';
import type {AvatarMotion} from './superAgentPresentation';
import type {SpecialistTaskMember} from './specialistTaskListModel';

type ActiveWorker=SuperWorker&{activity:SuperWorkerActivity};
type ReportPresentation={
 loadedMessageIds:ReadonlySet<string>;
 presentedReportIds:ReadonlySet<string>;
};
const priority:Record<SuperWorkerActivity['phase'],number>={waiting_approval:0,waiting_input:1,tool:2,thinking:3,waiting_external:4,queued:5};
const fallbackLabels:Record<SuperWorkerActivity['phase'],string>={waiting_approval:'等待确认',waiting_input:'等待你补充信息',tool:'正在执行操作',thinking:'正在分析',waiting_external:'等待外部结果',queued:'等待开始'};
const finished=new Set<SuperWorker['task']['state']>(['completed','failed','cancelled']);

export type SuperPilotActivity={
 status:WorkSession['status'];
 label:string;
 idleLabel?:string;
 activeLabel?:string;
 phase:SuperWorkerActivity['phase']|'finishing'|'summarizing'|'incomplete';
 animated:boolean;
 motion:AvatarMotion;
 workerCount:number;
 participants:PilotParticipant[];
};
export type PilotParticipant=SpecialistTaskMember&{
 detail:string;
 avatarId?:LakeAvatarName;
 phase?:SuperWorkerActivity['phase']|'finishing'|'reported'|'incomplete'|'reconnecting';
 approvalWorkerId?:string;
 assignment?:{id:string;workerId?:string;startedAt?:string;endedAt?:string;received?:boolean};
};

function reconnecting(phase:SuperPilotActivity['phase'],workerCount:number,participants:PilotParticipant[]):SuperPilotActivity {
 return {status:'idle',label:'进度暂未更新，正在重连',idleLabel:'重连中',phase,animated:false,motion:'still',workerCount,participants};
}

export function isPreparationLabel(label?:string) {
 return label?.trim()==='准备处理';
}

// A shared task may have several workers. Tool changes, task revisions and
// report presentation are updates to the original assignment, not new calls.
export function pilotWorkerAssignmentId(worker:SuperWorker) {
 return JSON.stringify(['worker',worker.sessionId,worker.id,worker.task.taskId,worker.task.executionGoalId]);
}

function activityLabel(activity:SuperWorkerActivity) {
 if(isPreparationLabel(activity.label))return '';
 return activity.label.trim()||fallbackLabels[activity.phase];
}

// The workspace carries exact, redacted root execution results. A parked
// external worker can fail while its task is paused for a later retry.
export function pilotWorkerFailure(worker:SuperWorker) {
 if(worker.activity||worker.pilotReport||worker.assignmentState!=='parked')return;
 if(worker.task.state!=='failed'&&worker.task.state!=='paused')return;
 const run=worker.execution?.runs.filter(entry=>entry.scope==='worker').at(-1);
 if(run?.state==='failed')return run.error||'专员未能完成本轮。';
}

/** A finished coordinator reply can reach the UI before the Worker roster. */
export function pendingPilotWorkPresentation(snapshot:SessionSnapshot|null|undefined,workspace:SuperWorkspace|null|undefined) {
 if(!snapshot?.pilotWorkPending)return;
 const {session,cursor}=snapshot;
 if(workspace?.active&&workspace.project.projectId===session.projectId&&workspace.project.routerSessionId===session.id&&
   (workspace.cursor??-1)>=cursor)return;
 return {status:'idle' as const,label:'已派发',idleLabel:''};
}

// This is a view of live host activity, never an inference from a task's last
// status or report. Completing the Router reply does not complete its workers.
export function superPilotActivity(workspace:SuperWorkspace|null|undefined,session:Pick<WorkSession,'id'|'projectId'>|null|undefined,
 connected=true,reports?:ReportPresentation,latestSourceId?:string):SuperPilotActivity|null {
 if(!session||!workspace?.active||workspace.project.projectId!==session.projectId||workspace.project.routerSessionId!==session.id)return null;
 const scoped=workspace.workers.filter(worker=>!worker.localDuty&&!worker.parentWorkerId&&worker.assignmentState!=='archived'&&worker.assignmentState!=='stopped'&&
  worker.task.sessionId===worker.sessionId&&(!worker.task.projectId||worker.task.projectId===session.projectId));
 const workers=scoped.filter((worker):worker is ActiveWorker=>!!worker.activity&&!finished.has(worker.task.state));
 const rounds=workspace.conversations?.filter(round=>round.projectId===session.projectId&&round.sessionId===session.id&&['queued','running','summarizing'].includes(round.state))??[];
 const summoned=rounds.flatMap(round=>round.members.map(member=>({member,assignment:{
  id:JSON.stringify(['conversation',round.id,member.id]),startedAt:round.createdAt,
 }})));
 const roundMembers=summoned.filter(({member})=>member.state==='queued'||member.state==='running');
 const closing=reports?scoped.filter(worker=>{
  const report=worker.pilotReport;
  // Only a report in the loaded transcript can acknowledge presentation.
  return worker.task.state==='completed'&&report&&(!report.executionSettled||
   reports.loadedMessageIds.has(report.messageId)&&!reports.presentedReportIds.has(report.messageId));
 }):[];
 workers.sort((a,b)=>priority[a.activity.phase]-priority[b.activity.phase]||b.activity.updatedAt.localeCompare(a.activity.updatedAt)||a.sessionId.localeCompare(b.sessionId));
 const people=new Map<string,PilotParticipant>();
 const add=({roleId,roleName:name,avatarId}:Pick<SuperWorker,'roleId'|'roleName'|'avatarId'>,detail:string,
  phase:NonNullable<PilotParticipant['phase']>,moving:boolean,assignment:PilotParticipant['assignment'],approvalWorkerId?:string)=>{
  if(!roleId||roleId==='pilot')return;
  if(people.has(roleId))return;
  people.set(roleId,{key:roleId,roleId,name,avatarId,assignment,detail:connected?detail:'等待重新连接',phase:connected?phase:'reconnecting',
   moving:connected&&moving,approvalWorkerId:connected?approvalWorkerId:undefined});
 };
 const assignmentFor=(worker:SuperWorker)=>({
  id:pilotWorkerAssignmentId(worker),workerId:worker.id,
  startedAt:worker.createdAt??worker.execution?.assignedAt,
  endedAt:worker.task.state==='completed'?worker.task.updatedAt:undefined,
  received:!!worker.pilotReport&&reports?.loadedMessageIds.has(worker.pilotReport.messageId),
 });
 for(const worker of workers){
  const phase=worker.activity.phase;
  add(worker,activityLabel(worker.activity),phase,phase==='thinking'||phase==='tool',assignmentFor(worker),
   phase==='waiting_approval'?worker.id:undefined);
 }
 for(const worker of closing)add(worker,'正在提交报告','finishing',true,assignmentFor(worker));
 for(const {member,assignment} of roundMembers)add(member,member.state==='running'?'正在回应':'等待回应',
  member.state==='running'?'thinking':'queued',member.state==='running',assignment);
 const liveSources=new Set([...workers,...closing].flatMap(worker=>worker.pilotSourceMessageId?[worker.pilotSourceMessageId]:[]));
 const incomplete=scoped.flatMap(worker=>{
  const source=worker.pilotSourceMessageId;
  if(!source||source!==latestSourceId&&!liveSources.has(source))return [];
  const error=pilotWorkerFailure(worker);
  if(!error)return [];
  add(worker,error,'incomplete',false,assignmentFor(worker));
  return [worker];
 });
 const relevantSources=new Set([...liveSources,...incomplete.map(worker=>worker.pilotSourceMessageId!)]);
 const summaries=rounds.filter(round=>round.kind==='task-summary'&&round.summary?.taskId);
 if(reports&&(relevantSources.size||summaries.length))for(const worker of scoped){
  if(worker.task.state!=='completed'||!worker.pilotReport?.executionSettled||!reports.presentedReportIds.has(worker.pilotReport.messageId)||
    !worker.pilotSourceMessageId||(!relevantSources.has(worker.pilotSourceMessageId)&&
    !summaries.some(round=>round.sourceMessageId===worker.pilotSourceMessageId&&round.summary?.taskId===worker.task.taskId)))continue;
  add(worker,'报告已送达','reported',false,assignmentFor(worker));
 }
 for(const {member,assignment} of summoned){
  if(member.state==='replied')add(member,'已回应','reported',false,assignment);
  else if(member.state==='failed'||member.state==='timed_out')add(member,member.reason||'未能回应','incomplete',false,assignment);
 }
 const participants=[...people.values()].sort((a,b)=>a.key.localeCompare(b.key));
 if(!workers.length){
  if(rounds.length){
   const count=roundMembers.length;
   const summarizing=rounds.some(round=>round.kind==='task-summary'||round.state==='summarizing');
   const taskSummary=rounds.some(round=>round.kind==='task-summary');
   if(!connected)return reconnecting('thinking',count,participants);
   return {status:'investigating',label:summarizing?taskSummary?'Pilot 正在汇总专员报告':'Pilot 正在汇总专员回应':`${count} 位专员尚未回应`,
    activeLabel:summarizing?'汇总中':undefined,phase:summarizing?'summarizing':'thinking',animated:true,motion:'working',workerCount:count,participants};
  }
  if(!closing.length){
   if(!incomplete.length)return null;
   if(!connected)return reconnecting('incomplete',incomplete.length,participants);
   const label=incomplete.slice(0,4).map(worker=>`${worker.roleName}：未完成`).join('；');
   return {status:'failed',label,phase:'incomplete',animated:false,motion:'still',workerCount:incomplete.length,participants};
  }
  if(!connected)return reconnecting('finishing',closing.length,participants);
  return {status:'investigating',label:'正在收尾专员回复',activeLabel:'收尾中',phase:'finishing',animated:true,motion:'working',workerCount:closing.length,participants};
 }
 const phase=workers[0].activity.phase;
 if(!connected)return reconnecting(phase,workers.length,participants);
 const animated=phase==='thinking'||phase==='tool';
 const waiting=phase==='waiting_approval'||phase==='waiting_input';
 const described=workers.map(worker=>({name:worker.roleName,detail:activityLabel(worker.activity)})).filter(worker=>worker.detail);
 const descriptions=described.slice(0,4).map(({name,detail})=>`${name}：${detail}`);
 if(described.length>descriptions.length)descriptions.push(`另有 ${described.length-descriptions.length} 位专员`);
 return {status:waiting?'waiting_approval':animated?'investigating':'idle',label:descriptions.join('；')||'已派发',phase,
  idleLabel:phase==='queued'||phase==='waiting_external'?described[0]?.detail??'':undefined,
  animated,motion:animated?'working':'still',workerCount:workers.length,participants};
}
