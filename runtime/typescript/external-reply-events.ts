import type {AICard,SessionEvent} from '../../web-agent/shared/contracts';
import type {ExternalEvent,ExternalRun} from './acp/types';

type WorkerRun=Pick<ExternalRun,'purpose'|'childSessionId'|'agentRunId'>;
function rootWorker(run:WorkerRun){
 return run.purpose==='worker'&&!run.childSessionId&&!run.agentRunId;
}

/** Only a root Worker's public ACP text gets a prefix event; the audit card stays an operation. */
export function externalReplyTextUpdate(run:WorkerRun,event:Pick<ExternalEvent,'kind'>,card:AICard,rootTurnId?:string):Partial<SessionEvent>{
 if(event.kind!=='text'||!rootWorker(run)||!rootTurnId)return {};
 const reply=(card.data as {external_reply?:{id?:unknown;content?:unknown}}|undefined)?.external_reply;
 const externalReply=typeof reply?.id==='string'&&reply.id&&typeof reply.content==='string'?{id:reply.id,content:reply.content}:undefined;
 return {textUpdate:{target:'card',id:card.id,content:card.content??'',cardType:'operation',at:card.at,rootTurnId,...(externalReply&&{externalReply})}};
}

/** Project tool lifecycles as counts. Tool names, arguments and outputs stay in the execution record. */
export function externalToolProgressUpdate(run:WorkerRun&Pick<ExternalRun,'id'|'taskId'|'rootTurnId'|'events'>,event:Pick<ExternalEvent,'kind'|'callId'>):SessionEvent['externalToolUpdate']{
 if(!rootWorker(run)||!run.rootTurnId||!run.taskId||!event.callId||(event.kind!=='tool'&&event.kind!=='tool_update'))return;
 const calls=new Map<string,'running'|'completed'|'failed'>();
 for(const item of run.events){
  if(!item.callId)continue;
  if(item.kind==='tool'&&item.status==='running'&&!calls.has(item.callId))calls.set(item.callId,item.status);
  else if(item.kind==='tool_update'&&(item.status==='completed'||item.status==='failed'))calls.set(item.callId,item.status);
 }
 if(!calls.size)return;
 let running=0,failed=0;
 for(const status of calls.values()){
  if(status==='running')running++;
  if(status==='failed')failed++;
 }
 return {id:run.id,taskId:run.taskId,rootTurnId:run.rootTurnId,progress:{total:calls.size,running,failed}};
}
