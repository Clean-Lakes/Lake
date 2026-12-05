import {useEffect,useId,useRef,useState} from 'react';
import {copyChatText} from './copyChatText';
import {Glyph} from './Icons';
import {NavigationMenu} from './NavigationDelete';
import {prepareReplySpeech,readReplyAloud} from './replySpeech';

type Rating='helpful'|'unhelpful';
const weekday=new Intl.DateTimeFormat('zh-CN',{weekday:'long'});
const clock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const fullTime=new Intl.DateTimeFormat('zh-CN',{dateStyle:'full',timeStyle:'short'});
const ratings=[
 {value:'helpful',label:'有帮助',icon:'thumbUp'},
 {value:'unhelpful',label:'需要改进',icon:'thumbDown'},
] as const;

function readRating(key:string):Rating|undefined{
 try{
  const value=window.localStorage.getItem(key);
  return value==='helpful'||value==='unhelpful'?value:undefined;
 }catch{return;}
}

export function ReplyActions({sessionId,id,text,createdAt}:{sessionId:string;id:string;text:string;createdAt:string}){
 const key=`lake.reply-rating:${JSON.stringify([sessionId,id])}`;
 const [saved,setSaved]=useState(()=>({key,value:readRating(key)}));
 const rating=saved.key===key?saved.value:readRating(key);
 const [notice,setNotice]=useState<'copied'|'copy-failed'|'speech-unavailable'|'speech-failed'>();
 const [speaking,setSpeaking]=useState(false);
 const [menu,setMenu]=useState<'rating'|'more'>();
 const root=useRef<HTMLDivElement>(null);
 const ratingButton=useRef<HTMLButtonElement>(null),moreButton=useRef<HTMLButtonElement>(null);
 const stopSpeech=useRef<()=>void>(undefined);
 const menuId=useId();
 useEffect(prepareReplySpeech,[]);
 useEffect(()=>()=>stopSpeech.current?.(),[key]);
 useEffect(()=>{
  if(!notice)return;
  const timer=setTimeout(()=>setNotice(undefined),2200);
  return ()=>clearTimeout(timer);
 },[notice]);

 if(!text.trim())return null;
 const date=new Date(createdAt),dated=Number.isFinite(date.getTime());
 const exactTime=dated?fullTime.format(date):'';
 function plainText(){
  const bodies=root.current?.parentElement?.querySelectorAll<HTMLElement>('.assistant-prose');
  return bodies?.[bodies.length-1]?.innerText?.trim()||text;
 }
 async function copy(value:string){
  try{await copyChatText(value);setNotice('copied');}
  catch{setNotice('copy-failed');}
 }
 function rate(value:Rating){
  const next=rating===value?undefined:value;
  setSaved({key,value:next});
  try{
   if(next)window.localStorage.setItem(key,next);
   else window.localStorage.removeItem(key);
  }catch{/* The current reply still reflects the selection when storage is unavailable. */}
 }
 function toggleSpeech(){
  if(speaking){stopSpeech.current?.();return;}
  setNotice(undefined);
  setSpeaking(true);
  try{
   stopSpeech.current=readReplyAloud(plainText(),()=>setSpeaking(false),()=>setNotice('speech-failed'));
  }catch{setSpeaking(false);setNotice('speech-unavailable');}
 }
 const message=notice==='copied'?'已复制':notice==='copy-failed'?'复制失败':notice==='speech-unavailable'?'没有可用的本地朗读语音':notice==='speech-failed'?'朗读中断':undefined;
 return <div ref={root} className="reply-actions" role="group" aria-label="回复操作" data-active={menu||speaking||notice?'true':undefined}>
  <button type="button" className="reply-action" aria-label="复制回复" title={notice==='copied'?'已复制':'复制回复'} onClick={()=>void copy(plainText())}>
   <Glyph name={notice==='copied'?'check':'copy'} size={14}/>
  </button>
  <button ref={ratingButton} type="button" className="reply-action" data-rated={rating||undefined}
   aria-label={rating==='helpful'?'反馈 · 有帮助':rating==='unhelpful'?'反馈 · 需要改进':'反馈'} title="反馈"
   aria-haspopup="menu" aria-expanded={menu==='rating'} aria-controls={menu==='rating'?menuId:undefined}
   onClick={()=>setMenu(menu==='rating'?undefined:'rating')}>
   {rating?<Glyph name={rating==='helpful'?'thumbUp':'thumbDown'} size={14}/>:<span className="reply-rating-mark" aria-hidden="true">
    <Glyph name="thumbUp" size={10}/><Glyph name="thumbDown" size={10}/>
   </span>}
  </button>
  <button type="button" className="reply-action" aria-label={speaking?'停止朗读':'朗读回复'} title={speaking?'停止朗读':'朗读回复'}
   aria-pressed={speaking} onClick={toggleSpeech}><Glyph name={speaking?'stop':'volume'} size={14}/></button>
  <button ref={moreButton} type="button" className="reply-action" aria-label="更多回复操作" title="更多"
   aria-haspopup="menu" aria-expanded={menu==='more'} aria-controls={menu==='more'?menuId:undefined}
   onClick={()=>setMenu(menu==='more'?undefined:'more')}><Glyph name="more" size={14}/></button>
  {dated&&<time className="reply-action-time" dateTime={date.toISOString()} title={exactTime}>{weekday.format(date)}{clock.format(date)}</time>}
  {message&&<span className={notice==='copied'?'visually-hidden':'reply-action-note'} role={notice==='copied'?'status':'alert'}>{message}</span>}
  {menu==='rating'&&<NavigationMenu id={menuId} title="反馈" anchor={ratingButton} placement="above" width={156}
   onClose={()=>setMenu(undefined)} actions={ratings.map(({value,label,icon})=>({label,icon,checked:value===rating,run:()=>rate(value)}))}/>}
  {menu==='more'&&<NavigationMenu id={menuId} title="回复操作" anchor={moreButton} placement="above" width={174}
   onClose={()=>setMenu(undefined)} actions={[
    {label:'复制 Markdown',icon:'copy',run:()=>void copy(text)},
    ...(dated?[{label:'复制回复时间',icon:'clock' as const,run:()=>void copy(exactTime)}]:[]),
   ]}/>}
 </div>;
}
