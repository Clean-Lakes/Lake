import type {BrowserGroupReply, BrowserGroupTurn, Message, ReplyTiming, SessionSnapshot, WorkSession} from '../../shared/contracts';
import type {AgentBackendRef} from '../../shared/external-agents';

function turnReply(sessionId: string, turn: BrowserGroupTurn, reply: BrowserGroupReply, index: number): Message {
  const id=reply.id??`${turn.id}-reply-${index}`;
  const specialist=reply.specialist;
  const agent=specialist?.agent;
  const execution:AgentBackendRef|undefined=agent==='native'?{kind:'native'}:agent?{kind:'acp',agent}:undefined;
  return {
    id, sessionId, role:'assistant', text:reply.text, createdAt:reply.createdAt??turn.createdAt, replyToMessageId:turn.id,
    conversation:reply.conversation&&{...reply.conversation,sourceMessageId:turn.id},
    author:specialist||reply.author!=='Pilot'?{
      kind:'specialist',name:reply.author,roleId:specialist?.roleId,workerId:specialist?.memberId??specialist?.roleId??id,
      sessionId,avatarId:specialist?.avatarId,execution,durationMs:reply.durationMs,
    }:undefined,
  };
}

function turnTiming(turn: BrowserGroupTurn): ReplyTiming {
  const saved=turn.timing;
  const startedAt=saved?.startedAt??turn.createdAt;
  if(turn.state==='pending'||turn.state==='waiting_approval')return {messageId:turn.id,startedAt,finishedAt:'',status:'running'};
  const status=turn.state==='answered'?'completed':saved?.status==='cancelled'||saved?.status==='interrupted'?saved.status:'failed';
  return {messageId:turn.id,startedAt,finishedAt:saved?.finishedAt??'',status};
}

/** Only the invitation's display data enters the standard conversation renderer. */
export function browserGroupSnapshot(sessionId: string, title: string, newestFirst: readonly BrowserGroupTurn[], status: WorkSession['status']): SessionSnapshot {
  const turns=[...newestFirst].reverse();
  const active=turns.find(turn=>turn.state==='pending');
  const latest=turns.at(-1);
  const createdAt=turns[0]?.createdAt??'';
  const messages=turns.flatMap(turn=>{
    const user:Message={id:turn.id,sessionId,role:'user',text:turn.text,createdAt:turn.createdAt};
    return [user,...turn.replies.map((reply,index)=>turnReply(sessionId,turn,reply,index))];
  });
  return {
    session:{id:sessionId,projectId:sessionId,title,status,workspaceRole:'group',createdAt,updatedAt:latest?.createdAt??createdAt,resourceIds:[]},
    messages, resources:[], specialists:[], evidence:[], actions:[], terminals:[], cursor:0,
    replyTimings:turns.map(turnTiming),
    chatGroupRounds:turns.flatMap(turn=>(turn.rounds??[]).map(round=>({
      ...round,kind:'group',sessionId,projectId:sessionId,sourceMessageId:turn.id,title:turn.text,
      members:round.members.map(member=>({...member,sessionId,channelSessionId:sessionId})),
    }))),
    ai:{
      session:sessionId, status:active?'running':status, sourceMessageIds:active?[active.id]:undefined,
      cards:[], cardsOffset:0, totalCards:0, usage:{input:0,output:0,total:0,known:false}, profile:'core', turns:turns.length,
    },
  };
}
