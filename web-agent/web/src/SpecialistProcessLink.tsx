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
export function SpecialistProcessLink({author,reportId,reportText,progress,onInspect,active=false,live=false,liveStatus,renderHeader,metadataBelowHeader=false}:{
 author?:SpecialistReplyAuthor;reportId?:string;reportText?:string;progress?:SpecialistSteps;onInspect?:()=>void;active?:boolean;live?:boolean;liveStatus?:string;
 renderHeader?:(metadata?:ReactNode)=>ReactNode;metadataBelowHeader?:boolean;
}){
 const id=useId(),[expanded,setExpanded]=useState(false);
 const {footer}=useContext(ReplyProcessContext);
 const {projectId}=useContext(ReplyExecutionSource)??{};
 const duration=specialistElapsed(author?.durationMs);
 const inline=!!renderHeader&&!metadataBelowHeader;
 if(!projectId||!hasTaskProcess(author)){
  const metadata=<ReplyFooter inline={inline} duration={duration} liveStatus={liveStatus}/>;
  return <>{renderHeader?.(inline?metadata:undefined)}{!inline&&metadata}</>;
 }
 const status=footer&&footer.reportId===reportId?footer.status:undefined;
 const metadata=<ReplyFooter inline={inline} status={status} liveStatus={liveStatus} duration={duration} action={{
  label:`查看${author.name}的执行过程`,controls:id,taskId:author.taskId,sessionId:author.sessionId,expanded,liveMotion:active,
  onClick:()=>{onInspect?.();setExpanded(value=>!value);},
 }}/>;
 return <>
  {renderHeader?.(inline?metadata:undefined)}
  <div className="reply-execution">
   {!inline&&metadata}
   <InlineExecutionRecords id={id} open={expanded}>
    <TaskExecutionRecords target={{projectId,roleId:author.roleId,sessionId:author.sessionId,taskId:author.taskId}}
     workerId={author.workerId} root={author.rootTurnId} progress={progress} live={live}
     chronological={metadataBelowHeader} reportText={reportText}/>
    <PilotCoordinationRecords reportId={reportId}/>
   </InlineExecutionRecords>
  </div>
 </>;
}
