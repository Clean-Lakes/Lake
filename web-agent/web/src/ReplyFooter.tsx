import {createContext,useContext,type ReactNode} from 'react';
import {Glyph} from './Icons';
import {LiveTextMotionLabel} from './liveTextMotion';
import type {PilotProcessTarget} from './SessionInspectorContext';

type FooterAction={
 text?:string; label?:string; controls:string; expanded?:boolean; side?:boolean; taskId?:string;
 liveMotion?:boolean; onClick:()=>void;
};

export const ReplyProcessContext=createContext<{
 pilot?:PilotProcessTarget;
 footer?:{reportId:string;status?:string};
 header?:{id:string;node:ReactNode};
}>({});

export function ReplyProcessHeader({id}:{id:string}){
 const {header}=useContext(ReplyProcessContext);
 return header?.id===id?header.node:null;
}

export function ReplyFooter({duration,status,liveStatus,action,preview=false}:{
 duration?:string;status?:string;liveStatus?:string;action?:FooterAction;preview?:boolean;
}) {
 const elapsed=duration?.replace(/(\d)(?=小时|分钟|秒)/g,'$1 ');
 const visibleStatus=liveStatus??status;
 if(!action&&!elapsed&&!visibleStatus)return null;
 const specialist=!!action?.taskId;
 const label=action?.text??'执行过程';
 const time=elapsed&&<span className="turn-status-elapsed" title={preview?'截至结论开始输出时的处理用时':'本次执行用时'}>用时 {elapsed}</span>;
 return <div className={specialist?'reply-duration reply-process-text specialist-process-link':`reply-duration reply-process-text turn-status ${preview?'is-preview':'is-finished'} reply-footer`} aria-label={elapsed?'回答耗时':undefined}>
  {action?<button type="button" className="turn-duration-disclosure" data-placement={action.side?'side':'inline'} data-specialist-process={action.taskId}
    aria-label={action.label??`查看${label}`} aria-controls={action.controls} aria-expanded={action.expanded}
    onClick={event=>{event.currentTarget.focus({preventScroll:true});action.onClick();}}>
   {time||(specialist?<LiveTextMotionLabel active={!!action.liveMotion} glow>{label}</LiveTextMotionLabel>:label)}
   <Glyph name="next" size={11} className="turn-duration-chevron"/>
  </button>:time}
  {visibleStatus&&<span role={liveStatus?'status':undefined}>{visibleStatus}</span>}
 </div>;
}
