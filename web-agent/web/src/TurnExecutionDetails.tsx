import {createContext,useId,useState,type ReactNode} from 'react';
import {InlineExecutionRecords} from './InlineExecutionRecords';
import {ReplyDuration,type ReplyDurationProps} from './ReplyDuration';
import {ReplyFooter,ReplyProcessContext} from './ReplyFooter';
import {ReplyIdentity} from './ReplyIdentity';
import {replyElapsed} from './replyDurationState';
import {turnStatus} from './turnStatus';
import {quietCoordination} from './coordinationActivity';
import {recoveredRouteFailures} from './routeDispatchPresentation';
import {GroupDispatchHandoff,type GroupDispatchStage} from './GroupDispatchThinking';
import type {UserMessageProcess} from './UserMessageCopy';
export const RoutingRecoveryContext=createContext<ReadonlySet<string>>(new Set());
export function TurnExecutionDetails({details,processNotices,onInspect,presentingReply=false,hideLive=false,hideStatus=false,delegated=false,quietGroupRouting=false,compactIdentity=false,renderUser,children,specialistReplies,collaboration,conclusions,groupDispatch,footerReportId,coordinationWorkerId,replyHeaderId,...timing}:{
 hideStatus?:boolean;hideLive?:boolean;delegated?:boolean;quietGroupRouting?:boolean;renderUser?:(process?:UserMessageProcess)=>ReactNode;
 children?:ReactNode;specialistReplies?:ReactNode;collaboration?:(footer:ReactNode)=>ReactNode;conclusions?:ReactNode;
 groupDispatch?:{stage?:GroupDispatchStage;animate:boolean};
 footerReportId?:string;coordinationWorkerId?:string;replyHeaderId?:string;details:ReactNode[];processNotices?:readonly {status:string;label:string}[];onInspect?:()=>void;presentingReply?:boolean;compactIdentity?:boolean;
}&ReplyDurationProps){
 const id=useId();
 const {live,phase,duration,state}=turnStatus(timing.timing,timing.view,timing.cards??[],timing.latestUserAt??'',Date.now());
 const [replyClock,setReplyClock]=useState({presenting:presentingReply,at:Date.now()});
 if(replyClock.presenting!==presentingReply)setReplyClock({presenting:presentingReply,at:Date.now()});
 // A completed view can arrive before its final timing record. Keep the
 // conclusion timing in place while that record catches up.
 const preview=live&&presentingReply&&!hideLive&&(phase==='streaming'||state==='回复结束');
 // Detail visibility belongs to the reader, never to a streaming/status update.
 const [open,setOpen]=useState(false);
 const recoveredRouting=recoveredRouteFailures(timing.cards??[]);
 const livePilot=live&&timing.assistantIdentity?.pilot;
 const latestStep=livePilot?undefined:timing.cards?.filter(card=>['operation','shell'].includes(card.type)&&!quietCoordination(card)&&!recoveredRouting.has(card.id)).at(-1);
 const disclosure=details.length?{open,controls:id,onToggle:()=>{
  onInspect?.();
  setOpen(value=>!value);
 }}:undefined;
 const liveNotice=livePilot?undefined:processNotices?.map(notice=>notice.label).join(' · ')??timing.detailNotice;
 const settledStatus=state==='回复结束'?undefined:state;
 const stoppedDispatch=delegated&&state==='已停止';
 const processOnRequest=stoppedDispatch||quietGroupRouting;
 const requestProcess=processOnRequest&&disclosure?{...disclosure,label:stoppedDispatch?'查看派单记录':'查看执行过程'}:undefined;
 const foldFailure=!!disclosure&&settledStatus==='未完成';
 const combinedReportId=!live&&!replyHeaderId?footerReportId:undefined;
 const footerStatus=foldFailure?undefined:settledStatus;
 const showPilotOutcome=!live&&!replyHeaderId&&!collaboration&&!!timing.assistantIdentity?.pilot&&!!footerStatus;
 const footerDuration=preview&&timing.timing?replyElapsed(timing.timing,replyClock.at):duration;
 const displayedDuration=disclosure||replyHeaderId||showPilotOutcome||!timing.assistantIdentity?.pilot?footerDuration:undefined;
 const displayedStatus=preview?liveNotice:footerStatus;
 const settledFooter=!combinedReportId&&(disclosure||displayedDuration||displayedStatus)?{
  preview,status:displayedStatus,duration:displayedDuration,action:disclosure&&{
   text:timing.processLabel,controls:id,expanded:open,onClick:disclosure.onToggle
  },
 }:undefined;
 const detailNotice=processNotices?.map(item=>item.label).join(' · ')??timing.detailNotice;
 const notice=[foldFailure?settledStatus:undefined,detailNotice].filter(Boolean).join(' · ');
 const records=<>{notice&&<p className="execution-detail-note">{notice}</p>}{details}</>;
 const executionRecords=disclosure&&<InlineExecutionRecords id={id} open={open}>
  {stoppedDispatch&&<ReplyFooter duration={live?undefined:duration} status={settledStatus}/>}
  {records}
 </InlineExecutionRecords>;
 const showProcess=!processOnRequest&&!hideStatus&&(!live||!hideLive);
 const header=showProcess&&(!live||preview)&&replyHeaderId&&settledFooter
  ?{id:replyHeaderId,footer:settledFooter,records:executionRecords}:undefined;
 const summary=live&&!preview?<ReplyDuration {...timing} latestStep={latestStep} detailNotice={liveNotice} disclosure={disclosure}/>
  :settledFooter&&<ReplyFooter {...settledFooter} inline={showPilotOutcome}/>;
 const standalone=showProcess&&!header&&summary&&<div className={showPilotOutcome?'ai-chat-message ai-role-assistant reply-execution':'reply-execution'}>
  {showPilotOutcome?<ReplyIdentity identity={timing.assistantIdentity} compact={compactIdentity} motion="still" metadata={summary}/>:summary}
  {executionRecords}
 </div>;
 const specialistProgress=<>{specialistReplies}{collaboration?.(live?undefined:standalone)}</>;
 return <RoutingRecoveryContext.Provider value={recoveredRouting}><ReplyProcessContext.Provider value={{
  footer:!processOnRequest&&(combinedReportId||coordinationWorkerId)?{reportId:combinedReportId,workerId:coordinationWorkerId,status:footerStatus,records:disclosure?records:undefined}:undefined,header
 }}>
  {renderUser?.(requestProcess)}
  {processOnRequest&&executionRecords&&<div className="reply-execution" hidden={!open}>{executionRecords}</div>}
  {children}{(!collaboration||live)&&standalone}
  {groupDispatch?<GroupDispatchHandoff {...groupDispatch} hasProgress={!!(specialistReplies||collaboration)}>
    {specialistProgress}
  </GroupDispatchHandoff>:specialistProgress}
  {conclusions}
 </ReplyProcessContext.Provider></RoutingRecoveryContext.Provider>;
}
