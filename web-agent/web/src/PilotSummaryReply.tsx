import {useEffect,useRef,useState,type ReactNode} from 'react';
import {AssistantMarkdown} from './AssistantMarkdown';
import {LakeAIAnswer} from './LakeAIAnswer';
import type {SubscribePilotWorkerEvents} from './PilotWorkspace';
import type {PilotSummarySlot} from './routeDispatchPresentation';
import {usePilotSummaryHandoff} from './usePilotSummaryHandoff';
import {useSmoothText} from './useSmoothText';

function useSummaryPreview(slot:PilotSummarySlot,active:boolean,subscribe?:SubscribePilotWorkerEvents){
 const roundId=slot.round?.id,sessionId=slot.round?.sessionId;
 const snapshot=slot.round?.summary?.preview;
 const [latest,setLatest]=useState(snapshot);
 const preview=snapshot&&snapshot.seq>(latest?.seq??0)?snapshot:latest;
 if(preview!==latest)setLatest(preview);
 useEffect(()=>{
  if(!active||!roundId||!subscribe)return;
  let pending:typeof snapshot,frame:number|undefined;
  const unsubscribe=subscribe(roundId,{connection:()=>{},receive:event=>{
   const packet=event.pilotSummaryText;
   if(event.sessionId!==sessionId||packet?.roundId!==roundId||!Number.isSafeInteger(event.seq)||typeof packet.text!=='string')return;
   if(!pending||pending.seq<event.seq)pending={seq:event.seq,text:packet.text};
   frame??=requestAnimationFrame(()=>{
    frame=undefined;
    const next=pending;pending=undefined;
    if(next)setLatest(previous=>next.seq>(previous?.seq??0)?next:previous);
   });
  }});
  return()=>{unsubscribe();if(frame!==undefined)cancelAnimationFrame(frame);};
 },[active,roundId,sessionId,subscribe]);
 return preview?.text;
}

function SummaryProse({text,working,reveal,animateInitial,finishPending,arrive}:{
 text:string;working:boolean;reveal:boolean;animateInitial?:boolean;finishPending?:boolean;arrive:boolean;
}){
 const visible=useSmoothText(text,reveal,{animateInitial,finishPending});
 const moving=working||!!finishPending&&visible!==text;
 const observedMotion=useRef(moving);
 observedMotion.current ||= moving;
 return <AssistantMarkdown liveMotion={observedMotion.current?moving:undefined} pilotCursor={observedMotion.current} arrive={arrive}>{visible}</AssistantMarkdown>;
}

export function PilotSummaryReply({slot,connected,subscribe,arrive=false,showReplyActions=false}:{slot:PilotSummarySlot;connected:boolean;subscribe?:SubscribePilotWorkerEvents;arrive?:boolean;showReplyActions?:boolean}){
 const summarizing=!slot.final&&slot.round?.state==='summarizing';
 const observedSummary=useRef(summarizing);
 observedSummary.current ||= summarizing;
 const active=summarizing||!slot.final&&slot.round?.state==='completed'&&observedSummary.current;
 const preview=useSummaryPreview(slot,summarizing&&connected,subscribe);
 const text=slot.final?.text??preview;
 const acknowledgement=slot.acknowledgement?.content??'正在汇总';
 const {body,visible,reveal}=usePilotSummaryHandoff({
  id:text?slot.id:undefined,
  roundId:slot.round?.id??slot.final?.conversation?.id,
  connected:connected&&!!slot.acknowledgement&&text!==acknowledgement,
 });
 const summary=visible&&!!text;
 return <div ref={body} className="ai-card ai-message" data-pilot-summary={slot.id}>
  {summary ? (
   <LakeAIAnswer sessionId={slot.final?.sessionId} id={slot.final?.id} text={text} createdAt={slot.final?.createdAt} streaming={active} showActions={showReplyActions&&!!slot.final} showSources={!!slot.final}>
    <SummaryProse key={slot.id} text={text}
     working={connected&&active} reveal={connected&&active}
     animateInitial={reveal} finishPending={connected&&!active} arrive={connected&&arrive&&!reveal}/>
   </LakeAIAnswer>
  ) : (
   <SummaryProse key="acknowledgement" text={acknowledgement}
    working={connected&&active} reveal={false}
    animateInitial={false} finishPending={false} arrive={connected&&arrive&&!reveal}/>
  )}
 </div>;
}

export function PilotTaskConclusion({slot,connected,subscribe,arrive,renderReply}:{
 slot:PilotSummarySlot;connected:boolean;subscribe?:SubscribePilotWorkerEvents;arrive:boolean;
 renderReply:(body:ReactNode,working:boolean)=>ReactNode;
}){
 const working=connected&&!slot.final&&slot.round?.state==='summarizing';
 const preview=useSummaryPreview(slot,working,subscribe);
 const text=slot.final?.text??preview;
 if(!text)return null;
 if(slot.final?.jointReport?.kind==='notice')return renderReply(<p className="execution-detail-note" role="status">{text}</p>,false);
 return renderReply(<div className="ai-card ai-message" data-pilot-summary={slot.id}>
  <LakeAIAnswer sessionId={slot.final?.sessionId} id={slot.final?.id} text={text} createdAt={slot.final?.createdAt} streaming={working} showActions={!!slot.final} showSources={!!slot.final}>
   <SummaryProse text={text} working={working} reveal={working} animateInitial={working}
    finishPending={connected&&!working} arrive={connected&&(working||arrive)}/>
  </LakeAIAnswer>
 </div>,working);
}
