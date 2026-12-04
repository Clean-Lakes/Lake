import {useContext,useId,useState,type ReactNode} from 'react';
import type {SpecialistReplyAuthor} from '../../shared/contracts';
import type {SpecialistSteps} from '../../shared/specialist-steps';
import {InlineExecutionRecords} from './InlineExecutionRecords';
import {PilotCoordinationRecords,ReplyFooter,ReplyProcessContext} from './ReplyFooter';
import {ReplyExecutionSource,TaskExecutionRecords} from './TaskExecutionRecords';
import {specialistElapsed} from './replyDurationState';

export function hasTaskProcess(author?:SpecialistReplyAuthor):author is SpecialistReplyAuthor & {taskId:string;roleId:string} {
 return !!(author?.taskId&&author.workerId&&author.roleId&&author.sessionId);
}

/** Read the task attached to this reply when the reader opens it. */
export function SpecialistProcessLink({author,reportId,progress,onInspect,active=false,live=false,liveStatus,renderHeader}:{
 author?:SpecialistReplyAuthor;reportId?:string;progress?:SpecialistSteps;onInspect?:()=>void;active?:boolean;live?:boolean;liveStatus?:string;
 renderHeader?:(metadata?:ReactNode)=>ReactNode;
}){
 const id=useId(),[expanded,setExpanded]=useState(false);
 const {footer}=useContext(ReplyProcessContext);
 const {projectId}=useContext(ReplyExecutionSource)??{};
 const duration=specialistElapsed(author?.durationMs);
 if(!projectId||!hasTaskProcess(author)){
  const metadata=<ReplyFooter inline={!!renderHeader} duration={duration} liveStatus={liveStatus}/>;
  return renderHeader?renderHeader(metadata):metadata;
 }
 const status=footer&&footer.reportId===reportId?footer.status:undefined;
 const metadata=<ReplyFooter inline={!!renderHeader} status={status} liveStatus={liveStatus} duration={duration} action={{
  label:`查看${author.name}的执行过程`,controls:id,taskId:author.taskId,sessionId:author.sessionId,expanded,liveMotion:active,
  onClick:()=>{onInspect?.();setExpanded(value=>!value);},
 }}/>;
 return <>
  {renderHeader?.(metadata)}
  <div className="reply-execution">
   {!renderHeader&&metadata}
   <InlineExecutionRecords id={id} open={expanded}>
    <TaskExecutionRecords target={{projectId,roleId:author.roleId,sessionId:author.sessionId,taskId:author.taskId}}
     workerId={author.workerId} root={author.rootTurnId} progress={progress} live={live}/>
    <PilotCoordinationRecords reportId={reportId}/>
   </InlineExecutionRecords>
  </div>
 </>;
}
