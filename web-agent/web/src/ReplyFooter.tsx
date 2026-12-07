import {createContext,useContext,type ReactNode} from 'react';
import type {AgentBackendRef} from '../../shared/external-agents';
import {AgentBackendLogo,agentTypeName} from './AgentBackendLogo';
import {DisclosureSummary} from './DisclosureSummary';
import {Glyph} from './Icons';
import {LiveTextMotionLabel} from './liveTextMotion';

type FooterAction={
 text?:string; label?:string; controls:string; expanded?:boolean; taskId?:string; sessionId?:string;
 liveMotion?:boolean; onClick:()=>void;
};

type ReplyFooterProps={
 duration?:string;status?:string;liveStatus?:string;action?:FooterAction;preview?:boolean;inline?:boolean;backend?:AgentBackendRef;leading?:ReactNode;
};

export const ReplyProcessContext=createContext<{
 footer?:{reportId?:string;workerId?:string;status?:string;records?:ReactNode};
 header?:{id:string;footer:ReplyFooterProps;records?:ReactNode};
}>({});

export function ReplyProcessHeader({id,inline,renderIdentity}:{
 id:string;inline:boolean;renderIdentity:(metadata?:ReactNode)=>ReactNode;
}){
 const {header}=useContext(ReplyProcessContext);
 const process=header?.id===id?header:undefined;
 const timing=process&&<ReplyFooter {...process.footer} inline={inline}/>;
 return <>
  {renderIdentity(inline?timing:undefined)}
  {process&&(!inline||process.records)&&<div className="reply-execution">
   {!inline&&timing}
   {process.records}
  </div>}
 </>;
}

export function PilotCoordinationRecords({reportId,workerId}:{reportId?:string;workerId?:string}){
 const {footer}=useContext(ReplyProcessContext);
 if(!footer?.records||!(reportId&&footer.reportId===reportId||workerId&&footer.workerId===workerId))return null;
 return <details className="reply-coordination-records">
  <DisclosureSummary>Pilot 协调记录</DisclosureSummary>
  {footer.records}
 </details>;
}

export function ReplyFooter({duration,status,liveStatus,action,preview=false,inline=false,backend,leading}:ReplyFooterProps) {
 const elapsed=duration?.replace(/(\d)(?=小时|分钟|秒)/g,'$1 ');
 const visibleStatus=liveStatus??status;
 if(!action&&!elapsed&&!visibleStatus&&!leading)return null;
 const specialist=!!action?.taskId;
 const label=action?.text??'执行过程';
 const backendPrefix=inline&&backend&&<span className="reply-footer-backend">
  <AgentBackendLogo backend={backend}/>
  <span className="reply-footer-backend-name">{agentTypeName(backend)}</span>
  <span className="reply-footer-sep" aria-hidden="true">·</span>
 </span>;
 const prefix=<>{backendPrefix}{leading}</>;
 const time=elapsed&&<span className="turn-status-elapsed" title={preview?'截至结论开始输出时的处理用时':'本次执行用时'}>用时 {elapsed}</span>;
 return <div className={specialist?'reply-duration reply-process-text specialist-process-link':`reply-duration reply-process-text turn-status ${preview?'is-preview':'is-finished'} reply-footer`}
  data-inline={inline||undefined} aria-label={elapsed?'回答耗时':undefined}>
  {action?<button type="button" className="turn-duration-disclosure" data-specialist-process={action.taskId} data-specialist-session={action.sessionId}
    aria-label={action.label??`查看${label}`} aria-controls={action.controls} aria-expanded={action.expanded}
    onClick={event=>{event.currentTarget.focus({preventScroll:true});action.onClick();}}>
   {prefix}
   {time||(specialist?<LiveTextMotionLabel active={!!action.liveMotion} glow>{label}</LiveTextMotionLabel>:label)}
   <Glyph name="next" size={11} className="turn-duration-chevron"/>
  </button>:<>{prefix}{time}</>}
  {visibleStatus&&<span role={liveStatus?'status':undefined}>{visibleStatus}</span>}
 </div>;
}
