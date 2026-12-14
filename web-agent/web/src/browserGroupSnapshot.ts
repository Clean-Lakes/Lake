import type {BrowserGroupProcess, BrowserGroupReply, BrowserGroupTurn, Message, ReplyTiming, SessionSnapshot, SuperWorker, SuperWorkspace, WorkSession} from '../../shared/contracts';
import type {AgentBackendRef} from '../../shared/external-agents';

const workerKey=(turnId:string,workerId:string)=>`${turnId}:${workerId}`;
const processView=(session:string,process:BrowserGroupProcess,turns:number)=>({
  ...process,session,cardsOffset:0,totalCards:process.cards.length,turns,
  usage:{input:0,output:0,total:0,known:false},profile:'core',
});

function turnReply(sessionId: string, turn: BrowserGroupTurn, reply: BrowserGroupReply, index: number): Message {
  const id=reply.id??`${turn.id}-reply-${index}`;
  const specialist=reply.specialist;
  const agent=specialist?.agent;
  const execution:AgentBackendRef|undefined=agent==='native'?{kind:'native'}:agent?{kind:'acp',agent}:undefined;
  const worker=reply.conversation?undefined:turn.workers?.find(worker=>worker.id===specialist?.memberId);
  const taskId=worker&&workerKey(turn.id,worker.id);
  return {
    id, sessionId, role:'assistant', text:reply.text, createdAt:reply.createdAt??turn.createdAt, replyToMessageId:turn.id,
    codexActivity:reply.codexActivity,
    conversation:reply.conversation&&{...reply.conversation,sourceMessageId:turn.id},
    author:specialist||reply.author!=='Pilot'?{
      kind:'specialist',name:reply.author,roleId:specialist?.roleId,workerId:taskId??specialist?.memberId??specialist?.roleId??id,
      sessionId:taskId??sessionId,taskId,rootTurnId:worker?.process?.rootTurnId,avatarId:specialist?.avatarId,execution,durationMs:reply.durationMs,
    }:undefined,
  };
}

function turnTiming(turn: BrowserGroupTurn): ReplyTiming {
  const saved=turn.timing;
  if(saved)return {...saved,messageId:turn.id};
  const status=turn.state==='pending'||turn.state==='waiting_approval'?'running':turn.state==='answered'?'completed':'failed';
  return {messageId:turn.id,startedAt:turn.createdAt,finishedAt:'',status};
}

/** Only the invitation's display data enters the standard conversation renderer. */
export function browserGroupSnapshot(sessionId: string, title: string, newestFirst: readonly BrowserGroupTurn[], status: WorkSession['status']): SessionSnapshot {
  const turns=[...newestFirst].reverse();
  const active=turns.find(turn=>turn.pilot?.status==='running')??newestFirst.find(turn=>turn.state==='pending'&&!turn.timing?.finishedAt);
  const latest=turns.at(-1);
  const current=active??latest;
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
    ai:{...processView(sessionId,{
      ...current?.pilot,status:active?'running':current?.pilot?.status??status,
      cards:turns.flatMap(turn=>turn.pilot?.cards??[]),
    },turns.length),sourceMessageIds:current?[current.id]:undefined},
  };
}

/** Bind the shared task and reply components to the current invitation's records. */
export function browserGroupWorkspace(snapshot:SessionSnapshot, turns:readonly BrowserGroupTurn[]) {
  const sessionId=snapshot.session.id, workers:SuperWorker[]=[];
  const workerSnapshots=new Map<string,SessionSnapshot>();
  for(const turn of turns)for(const row of turn.workers??[]){
    const id=workerKey(turn.id,row.id);
    const task={...row.task,taskId:id,sessionId:id,projectId:sessionId,originRootTurnId:row.process?.rootTurnId??'',
      acceptanceState:'not_evaluated' as const,summary:turn.replies.find(reply=>reply.id===row.pilotReport?.messageId)?.text};
    const activity=row.activity&&{...row.activity,sourceSessionId:sessionId,sourceMessageId:turn.id};
    workers.push({id,roleId:row.roleId,roleName:row.roleName,avatarId:row.avatarId,assignmentState:row.assignmentState,
      pilotReport:row.pilotReport,execution:row.execution,sessionId:id,task,activity,sourceSessionId:sessionId,
      pilotSessionId:sessionId,pilotSourceMessageId:turn.id});
    const process=row.process&&{...row.process,cards:row.process.cards.map(card=>({
      ...card,data:{...(card.data as Record<string,unknown>),taskId:id},
    }))};
    const status:WorkSession['status']=row.activity?.phase==='waiting_approval'?'waiting_approval':
      row.activity?'investigating':row.task.state==='failed'?'failed':'completed';
    workerSnapshots.set(id,{
      session:{id,projectId:sessionId,title:task.title,workspaceRole:'worker',status,createdAt:turn.createdAt,updatedAt:task.updatedAt??turn.createdAt,resourceIds:[]},
      messages:[],resources:[],specialists:[],evidence:[],actions:[],terminals:[],cursor:0,
      superagent:{task,roleId:row.roleId,pilotSessionId:sessionId,execution:row.execution},
      ai:process&&processView(id,process,1),
    });
  }
  const workspace:SuperWorkspace={active:true,project:{projectId:sessionId,routerSessionId:sessionId,version:1},workers,conversations:snapshot.chatGroupRounds};
  return {workspace,workerSnapshots};
}
