import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {TabSelectionIndicator} from "./TabSelectionIndicator";
import {useMenuMotion} from "./useMenuMotion";
import {Glyph} from './Icons';
import type {Message} from '../../shared/contracts';
import {PilotTaskDirectory,type PilotTaskDirectoryData} from './PilotTaskDirectory';

export type ConversationDirectoryItem = {id:string;number:number;label:string;summary?:string};
export function conversationDirectoryItems(messages:Message[],visibleIds:Set<string>,summaries:ReadonlyMap<string,string>=new Map()):ConversationDirectoryItem[] {
 return messages.filter(message=>message.role==='user').map((message,index)=>({
  id:message.id,number:index+1,label:message.text.replace(/\s+/g,' ').trim()||'图片或附件',
  ...(summaries.get(message.id)?{summary:summaries.get(message.id)}:{}),
 })).filter(item=>visibleIds.has(item.id));
}
export function conversationTurnId(sessionId:string,entryId:string) {
 return `conversation-turn-${encodeURIComponent(sessionId)}-${encodeURIComponent(entryId)}`;
}
export function activeDirectoryItem(positions:{id:string;top:number}[],viewportTop:number) {
 return positions.filter(item=>item.top<=viewportTop+32).at(-1)?.id??positions[0]?.id??null;
}

export function directoryPopoverPosition(anchor:Pick<DOMRectReadOnly,'left'|'bottom'>,headerBottom:number,viewport:{width:number;height:number}) {
 const inset=12;
 const width=Math.max(0,Math.min(360,viewport.width-2*inset));
 const top=Math.max(anchor.bottom,headerBottom)+12;
 const left=Math.max(inset,Math.min(anchor.left,viewport.width-width-inset));
 const maxHeight=Math.max(0,Math.min(520,viewport.height-top-inset));
 return {left,top,width,maxHeight};
}

function directoryItemAtScrollPosition(container: HTMLElement, items: ConversationDirectoryItem[], sessionId: string) {
 const positions = items.flatMap(({id}) => {
  const turn = document.getElementById(conversationTurnId(sessionId, id));
  return turn ? [{id, top: turn.getBoundingClientRect().top}] : [];
 });
 const padding = Number.parseFloat(getComputedStyle(container).scrollPaddingTop) || 0;
 return activeDirectoryItem(positions, container.getBoundingClientRect().top + padding);
}

export function ConversationDirectory({sessionId,items,onJump,onLatest,onLoadOlder,loading=false,taskDirectory,runningNow}:{
 sessionId:string;items:ConversationDirectoryItem[];onJump:(id:string)=>void;onLatest:()=>void;
 onLoadOlder?:()=>void;loading?:boolean;taskDirectory?:PilotTaskDirectoryData;
 runningNow?:ReactNode|((openTasks:()=>void)=>ReactNode);
}) {
 const [open,setOpen]=useState(false),[selected,setSelected]=useState<string|null>(items[0]?.id??null);
 const [view,setView]=useState<'tasks'|'messages'>('tasks');
 const showTasks=!!taskDirectory&&view==='tasks';
 const [position,setPosition]=useState<ReturnType<typeof directoryPopoverPosition>&{origin:string}|null>(null);
 const trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLElement>(null),list=useRef<HTMLElement>(null);
 const root=useRef<HTMLDivElement>(null);
 const headerBottom=useRef(0),lastRootWidth=useRef(0),expandedRootWidth=useRef(0);
 const rows=useRef(new Map<string,HTMLButtonElement>()),id=useId();
 const itemIds=JSON.stringify(items.map(item=>item.id));
 function openTasks(){
  if(!taskDirectory)return;
  setView('tasks');
  setOpen(true);
 }
 const runningNowNode=typeof runningNow==='function'?runningNow(openTasks):runningNow;
 const visible=Boolean(taskDirectory||runningNowNode||items.length>=2||onLoadOlder);
 function close(restoreFocus=false){setOpen(false);if(restoreFocus)trigger.current?.focus({preventScroll:true});}
 function toggle() {
  if (open) { close(); return; }
  setView(taskDirectory?'tasks':'messages');
  const container = document.querySelector<HTMLElement>('.conversation');
  if (container&&!taskDirectory) setSelected(directoryItemAtScrollPosition(container, items, sessionId));
  setOpen(true);
 }
 useLayoutEffect(()=>{
  const container=document.querySelector<HTMLElement>('.conversation');if(!container)return;
  let frame=0,header:HTMLElement|null=null;
  function update(){
   // The scroll view temporarily extends behind the window clip during drag.
   // The directory stays at the window edge until the new width settles.
   if(container!.closest('[data-sidebar-resize-layer]'))return;
   const nextHeader=header?.isConnected?header:document.querySelector<HTMLElement>('.island-conversation, .workspace > .workspace-header');
   if(nextHeader!==header){
    if(header)observer.unobserve(header);
    headerObserver.disconnect();header=nextHeader;
    if(header&&header.dataset.islandInteractive!=='true'){
     observer.observe(header);
     headerObserver.observe(header,{attributes:true,attributeFilter:['class','style','data-ready','data-present']});
    }
   }
   const bounds=container!.getBoundingClientRect();
   const pinned=header?.dataset.islandInteractive==='true';
   const heading=pinned?undefined:header?.getBoundingClientRect();
   let rowBottom=heading?.bottom??0;
   let left=Math.max(bounds.left+4,bounds.right-76),top=Math.max(bounds.top+12,(heading?.top??bounds.top)+9);
   if(pinned||heading&&container!.closest('.has-docked-conversation')){
    const style=getComputedStyle(container!);
    const actionsOffset=parseFloat(style.getPropertyValue('--conversation-header-actions-offset'))||76;
    // Read the island's layout top and the compact row's fixed height. The
    // painted header inside the island shrinks as the details slide in.
    const rowTop=heading?.top??((header!.offsetParent?.getBoundingClientRect().top??0)+header!.offsetTop);
    const rowHeight=heading?Math.min(heading.height,46):46;
    rowBottom=rowTop+rowHeight;
    const rootWidth=root.current?.offsetWidth??0;
    const wasCompact=root.current?.hasAttribute('data-compact')??false;
    if(rootWidth>0&&!wasCompact)expandedRootWidth.current=rootWidth;
    const measureWidth=wasCompact&&expandedRootWidth.current>rootWidth?expandedRootWidth.current:rootWidth;
    const widthOffset=Math.max(actionsOffset,measureWidth+12);
    left=Math.max(bounds.left+4,bounds.right-widthOffset);
    top=rowTop+Math.max(0,(rowHeight-(trigger.current?.offsetHeight??28))/2);
   }
   const compact=!!heading&&left<heading.right+8&&left+64>heading.left;
   if(compact){left=bounds.left+2;top=Math.max(bounds.top+12,heading!.bottom+10);}
   if(open&&!showTasks)setSelected(directoryItemAtScrollPosition(container!,items,sessionId));
   if(root.current){
    const rootWidth=root.current.offsetWidth;
    const nextLeft=`${left}px`,nextTop=`${top}px`;
    const moved=root.current.style.left!==nextLeft||root.current.style.top!==nextTop||headerBottom.current!==rowBottom||lastRootWidth.current!==rootWidth;
    headerBottom.current=rowBottom;
    lastRootWidth.current=rootWidth;
    root.current.style.left=nextLeft;root.current.style.top=nextTop;root.current.toggleAttribute('data-compact',compact);
    if(moved)window.dispatchEvent(new Event('lake-chrome-resize'));
   }
  }
  function schedule(){cancelAnimationFrame(frame);frame=requestAnimationFrame(update);}
  const observer=new ResizeObserver(schedule),headerObserver=new MutationObserver(schedule);
  observer.observe(container);if(root.current)observer.observe(root.current);update();
  const content=open&&!showTasks&&container.querySelector('.timeline-list');if(content)observer.observe(content);
  if(open&&!showTasks)container.addEventListener('scroll',schedule,{passive:true});
  window.addEventListener('resize',schedule);
  window.addEventListener('lake-workbench-layout',schedule);
  return()=>{cancelAnimationFrame(frame);observer.disconnect();headerObserver.disconnect();container.removeEventListener('scroll',schedule);window.removeEventListener('resize',schedule);window.removeEventListener('lake-workbench-layout',schedule);};
 },[sessionId,itemIds,open,showTasks,visible]);
 useLayoutEffect(()=>{
  if(!open)return;
  function measure(){
   const anchor=trigger.current?.getBoundingClientRect();if(!anchor)return;
   const next=directoryPopoverPosition(anchor,headerBottom.current,{width:window.innerWidth,height:window.innerHeight});
   const origin=next.left+next.width/2<anchor.left+anchor.width/2?'right top':'left top';
   setPosition(previous=>previous&&previous.left===next.left&&previous.top===next.top&&previous.width===next.width&&previous.maxHeight===next.maxHeight&&previous.origin===origin?previous:{...next,origin});
  }
  measure();
  window.addEventListener('resize',measure);window.addEventListener('lake-chrome-resize',measure);document.addEventListener('scroll',measure,true);
  return()=>{window.removeEventListener('resize',measure);window.removeEventListener('lake-chrome-resize',measure);document.removeEventListener('scroll',measure,true);};
 },[open]);
 const positioned=Boolean(position);
 const retainPanel=useMenuMotion(panel,open&&positioned,true);
 useLayoutEffect(()=>{
  if(!open||!positioned)return;
  if(taskDirectory)panel.current?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus({preventScroll:true});
  if(showTasks)return;
  const row=rows.current.get(selected??'')??rows.current.get(items[0]?.id??'');
  if(!taskDirectory)row?.focus({preventScroll:true});
  if(row&&list.current)list.current.scrollTop=row.offsetTop-list.current.clientHeight/2;
 },[open,positioned,showTasks,!!taskDirectory]);
 useEffect(()=>{
  if(!open)return;
  function outside(event:Event){const target=event.target as Node;if(!trigger.current?.contains(target)&&!panel.current?.contains(target))close();}
  function escape(event:KeyboardEvent){if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close(true);}}
  document.addEventListener('pointerdown',outside);document.addEventListener('focusin',outside);document.addEventListener('keydown',escape);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);document.removeEventListener('keydown',escape);};
 },[open]);
 if(!visible)return null;
 const tabs=taskDirectory&&<div role="tablist" aria-label="目录视图" className="conversation-directory-tabs"
  onKeyDown={event=>{
   if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
   event.preventDefault();
   const next=event.key==='Home'?'tasks':event.key==='End'?'messages':showTasks?'messages':'tasks';
   setView(next);
   document.getElementById(`${id}-${next}-tab`)?.focus({preventScroll:true});
  }}>
  <button type="button" role="tab" id={`${id}-tasks-tab`} aria-controls={`${id}-tasks`} aria-selected={showTasks} tabIndex={showTasks?0:-1} onClick={()=>setView('tasks')}>任务</button>
  <button type="button" role="tab" id={`${id}-messages-tab`} aria-controls={`${id}-messages`} aria-selected={!showTasks} tabIndex={showTasks?-1:0} onClick={()=>setView('messages')}>消息</button>
  <TabSelectionIndicator selection={showTasks}/>
 </div>;
 const content=(open||retainPanel)&&<section ref={panel} className="conversation-directory-popover" data-menu-motion="true" inert={!open} aria-hidden={!open||undefined} style={position?{left:position.left,top:position.top,width:position.width,maxHeight:position.maxHeight,transformOrigin:position.origin}:{left:12,top:80,width:360,visibility:'hidden'}} id={id} role="dialog" aria-label="会话目录">
  <header className="conversation-directory-heading">{tabs||<span>当前对话</span>}<button type="button" aria-label="关闭会话目录" onClick={()=>close(true)}><Glyph name="close" size={15}/></button></header>
  {taskDirectory&&<div id={`${id}-tasks`} role="tabpanel" aria-labelledby={`${id}-tasks-tab`} className="conversation-directory-view" hidden={!showTasks}>
   {showTasks&&<PilotTaskDirectory data={taskDirectory} visibleSources={new Set(items.map(item=>item.id))}
    onContinue={task=>{close();taskDirectory.onContinue(task);}} onLocate={source=>{onJump(source);close(true);}}/>}
  </div>}
  <div className="conversation-directory-view" id={taskDirectory?`${id}-messages`:undefined} role={taskDirectory?'tabpanel':undefined} aria-labelledby={taskDirectory?`${id}-messages-tab`:undefined} hidden={showTasks}>
  <nav className="conversation-directory-list" aria-label="会话提问" ref={list}>
   {items.map((item,index)=><button type="button" key={item.id} ref={node=>{if(node)rows.current.set(item.id,node);else rows.current.delete(item.id);}}
    className="conversation-directory-item" aria-current={selected===item.id?'location':undefined} title={item.label}
    onClick={()=>{onJump(item.id);close(true);}} onKeyDown={event=>{
     const next=event.key==='ArrowDown'?Math.min(items.length-1,index+1):event.key==='ArrowUp'?Math.max(0,index-1):event.key==='Home'?0:event.key==='End'?items.length-1:-1;
     if(next<0)return;event.preventDefault();const row=rows.current.get(items[next]!.id);row?.focus({preventScroll:true});row?.scrollIntoView({block:'nearest'});
    }}>
    <span className="conversation-directory-number" aria-hidden="true">{item.number}</span><span className="conversation-directory-label">{item.label}</span>
   </button>)}
  </nav>
  <footer className="conversation-directory-actions">
   {onLoadOlder&&<button type="button" disabled={loading} onClick={onLoadOlder}>{loading?'正在加载…':'加载更早记录'}</button>}
   <button type="button" onClick={()=>{onLatest();close(true);}}>回到最新</button>
  </footer>
  </div>
 </section>;
 const navigation=<div className={`conversation-directory${open?' is-open':''}`} ref={root}>
  {runningNowNode}
  <button ref={trigger} type="button" className="conversation-directory-trigger" aria-label="会话目录" title="会话目录" aria-haspopup="dialog" aria-expanded={open} aria-controls={open?id:undefined} onClick={toggle}><Glyph name="listTasks" size={15}/><span>目录</span></button>
  {content}
 </div>;
 return typeof document==='undefined'?navigation:createPortal(navigation,document.body);
}
