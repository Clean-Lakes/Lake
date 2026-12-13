import {useEffect,useRef,useState,type RefObject} from 'react';
import type {ConversationReadState} from '../../shared/contracts';
import {api,readableError} from './api';
import {Glyph} from './Icons';

declare global {interface Window {lakeWindowAttention?:{isReading:()=>Promise<boolean>};}}

// A visible intersection can still sit behind an inspector, modal or floating header.
function reportIsExposed(element:HTMLElement) {
 if(document.querySelector('dialog[open],[aria-modal="true"]:not([hidden]):not([inert])'))return false;
 const box=element.closest('.conversation')?.getBoundingClientRect();
 // Inline summaries can span lines. End markers can straddle a fractional pixel.
 return Array.from(element.getClientRects()).some(rect=>{
  const left=Math.max(0,rect.left,box?.left??0),right=Math.min(window.innerWidth,rect.right,box?.right??Infinity);
  const top=Math.max(0,rect.top,box?.top??0),bottom=Math.min(window.innerHeight,rect.bottom,box?.bottom??Infinity);
  return right>left&&bottom-top>=Math.min(10,rect.height/2)&&bottom>top&&
   element.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2));
 });
}

/** Acknowledge only delivered content visible in a foreground window. Messages
 * use their end marker; a task overview can acknowledge its visible surface. */
export function ConversationReadMarker({session,state,enabled=true,surface,onSeen}:{
 session:string;state?:ConversationReadState;enabled?:boolean;surface?:RefObject<HTMLElement|null>;
 /** A per-report receipt replaces the ordinary conversation cursor write. */
 onSeen?:(cursor:string)=>void|Promise<void>;
}) {
 const marker=useRef<HTMLSpanElement>(null);
 useEffect(()=>{
  const element=surface?.current??marker.current,cursor=state?.cursor;
  if(!element||!enabled||!cursor||cursor<=(state?.seenCursor??'')||typeof IntersectionObserver==='undefined')return;
  let disposed=false,visible=false,pending=false,saved=false,timer:number|undefined;
  const acknowledge=async()=>{
   if(disposed||!visible||document.hidden||!document.hasFocus()||element.closest('[inert]')||pending||saved)return;
   pending=true;
   try{
    const attention=window.lakeWindowAttention?await window.lakeWindowAttention.isReading():true;
    if(!attention||disposed||!visible||document.hidden||!document.hasFocus()||element.closest('[inert]'))return;
    if(onSeen){
     if(!reportIsExposed(element))return;
     await onSeen(cursor);saved=true;observer.disconnect();window.clearInterval(retry);
    }else{
     await api.readConversation(session,cursor);saved=true;if(!disposed)window.dispatchEvent(new Event('lake:conversation-read'));
    }
   }
   catch{/* Retain the unread dot; retry while this content remains visible. */}
   finally{pending=false;}
  };
  const observer=new IntersectionObserver(entries=>{
   visible=entries.at(-1)?.isIntersecting===true;
   // A jump to an earlier report can briefly expose other messages.
   if(onSeen){
    window.clearTimeout(timer);
    if(visible)timer=window.setTimeout(acknowledge,300);
   }else void acknowledge();
  },{root:element.closest('.conversation'),threshold:surface||onSeen?0:1});
  observer.observe(element);
  document.addEventListener('visibilitychange',acknowledge);
  window.addEventListener('focus',acknowledge);
  const retry=window.setInterval(()=>void acknowledge(),2500);
  return()=>{disposed=true;observer.disconnect();document.removeEventListener('visibilitychange',acknowledge);window.removeEventListener('focus',acknowledge);window.clearInterval(retry);window.clearTimeout(timer);};
 },[session,state?.cursor,state?.seenCursor,enabled,surface,onSeen]);
 if(surface&&onSeen)return null;
 return <span ref={marker} className="conversation-read-marker" aria-hidden="true" style={{display:'block',height:1,width:1}}/>;
}

export const hasUnreadMessages=(state:ConversationReadState|undefined)=>!!state?.cursor&&state.cursor>state.seenCursor;

/** Explicit acknowledgement is independent of scrolling. A delayed response can
 * only acknowledge the exact cursor clicked, never newer content or a sibling. */
export function ConversationReadButton({session,state,disabled=false}:{session:string;state?:ConversationReadState;disabled?:boolean}){
 const [saved,setSaved]=useState<{session:string;cursor:string}>(),[pending,setPending]=useState(false),[error,setError]=useState('');
 const current=useRef(session);current.current=session;
 const seen=saved?.session===session&&saved.cursor>(state?.seenCursor??'')?saved.cursor:state?.seenCursor??'';
 useEffect(()=>{setError('');},[session,state?.cursor]);
 if(!state?.cursor||state.cursor<=seen)return null;
 const acknowledge=async()=>{
  if(pending||disabled)return;
  const target=session,cursor=state.cursor;setPending(true);setError('');
  try{
   await api.readConversation(target,cursor);
   setSaved(previous=>previous?.session===target&&previous.cursor>cursor?previous:{session:target,cursor});
   window.dispatchEvent(new Event('lake:conversation-read'));
  }catch(cause){if(current.current===target)setError(readableError(cause));}
  finally{setPending(false);}
 };
 return <div className="conversation-read-action"><button type="button" className="button secondary" disabled={disabled||pending} onClick={()=>void acknowledge()} title="将这位专员当前的消息标记为已读"><Glyph name={pending?'loader':'check'} size={14}/>{pending?'标记中…':'标记已读'}</button>{error&&<span role="alert">{error}</span>}</div>;
}
