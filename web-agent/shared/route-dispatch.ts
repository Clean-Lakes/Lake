import type {AICard} from "./contracts";

export function record(value:unknown):Record<string,unknown>|undefined {
 if(typeof value==='string'){try{value=JSON.parse(value)}catch{return}}
 return value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined;
}
const nonempty=(value:unknown):value is string=>typeof value==='string'&&!!value.trim();

/** Match assessments explain a dispatch and do not participate in its identity. */
export function routeCommitInput(input:Record<string,unknown>) {
 const {candidate_scores:_scores,...command}=input;
 return command;
}

function stable(value:unknown):unknown {
 if(Array.isArray(value))return value.map(stable);
 return value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,stable(item)])):value;
}

export function routingCall(card:AICard) {
 if(card.type!=='operation'||card.title!=='route_work')return;
 const args=record(record(card.data)?.arguments)??{};
 const {event_id,part_key,action,role_ids,role_id,task_id}=args;
 if(!nonempty(event_id)||!nonempty(part_key)||!['create','assign','followup'].includes(String(action)))return;
 if(role_ids!=null&&(!Array.isArray(role_ids)||!role_ids.length||!role_ids.every(nonempty)||new Set(role_ids).size!==role_ids.length))return;
 const roles=Array.isArray(role_ids)?[...role_ids].sort():nonempty(role_id)?[role_id]:[];
 const {reason:_reason,...request}=routeCommitInput(args);
 if(Array.isArray(role_ids))request.role_ids=roles;
 return {identity:JSON.stringify([record(card.data)?.root_turn_id,stable(request)]),eventId:event_id,partKey:part_key,action,roles,taskId:task_id};
}

function dispatchReady(
 dispatch:Record<string,unknown>|undefined,
 recorded:boolean,
 allowUnresolvedOperations:boolean,
 allowRecordedSupplement = false
) {
 const state=dispatch?.state;
 const stateReady=state===undefined||state==='queued'||state==='running'||allowRecordedSupplement&&state==='recorded';
 if(!stateReady)return false;
 const unresolved=dispatch?.unresolvedOperations;
 if(!allowUnresolvedOperations&&(unresolved===true||typeof unresolved==='number'&&unresolved>0))return false;
 return recorded||state==='queued'||state==='running'||allowRecordedSupplement&&state==='recorded';
}

/** A recorded handoff can identify who owns the conversation before their
 * earlier operations settle. The caller must also match the saved forwards. */
export function routeDispatchReceipt(card:AICard,call:NonNullable<ReturnType<typeof routingCall>>,{allowRecordedHandoff=false}={}) {
 const result=record(card.content);
 if(!result||result.eventId!==call.eventId||result.partKey!==call.partKey||!nonempty(result.taskId))return;
 const recheck=call.action==='followup'&&nonempty(call.taskId)&&result.action==='create'&&result.recoveryOfTaskId===call.taskId&&result.taskId!==call.taskId&&
   Array.isArray(result.assignments)&&result.assignments.length===1&&record(result.assignments[0])?.executionId===result.taskId;
 if(!recheck&&(result.action!==call.action||call.taskId&&call.taskId!==result.taskId))return;
 const recorded=record(result.handoff)?.recorded===true;
 const allowUnresolvedOperations=allowRecordedHandoff&&recorded;
 const isFollowup=result.action==='followup';
 if(result.assignments!==undefined){
  if(!Array.isArray(result.assignments)||!result.assignments.length)return;
  const members=result.assignments.map(record);
  if(members.some(member=>!member||!nonempty(member.workerId)||!nonempty(member.sessionId)||!nonempty(member.roleId)||
   !dispatchReady(record(member.dispatch),recorded,allowUnresolvedOperations,isFollowup&&recorded&&record(member.supplement)?.state==='recorded')))return;
  for(const key of ['roleId','workerId','sessionId'])if(new Set(members.map(member=>member![key])).size!==members.length)return;
  const roles=members.map(member=>member!.roleId).sort();
  if(!call.roles.length||JSON.stringify(roles)===JSON.stringify(call.roles))return result;
  return;
 }
 if(!nonempty(result.workerId)||call.roles.length&&(call.roles.length!==1||result.roleId!==call.roles[0]))return;
 if(dispatchReady(record(result.dispatch),recorded,allowUnresolvedOperations,isFollowup&&recorded&&record(result.supplement)?.state==='recorded'))return result;
}

export function confirmsDispatch(card:AICard,call:NonNullable<ReturnType<typeof routingCall>>):boolean {
 return !!routeDispatchReceipt(card,call);
}

/** Only a single missing recipient may be corrected. All other request fields,
 * including scope, quote and SDK root, must stay identical. Never infer by name. */
export function correctedSpecialistRequestKey(card:AICard):string|undefined {
 const call=routingCall(card),args=record(record(card.data)?.arguments),root=record(card.data)?.root_turn_id;
 if(!call||call.action!=='create'||!args||!nonempty(root)||!nonempty(args.role_id)||
  ['role_ids','role_key','role_instructions'].some(key=>args[key]!=null))return;
 const {role_id:_role,reason:_reason,...request}=routeCommitInput(args);
 return JSON.stringify([root,stable(request)]);
}

/** A fresh check may correct stale resource selection only with host proof.
 * Preserve the exact predecessor, recipient, user quote, deliverable and root. */
export function correctedResourceSelectionRequestKey(card:AICard):string|undefined {
 const call=routingCall(card),args=record(record(card.data)?.arguments),root=record(card.data)?.root_turn_id;
 if(!call||call.action!=='create'||!args||!nonempty(root)||!nonempty(args.role_id)||!nonempty(args.predecessor_task_id)||
  ['role_ids','role_key','role_instructions'].some(key=>args[key]!=null))return;
 const {resource_ids:_resources,reason:_reason,...request}=routeCommitInput(args);
 return JSON.stringify([root,stable(request)]);
}

/** Presentation only; cards remain immutable. Corrected recipients additionally
 * require a host-verified annotation and the exact later dispatch receipt. */
export function recoveredRouteFailures(cards:readonly AICard[]):Set<string> {
 const succeeded=new Set<string>(),later=new Map<string,AICard>(),recovered=new Set<string>();
 for(let index=cards.length-1;index>=0;index--){
  const card=cards[index]!,call=routingCall(card);
  if(!call)continue;
  if(['completed','succeeded','success'].includes(card.status)&&confirmsDispatch(card,call)){
   succeeded.add(call.identity);later.set(card.id,card);
  }else if(card.status==='failed'){
   if(succeeded.has(call.identity))recovered.add(card.id);
   else {
    const proof=record(record(card.data)?.routingRecovery),success=typeof proof?.recoveredBy==='string'?later.get(proof.recoveredBy):undefined;
    const key=correctedSpecialistRequestKey(card);
    if(proof?.kind==='corrected_missing_specialist'&&success&&key&&key===correctedSpecialistRequestKey(success))recovered.add(card.id);
    if(proof?.kind==='corrected_resource_selection'&&success){
     const args=record(record(card.data)?.arguments),next=record(record(success.data)?.arguments),resources=args?.resource_ids;
     const resourceKey=correctedResourceSelectionRequestKey(card);
     if(Array.isArray(resources)&&resources.length>0&&resources.every(nonempty)&&new Set(resources).size===resources.length&&
      next&&!Object.hasOwn(next,'resource_ids')&&resourceKey&&resourceKey===correctedResourceSelectionRequestKey(success))recovered.add(card.id);
    }
   }
  }
 }
 return recovered;
}
