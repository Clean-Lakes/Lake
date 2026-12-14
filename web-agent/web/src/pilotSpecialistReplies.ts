import type {AICard,AIView,Message,SessionSnapshot,SpecialistChannelEntry,SpecialistReplyAuthor,SuperWorker,SuperWorkspace} from '../../shared/contracts';
import {activityCallStatus,specialistActivity,type CodexAction,type CodexActivityItem} from '../../shared/codex-activity';
import {directExternalOperationData,isExternalToolProgress} from '../../shared/external-agents';
import {liveSpecialistReplies} from '../../shared/specialist-replies';
import {quietCoordination} from './coordinationActivity';
import {pilotWorkerFailure} from './superPilotActivity';
import {compareTime} from './timeline';
import {executionCard,nativeControlCard} from './workerExecutionModel';
import {progressGlyph} from './activity';
import {isTerminalCommand} from './miniBoxModel';
import {turnStatus} from './turnStatus';

type PilotSpecialistActivity=Omit<NonNullable<SuperWorker['activity']>,'phase'>&{phase:NonNullable<SuperWorker['activity']>['phase']|'updating'};
export type PilotSpecialistRow={projectId:string;routerSessionId?:string;worker:SuperWorker;activity:PilotSpecialistActivity;sourceMessageId:string;sourceCreatedAt:string;author:SpecialistReplyAuthor;reportedTurns:string[];continuity?:'updating'|'terminal';observedRootTurnId?:string;finalReport?:Message};

/** The UI may retain a dispatch slot, never transfer it to another owner. */
export function pilotSpecialistBinding(row:PilotSpecialistRow){
 const {worker}=row,backend=worker.execution?.backend;
 return JSON.stringify([row.projectId,row.routerSessionId??row.activity.sourceSessionId,worker.id,worker.roleId,worker.sessionId,worker.task.taskId,worker.task.executionGoalId,backend?.kind,backend?.kind==='acp'?backend.agent:undefined,row.sourceMessageId,row.sourceCreatedAt]);
}

function workerDispatch(worker:SuperWorker,sessionId:string,messages:Message[]){
 return [...messages].reverse().find(message=>message.sessionId===sessionId&&message.dispatch?.workerId===worker.id&&message.dispatch.taskId===worker.task.taskId&&message.dispatch.roleId===worker.roleId&&message.dispatch.sessionId===worker.sessionId)?.dispatch;
}

function workerReportedTurns(worker:SuperWorker,sessionId:string,messages:Message[]){
 return messages.flatMap(message=>message.sessionId===sessionId&&message.author?.workerId===worker.id&&message.author.sessionId===worker.sessionId&&message.author.taskId===worker.task.taskId&&message.author.roleId===worker.roleId&&message.author.rootTurnId?[message.author.rootTurnId]:[]);
}

/** A host report may be written by a different SDK invocation of the same task. */
function workerFinalReport(row:PilotSpecialistRow,sessionId:string,messages:Message[],observedRootTurnId?:string){
 const {worker,sourceMessageId}=row;
 return [...messages].reverse().find(message=>{
  const author=message.author;
  if(message.role!=='assistant'||message.sessionId!==sessionId||(message.replyToMessageId&&message.replyToMessageId!==sourceMessageId)||
     author?.kind!=='specialist'||author.workerId!==worker.id||author.roleId!==worker.roleId||
     author.sessionId!==worker.sessionId||author.taskId!==worker.task.taskId)return false;
  if(observedRootTurnId&&author.rootTurnId===observedRootTurnId)return true;
  // Failure receipts have no submitted-report ID. After reopening, use their
  // explicit human source and the exact parked worker verified above.
  return message.replyToMessageId===sourceMessageId&&(
   message.id===worker.pilotReport?.messageId||!observedRootTurnId&&!!author.rootTurnId&&!!pilotWorkerFailure(worker)||
   !!observedRootTurnId&&!!author.rootTurnId&&Date.parse(message.createdAt)>=Date.parse(row.activity.updatedAt)
  );
 });
}

/** Committed source bindings place each live specialist in its original user turn. */
export function pilotDispatchRows(workspace:SuperWorkspace|null|undefined,sessionId:string,messages:Message[]):PilotSpecialistRow[]{
 if(!workspace?.active||workspace.project.routerSessionId!==sessionId)return [];
 const users=new Map(messages.filter(message=>message.role==='user'&&message.sessionId===sessionId).map(message=>[message.id,message]));
 return workspace.workers.flatMap(worker=>{
  if(worker.parentWorkerId||worker.task.sessionId!==worker.sessionId||worker.task.projectId&&worker.task.projectId!==workspace.project.projectId)return [];
  if(['archived','stopped'].includes(worker.assignmentState))return [];
  const failure=pilotWorkerFailure(worker);
  if(!failure&&['completed','failed','cancelled'].includes(worker.task.state))return [];
  const activity:PilotSpecialistActivity|undefined=worker.activity??(failure&&worker.pilotSourceMessageId?{
   phase:'updating',label:failure,updatedAt:worker.task.updatedAt??'',sourceSessionId:worker.sourceSessionId,sourceMessageId:worker.pilotSourceMessageId,
  }:undefined);
  if(!activity||activity.sourceSessionId&&activity.sourceSessionId!==sessionId)return [];
  const dispatch=workerDispatch(worker,sessionId,messages);
  const source=activity.sourceSessionId===sessionId?activity.sourceMessageId:undefined;
  if(!source&&!dispatch)return [];
  const sourceMessageId=source??dispatch!.sourceMessageId,user=users.get(sourceMessageId);
  if(!user)return [];
  const channel=workspace.channels?.find(item=>item.roleId===worker.roleId);
  const reports=workerReportedTurns(worker,sessionId,messages);
  return [{projectId:workspace.project.projectId,routerSessionId:sessionId,worker,activity,sourceMessageId,sourceCreatedAt:user.createdAt,reportedTurns:reports,
   ...(failure&&{continuity:'terminal' as const}),
   author:{kind:'specialist',name:worker.roleName,roleId:worker.roleId,avatarId:worker.avatarId,workerId:worker.id,sessionId:worker.sessionId,taskId:worker.task.taskId,
    channelSessionId:channel?.sessionId??dispatch?.channelSessionId,execution:worker.execution?.backend}}];
 });
}

/** Keep an already observed dispatch in place across workspace/report refreshes.
 * Its exact delivered report takes over the same slot. Keep the observed root so
 * stale activity cannot flash it back; a fresh source binding admits the next root.
 */
export function continuousPilotDispatchRows(previous:PilotSpecialistRow[],workspace:SuperWorkspace|null|undefined,sessionId:string,messages:Message[],observedRoots:ReadonlyMap<string,string>=new Map()):PilotSpecialistRow[]{
 if(!workspace?.active||workspace.project.routerSessionId!==sessionId)return [];
 const fresh=new Map(pilotDispatchRows(workspace,sessionId,messages).map(row=>[row.worker.id,row]));
 const prior=new Map(previous.map(row=>[row.worker.id,row]));
 const users=new Map(messages.filter(message=>message.role==='user'&&message.sessionId===sessionId).map(message=>[message.id,message]));
 return workspace.workers.flatMap(worker=>{
  let row=fresh.get(worker.id);
  if(!row){
   const old=prior.get(worker.id);
   if(!old||worker.parentWorkerId||worker.assignmentState==='archived'||worker.task.sessionId!==worker.sessionId||worker.task.projectId&&worker.task.projectId!==workspace.project.projectId)return [];
   const user=users.get(old.sourceMessageId);
   if(!user||user.createdAt!==old.sourceCreatedAt||old.projectId!==workspace.project.projectId||old.routerSessionId!==sessionId||pilotSpecialistBinding(old)!==pilotSpecialistBinding({...old,worker}))return [];
   const activity=worker.activity,dispatch=workerDispatch(worker,sessionId,messages);
   if(activity?.sourceSessionId&&activity.sourceSessionId!==sessionId)return [];
   const source=activity?.sourceSessionId===sessionId?activity.sourceMessageId:undefined;
   if(source?source!==old.sourceMessageId:dispatch&&dispatch.sourceMessageId!==old.sourceMessageId)return [];
   const terminal=['completed','failed','cancelled'].includes(worker.task.state)||worker.assignmentState==='stopped';
   // A queued/fast reply can settle before its first visible SDK packet. A
   // host report ID still proves the same display slot and its conclusion.
   if(terminal&&!worker.pilotReport&&!observedRoots.get(pilotSpecialistBinding(old)))return [];
   const labels:Partial<Record<SuperWorker['task']['state'],string>>={completed:'执行结束',failed:'执行失败',cancelled:'已停止',waiting_user:'等待你补充信息',waiting_external:'等待外部结果',paused:'已暂停',blocked:'已暂停',queued:'等待开始'};
   const channel=workspace.channels?.find(item=>item.roleId===worker.roleId);
   row={...old,worker,continuity:terminal?'terminal':'updating',author:{...old.author,name:worker.roleName,channelSessionId:channel?.sessionId??dispatch?.channelSessionId??old.author.channelSessionId,execution:worker.execution?.backend},reportedTurns:workerReportedTurns(worker,sessionId,messages),
    activity:{phase:'updating',label:worker.assignmentState==='stopped'?'已停止':labels[worker.task.state]??'进度暂未更新',updatedAt:worker.task.updatedAt??old.activity.updatedAt,sourceSessionId:sessionId,sourceMessageId:old.sourceMessageId}};
  }
  const observedRootTurnId=observedRoots.get(pilotSpecialistBinding(row));
  const finalReport=workerFinalReport(row,sessionId,messages,observedRootTurnId);
  // On reopen, a durable failure reply belongs to the same historical stack
  // as its peers. Only an already-rendered live slot needs the handoff.
  if(finalReport&&pilotWorkerFailure(worker)&&!prior.has(worker.id))return [];
  return [{...row,observedRootTurnId,finalReport}];
 });
}

export function specialistSnapshotMatches(row:PilotSpecialistRow,snapshot:SessionSnapshot){
 const {worker}=row,task=snapshot.superagent?.task;
 return snapshot.session.id===worker.sessionId&&snapshot.session.projectId===row.projectId&&
  snapshot.superagent?.roleId===worker.roleId&&task?.taskId===worker.task.taskId&&
  (!worker.task.executionGoalId||task.executionGoalId===worker.task.executionGoalId);
}

/** Execution ending and its formal report can arrive on separate streams. */
export function awaitingPilotReport(row:PilotSpecialistRow,snapshot?:SessionSnapshot){
 if(row.worker.assignmentState==='stopped'||['failed','cancelled'].includes(row.worker.task.state))return false;
 if(row.worker.task.state==='completed'&&row.worker.pilotReport)return true;
 if(row.continuity==='terminal')return row.worker.task.state==='completed';
 // The worker snapshot can report completion before the workspace does.
 return !!row.observedRootTurnId&&!!snapshot&&specialistSnapshotMatches(row,snapshot)&&snapshot.superagent?.task.state==='completed'&&
  (!snapshot.ai?.rootTurnId||snapshot.ai.rootTurnId===row.observedRootTurnId);
}

/** A pending tool receipt is not an approval. Only the current turn or
 * the owning worker can ask the user to make a decision. */
export function specialistTurnStatus(row:PilotSpecialistRow,view?:AIView){
 const status=view&&turnStatus(undefined,view,view.cards.filter(card=>card.status!=='pending'),view.turnStartedAt??row.sourceCreatedAt,Date.now());
 const phase=row.activity.phase;
 const waiting=status?.phase==='waiting'||['waiting_approval','waiting_input','waiting_external'].includes(phase);
 const current=status?.phase==='waiting'?view:undefined;
 const state=current?.status.startsWith('waiting_')?current.status:current?.replyStatus;
 const waitingFor=current?.question||state==='waiting_input'||phase==='waiting_input'?'question' as const
  :current?.pending||current?.pendingApprovals?.length||state==='waiting_approval'||phase==='waiting_approval'?'approval' as const:undefined;
 const waitLabel=waiting?((status?.phase==='waiting'?status.state:undefined)||row.activity.label||'等待中'):undefined;
 return {status,waitingFor,waitLabel};
}

export type PilotReplyPresentation={binding:string;entry?:SpecialistChannelEntry};

/** Keep the last committed public segment until the host's exact report takes
 * over. A late completion snapshot is audit data, not another public update. */
export function pilotSpecialistPresentation(row:PilotSpecialistRow,snapshot:SessionSnapshot|undefined,previous?:PilotReplyPresentation){
 if(awaitingPilotReport(row,snapshot)&&previous?.binding===pilotSpecialistBinding(row)&&
  previous.entry?.reply?.turnId===row.observedRootTurnId)return previous.entry;
 return pilotSpecialistReply(row,snapshot);
}

export function pilotWorkerInvocation(row:PilotSpecialistRow,snapshot:SessionSnapshot){
 if(!specialistSnapshotMatches(row,snapshot)||row.activity.phase==='queued')return undefined;
 const view=snapshot.ai;
 if(!view?.turnStartedAt||!view.rootTurnId)return undefined;
 // A missing activity no longer proves where a new invocation came from: it
 // could be a direct specialist-channel request on the same worker/task.
 if(row.continuity&&view.rootTurnId!==row.observedRootTurnId)return undefined;
 const started=Date.parse(view.turnStartedAt),source=Date.parse(row.sourceCreatedAt);
 if(!Number.isFinite(started)||!Number.isFinite(source)||started<source)return undefined;
 return {view,rootTurnId:view.rootTurnId,turnStartedAt:view.turnStartedAt};
}

function nativeActivityKind(card:AICard):CodexAction {
 if(card.type==='shell'||isTerminalCommand(card))return 'command';
 if(/^(write|edit|append|delete|multi_edit)(_|$)/i.test(card.title??''))return 'edit';
 if(['lakeFile','lakeFolder','lakeSearch'].includes(progressGlyph(card)))return 'read';
 return 'integration';
}

/** One ordered sequence of public text and actual tools from the current root. */
export function pilotSpecialistTimeline(view:AIView|undefined,taskId:string,root:string|undefined):CodexActivityItem[] {
 if(!view||!root)return [];
 const external=specialistActivity(view,taskId,root);
 if(external.some(item=>item.kind==='text'))return external;
 return view.cards.flatMap((card):CodexActivityItem[]=>{
  const data=card.data as {root_turn_id?:string;taskId?:string;agentRunId?:string;childSessionId?:string;source?:string;stepId?:string}|undefined;
  if(data?.root_turn_id!==root||data.taskId&&data.taskId!==taskId||data.agentRunId||data.childSessionId)return [];
  if(card.type==='message'||card.type==='text')return card.content?.trim()?[{kind:'text',id:card.id,text:card.content}]:[];
  if(data.source==='external_agent')return specialistActivity({cards:[card]},taskId,root);
  if(external.length||!(card.type==='shell'||card.type==='operation'&&card.title)||quietCoordination(card)||nativeControlCard(card)||
    ['ask_user_question','TodoWrite','TodoRead','todo_write','todo_read'].includes(card.title??''))return [];
  const status=['succeeded','success'].includes(card.status)?'completed':card.status==='pending'?'unknown':activityCallStatus(card.status);
  return [{kind:nativeActivityKind(card),id:card.id,text:card.title??'调用工具',status,at:card.at,stepId:data.stepId}];
 });
}

export function continuePilotSpecialistTimeline(previous:CodexActivityItem[]|undefined,next:CodexActivityItem[]) {
 if(!previous?.length)return next;
 if(!next.length)return previous;
 // Recover a missing operation at its recorded position. Retain entries omitted
 // by a rolling snapshot beside the nearest surviving entries.
 const present=new Set(next.map(item=>item.id));
 const preceding=new Map<string,CodexActivityItem[]>();
 let omitted:CodexActivityItem[]=[];
 let lastShared:string|undefined;
 for(const item of previous){
  if(!present.has(item.id)){omitted.push(item);continue;}
  if(omitted.length){preceding.set(item.id,omitted);omitted=[];}
  lastShared=item.id;
 }
 if(lastShared===undefined)return [...previous,...next];
 return next.flatMap(item=>[...(preceding.get(item.id)??[]),item,...(item.id===lastShared?omitted:[])]);
}

function pilotExternalOperation(row:PilotSpecialistRow,snapshot:SessionSnapshot,rootTurnId:string){
 const backend=row.worker.execution?.backend,execution=snapshot.superagent?.execution;
 const runs=backend?.kind==='acp'&&execution?.backend.kind==='acp'&&execution.backend.agent===backend.agent?
  new Set(execution.runs.filter(run=>run.scope==='worker'&&run.agent===backend.agent).map(run=>run.id)):new Set<string>();
 const taskId=row.worker.task.executionGoalId??row.worker.task.taskId;
 return (card:AICard)=>{
  if(!runs.has(card.id))return undefined;
  const data=directExternalOperationData(card,rootTurnId);
  return data?.taskId===taskId?data:undefined;
 };
}

/** A newly opened external invocation is only an envelope until it records work. */
export function pilotSpecialistHasOperations(row:PilotSpecialistRow,snapshot?:SessionSnapshot){
 const invocation=snapshot&&pilotWorkerInvocation(row,snapshot);
 if(!invocation)return false;
 const {view,rootTurnId,turnStartedAt}=invocation;
 const taskId=row.worker.task.executionGoalId??row.worker.task.taskId;
 return view.cards.some(card=>{
  if(!executionCard(card)||quietCoordination(card)||compareTime(card.at,turnStartedAt)<0)return false;
  const data=card.data as {source?:string;taskId?:string;root_turn_id?:string;agentRunId?:string;childSessionId?:string;external_tool_progress?:unknown}|undefined;
  if(data?.taskId&&data.taskId!==taskId||data?.root_turn_id&&data.root_turn_id!==rootTurnId||data?.agentRunId||data?.childSessionId)return false;
  const exceptional=card.status==='failed'||card.status==='unknown';
  if(data?.source==='external_agent')return exceptional||isExternalToolProgress(data.external_tool_progress);
  return exceptional||!nativeControlCard(card);
 })||!!view.agentRuns?.some(run=>run.sessionId===row.worker.sessionId&&run.taskId===taskId&&run.rootTurnId===rootTurnId);
}

/** Public current-invocation prose only; thinking, tools and old replies stay private. */
export function pilotSpecialistReply(row:PilotSpecialistRow,snapshot?:SessionSnapshot){
 if(!snapshot)return undefined;
 const invocation=pilotWorkerInvocation(row,snapshot);
 if(!invocation)return undefined;
 const {view,rootTurnId,turnStartedAt}=invocation;
 const operation=pilotExternalOperation(row,snapshot,rootTurnId);
 const cards=view.cards.map(card=>{
  const data=operation(card);
  const reply=data?.external_reply as {id?:unknown;content?:unknown}|undefined;
  const publicSegment=reply&&typeof reply.id==='string'&&reply.id&&typeof reply.content==='string'?reply:undefined;
  return data?{...card,type:'message',...(publicSegment?{id:publicSegment.id as string,content:publicSegment.content as string}:{}),at:card.at<turnStartedAt?turnStartedAt:card.at}:card;
 });
 const projectedSnapshot={...snapshot,ai:{...view,cards}};
 return liveSpecialistReplies([projectedSnapshot],[row.worker]).find(entry=>entry.reply?.turnId===rootTurnId);
}
