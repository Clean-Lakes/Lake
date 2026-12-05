import {updateCodexActivity,type CodexActivityItem} from '../../shared/codex-activity';
import type {AICard,SessionEvent,SessionSnapshot} from '../../shared/contracts';
import {directExternalOperationData,isExternalAgentId,isExternalToolProgress} from '../../shared/external-agents';
import {specialistReplyPhaseForTurn,specialistStepsForTurn} from '../../shared/specialist-steps';

function replyPhaseUpdate(snapshot:SessionSnapshot,event:SessionEvent){
 const task=snapshot.superagent?.task;
 const phase=event.specialistReplyPhase;
 return specialistReplyPhaseForTurn(phase,task?.executionGoalId??task?.taskId,snapshot.ai?.rootTurnId)?{specialistReplyPhase:phase}:{};
}

export function applySpecialistSteps(previous:SessionSnapshot|null,event:SessionEvent):SessionSnapshot|null {
 const ai=previous?.ai,task=previous?.superagent?.task;
 const progress=specialistStepsForTurn(event.specialistSteps,task?.executionGoalId??task?.taskId,ai?.rootTurnId);
 if(!previous||previous.session.id!==event.sessionId||!ai||!progress)return null;
 if(event.seq<=previous.cursor)return previous;
 if(ai.specialistSteps?.source==='explicit_plan')return {...previous,cursor:event.seq};
 return {...previous,cursor:event.seq,ai:{...ai,specialistSteps:progress,...replyPhaseUpdate(previous,event)}};
}

export function applySpecialistToolUpdate(previous:SessionSnapshot|null,event:SessionEvent):SessionSnapshot|null {
 const update=event.specialistToolUpdate,ai=previous?.ai,task=previous?.superagent?.task;
 if(!previous||previous.session.id!==event.sessionId||ai?.status!=='running'||!task||!update?.id||!update.title||!update.at||
    !update.rootTurnId||update.rootTurnId!==ai.rootTurnId||update.taskId!==(task.executionGoalId??task.taskId)||
    !['running','completed','failed'].includes(update.status))return null;
 if(event.seq<=previous.cursor)return previous;
 const index=ai.cards.findIndex(card=>card.id===update.id),existing=ai.cards[index];
 const data=existing?.data as {root_turn_id?:string;taskId?:string;source?:string;agentRunId?:string;childSessionId?:string}|undefined;
 if(existing&&(existing.type!=='operation'||data?.root_turn_id!==update.rootTurnId||data.taskId!==update.taskId||
    data.source==='external_agent'||data.agentRunId||data.childSessionId))return null;
 const card:AICard={...existing,id:update.id,type:'operation',title:update.title,at:update.at,status:update.status,
  data:{source_message_id:ai.sourceMessageIds?.[0],...data,taskId:update.taskId,root_turn_id:update.rootTurnId,stepId:update.stepId}};
 const cards=ai.cards.slice();
 if(index<0)cards.push(card);else cards[index]=card;
 return {...previous,cursor:event.seq,ai:{...ai,cards,totalCards:ai.totalCards+(index<0?1:0),...replyPhaseUpdate(previous,event)}};
}

// Live events address one item. They carry its received prefix, making replay,
// dropped packets and Unicode boundaries independent of network chunking.
// Snapshots remain authoritative for completion, approvals and reconnection.
export function applyLiveText(previous:SessionSnapshot|null,event:SessionEvent):SessionSnapshot|null {
 const update=event.textUpdate,ai=previous?.ai;
 if(!previous||previous.session.id!==event.sessionId||!ai||!update||typeof update.content!=='string'||!update.id)return null;
 if(event.seq<=previous.cursor)return previous;
 if(update.target==='agent'){
  const index=ai.agentRuns?.findIndex(run=>run.id===update.id)??-1;
  if(index<0||!update.textId)return null;
  const run=ai.agentRuns![index]!;
  if(run.status!=='running')return null;
  const agentRuns=ai.agentRuns!.map((item,i)=>i===index?{...item,liveText:update.content,liveTextId:update.textId}:item);
  return {...previous,cursor:event.seq,ai:{...ai,agentRuns}};
 }
 if(update.target!=='card'||!['message','thinking','operation'].includes(update.cardType??'')||ai.status!=='running'||!update.rootTurnId||update.rootTurnId!==ai.rootTurnId)return null;
 const index=ai.cards.findIndex(card=>card.id===update.id);
 if(update.cardType==='operation'&&!directExternalOperationData(ai.cards[index],update.rootTurnId))return null;
 if(update.externalReply&&(update.cardType!=='operation'||typeof update.externalReply.id!=='string'||!update.externalReply.id||typeof update.externalReply.content!=='string'))return null;
 if(update.codexItem){
  const data=ai.cards[index]?.data as {taskId?:string;codex_activity?:CodexActivityItem[];external_agent?:string}|undefined;
  if(update.cardType!=='operation'||!data||!isExternalAgentId(data.external_agent)||!update.codexTaskId||data.taskId!==update.codexTaskId)return null;
  const cards=ai.cards.slice();
  cards[index]={...cards[index]!,content:update.content,data:{...data,codex_activity:updateCodexActivity(data.codex_activity??[],update.codexItem),
    ...(update.externalReply&&{external_reply:update.externalReply})}};
  return {...previous,cursor:event.seq,ai:{...ai,cards,...replyPhaseUpdate(previous,event)}};
 }
 if(index<0&&!update.at)return null;
 if(index>=0&&ai.cards[index]!.status!=='running')return null;
 const cards=index<0?[...ai.cards,{id:update.id,type:update.cardType!,content:update.content,status:'running',at:update.at!,data:{root_turn_id:update.rootTurnId,source_message_id:ai.sourceMessageIds?.[0]}}]:ai.cards.map((card,i)=>i===index?{...card,content:update.content,...(update.externalReply?{data:{...(card.data as Record<string,unknown>),external_reply:update.externalReply}}:{})}:card);
 return {...previous,cursor:event.seq,ai:{...ai,cards,totalCards:ai.totalCards+(index<0?1:0),...replyPhaseUpdate(previous,event)}};
}

/** Live counts update one known root operation while the rest of the snapshot stays intact. */
export function applyExternalToolUpdate(previous:SessionSnapshot|null,event:SessionEvent):SessionSnapshot|null{
 const update=event.externalToolUpdate,ai=previous?.ai,task=previous?.superagent?.task;
 if(!previous||previous.session.id!==event.sessionId||!update?.id||!update.rootTurnId||ai?.status!=='running'||
    ai.rootTurnId!==update.rootTurnId||!task||update.taskId!==(task.executionGoalId??task.taskId)||!isExternalToolProgress(update.progress))return null;
 if(event.seq<=previous.cursor)return previous;
 const index=ai.cards.findIndex(card=>card.id===update.id);
 const card=ai.cards[index],data=directExternalOperationData(card,update.rootTurnId);
 if(card?.status!=='running'||data?.taskId!==update.taskId)return null;
 const cards=ai.cards.slice();
 const detailed=event.textUpdate?.codexItem?applyLiveText(previous,event)?.ai?.cards[index]:undefined;
 cards[index]={...(detailed??card),data:{...data,...(detailed?.data as object|undefined),external_tool_progress:update.progress}};
 return {...previous,cursor:event.seq,ai:{...ai,cards,...replyPhaseUpdate(previous,event)}};
}
