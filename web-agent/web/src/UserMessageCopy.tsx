import {useEffect,useState} from 'react';
import {Glyph} from './Icons';
import {copyChatText} from './copyChatText';
import type {ReplyDurationProps} from './ReplyDuration';

export type UserMessageProcess=NonNullable<ReplyDurationProps['disclosure']>&{label:string};

export function UserMessageCopy({text,process}:{text:string;process?:UserMessageProcess}){
 const [state,setState]=useState<'idle'|'copied'|'error'>('idle');
 useEffect(()=>setState('idle'),[text]);
 useEffect(()=>{
  if(state!=='copied')return;
  const timer=setTimeout(()=>setState('idle'),2000);
  return()=>clearTimeout(timer);
 },[state]);
 async function copy(){
  try{await copyChatText(text);setState('copied');}
  catch{setState('error');}
 }
 const feedback=state==='copied'?'已复制消息':state==='error'?'复制失败，请选中文字后手动复制。':'';
 return <span className="user-message-actions" data-state={state}>
  {text&&<button type="button" className="user-message-copy" aria-label="复制消息" title={feedback||'复制消息'} onClick={()=>void copy()}><Glyph name={state==='copied'?'check':state==='error'?'alert':'copy'} size={16}/></button>}
  {process&&<button type="button" className="user-message-dispatch" aria-label={process.label} title={process.label}
   aria-controls={process.controls} aria-expanded={process.open}
   onClick={event=>{event.currentTarget.focus({preventScroll:true});process.onToggle();}}><Glyph name="listTasks" size={16}/></button>}
  <span className="visually-hidden" role={state==='error'?'alert':'status'}>{feedback}</span>
 </span>;
}
