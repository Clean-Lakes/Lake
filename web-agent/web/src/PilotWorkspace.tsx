import {hasUnreadMessages} from './ConversationReadMarker';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent,type RefObject} from 'react';
import type {ChatGroup,SessionEvent,SuperWorkspace,SuperWorker,SpecialistChannelInfo} from '../../shared/contracts';
import {api,readableError} from './api';
import {greetRoleAvatar,SuperRoleAvatar} from './SuperRoleAvatar';
import {conversationAvatarMotion,superAvatarMotion,channelTaskPresentation,specialistTaskActivity,type ConversationActivity,type ConversationAvatarActivity} from './superAgentPresentation';
import {ActivityDots} from './ActivityIndicator';
import {DutyRailMark,DutyRailPreview,dutyRailSummary} from './DutyRail';
import type {DutyRailEntry} from './dutyRailModel';
import {Glyph} from './Icons';
import {NavigationMenu} from './NavigationDelete';
import {SpecialistCreate, SpecialistEdit} from './SpecialistCreate';
import {SpecialistDelete} from './SpecialistDelete';
import {TabSelectionIndicator} from './TabSelectionIndicator';
import {SidebarPilotEntry} from './SidebarPilotEntry';
import {AgentBackendLogo,agentTypeName} from './AgentBackendLogo';
import {reuseUnchanged} from './snapshotUpdates';
import {applyWorkerEventToWorkspace} from './pilotWorkspaceSync';
import {usePageVisible} from './usePageVisible';

function withSeenCursor(channel:SpecialistChannelInfo,cursor:string):SpecialistChannelInfo {
 const state=channel.messageRead;
 if(!state||cursor<=state.seenCursor)return channel;
 return {...channel,messageRead:{...state,seenCursor:cursor}};
}

type WorkerEventListener={receive:(event:SessionEvent)=>void;connection:(open:boolean)=>void};
export type SubscribePilotWorkerEvents=(sessionId:string,listener:WorkerEventListener)=>()=>void;

export function pilotConversationView(workspace:SuperWorkspace|null,sessionId?:string):SuperWorkspace|null {
 if(!workspace?.active||!sessionId)return null;
 const group=workspace.chatGroups?.find(row=>row.sessionId===sessionId&&row.projectId===workspace.project.projectId);
 if(!group&&workspace.project.routerSessionId!==sessionId)return null;
 return {...workspace,
  project:group?{...workspace.project,routerSessionId:sessionId}:workspace.project,
  workers:workspace.workers.filter(worker=>worker.pilotSessionId===group?.sessionId),
  questions:workspace.questions?.filter(question=>question.pilotSessionId===group?.sessionId),
  channels:group?workspace.channels?.filter(channel=>group.members.some(member=>member.roleId===channel.roleId)):workspace.channels,
  conversations:workspace.conversations?.filter(round=>round.sessionId===sessionId),
  ...(group&&{cursor:group.cursor,pilotMessageRead:undefined}),
 };
}

export function usePilotWorkspace(projectId:string|undefined,connected:boolean,visiblePilotSessionId?:string){
 const visible=usePageVisible();
 const [loadedWorkspace,setWorkspace]=useState<SuperWorkspace|null>(null),[error,setError]=useState('');
 const workspace=loadedWorkspace?.project.projectId===projectId?loadedWorkspace:null;
 const generation=useRef(0),rosterRevision=useRef(0),refreshRef=useRef<()=>Promise<void>>(async()=>{});
 const deletedRoles=useRef(new Set<string>());
 const listeners=useRef(new Map<string,Set<WorkerEventListener>>());
 const streamingWorkers=useRef<ReadonlySet<string>|null>(null);
 const subscribeWorkerEvents=useCallback<SubscribePilotWorkerEvents>((sessionId,listener)=>{
  let set=listeners.current.get(sessionId);
  if(!set)listeners.current.set(sessionId,set=new Set());
  set.add(listener);
  if(streamingWorkers.current?.has(sessionId))listener.connection(true);
  return()=>{set.delete(listener);if(!set.size)listeners.current.delete(sessionId);};
 },[]);
 useEffect(()=>{deletedRoles.current.clear();},[projectId]);
 useEffect(()=>{
  const current=++generation.current;
  setWorkspace(previous=>previous?.project.projectId===projectId?previous:null);
  if(!visible)return;
  setError('');
  if(!projectId||!connected)return;
  const controller=new AbortController();let busy=false,queued=false,nextActivation=0;
  const refresh=async()=>{
   if(busy){queued=true;return;}busy=true;
   const roster=rosterRevision.current;
   try{
    let next=await api.superWorkspace(projectId,controller.signal);
    if(!next.active&&Date.now()>=nextActivation){nextActivation=Date.now()+15000;await api.ensureSuperWorkspace(projectId,controller.signal);next=await api.superWorkspace(projectId,controller.signal);}
    if(!controller.signal.aborted&&generation.current===current&&roster===rosterRevision.current){
     setWorkspace(previous=>{
      // A workspace poll started before an acknowledgement can arrive after it.
      const seen=new Map(previous?.project.projectId===next.project.projectId
       ? previous.channels?.map(channel=>[channel.sessionId,channel.messageRead?.seenCursor??''])
       : undefined);
      return reuseUnchanged(previous,{...next,
       questions:next.questions?.filter(question=>!deletedRoles.current.has(question.author.roleId??'')),
       channels:next.channels?.filter(channel=>!deletedRoles.current.has(channel.roleId))
        .map(channel=>withSeenCursor(channel,seen.get(channel.sessionId)??'')),
       workers:next.workers.filter(worker=>!deletedRoles.current.has(worker.roleId)),
      });
     });
     if(next.active)setError('');
    }
   }catch(reason){if(!controller.signal.aborted&&generation.current===current&&roster===rosterRevision.current)setError(readableError(reason));}
   finally{busy=false;if(queued&&!controller.signal.aborted){queued=false;void refresh();}}
  };
  refreshRef.current=refresh;
  void refresh();const timer=window.setInterval(()=>void refresh(),2500);
  return()=>{controller.abort();refreshRef.current=async()=>{};window.clearInterval(timer);};
 },[projectId,connected,visible]);
 const conversation=useMemo(()=>pilotConversationView(workspace,visiblePilotSessionId),[workspace,visiblePilotSessionId]);
 const routerId=conversation?.project.routerSessionId??(workspace?.active?workspace.project.routerSessionId:undefined);
 const workerScope=JSON.stringify(conversation?conversation.workers.filter(worker=>!worker.parentWorkerId&&
  (['active','queued'].includes(worker.assignmentState)||worker.pilotReport?.executionSettled===false)).map(worker=>worker.sessionId).sort():[]);
 const cursor=useRef(0);cursor.current=(conversation??workspace)?.cursor??0;
 useEffect(()=>{
  if(!visible||!routerId||!connected||typeof EventSource==='undefined')return;
  const workers=new Set<string>(JSON.parse(workerScope));
  const stream=new EventSource(api.eventsUrl(routerId,cursor.current,[...workers]),{withCredentials:true});
  let cooldown:number|undefined;
  let pendingRefresh=false;
  let reconnecting=false;
  const refresh=()=>{
   if(cooldown===undefined){
    void refreshRef.current();
    cooldown=window.setTimeout(()=>{
     cooldown=undefined;
     if(pendingRefresh){pendingRefresh=false;refresh();}
    },50);
    return;
   }
   pendingRefresh=true;
  };
  const ready=(open:boolean)=>{
   streamingWorkers.current=open?workers:null;
   for(const id of workers)for(const listener of listeners.current.get(id)??[])listener.connection(open);
  };
  const receive=(incoming:MessageEvent<string>)=>{
   let event:SessionEvent;
   try{event=JSON.parse(incoming.data);}catch{if(incoming.type!=='session')refresh();return;}
   if(!event)return;
   if(event.sessionId===routerId){
    if(event.pilotSummaryText){
     for(const listener of listeners.current.get(event.pilotSummaryText.roundId)??[])listener.receive(event);
     return;
    }
    if(incoming.type!=='session')refresh();
   }
   else if(workers.has(event.sessionId)){
    setWorkspace(current=>applyWorkerEventToWorkspace(current,event));
    for(const listener of listeners.current.get(event.sessionId)??[])listener.receive(event);
   }
  };
  for(const type of ['specialist','message','session'])stream.addEventListener(type,receive as EventListener);
  // The current workspace cursor already covers the first connection.
  stream.addEventListener('open',()=>{
   if(!reconnecting)return;
   reconnecting=false;
   refresh();
  });
  stream.addEventListener('worker-subscriptions',()=>ready(true));
  stream.onerror=()=>{reconnecting=true;ready(false);};
  return()=>{stream.close();ready(false);window.clearTimeout(cooldown);};
 },[routerId,connected,workerScope,visible]);
 useEffect(()=>{const refresh=()=>refreshRef.current();window.addEventListener('lake:conversation-read',refresh);return()=>window.removeEventListener('lake:conversation-read',refresh);},[]);
 const saveRole=(channel:SpecialistChannelInfo)=>{
  if(channel.projectId!==projectId||deletedRoles.current.has(channel.roleId))return;
  // A poll that started before the save must not restore the previous profile.
  rosterRevision.current++;
  setWorkspace(current=>{
   if(current?.project.projectId!==channel.projectId)return current;
   const channels=current.channels??[];
   const previous=channels.find(row=>row.roleId===channel.roleId);
   if((previous?.roleRevision??0)>(channel.roleRevision??0))return current;
   const next=withSeenCursor(channel,previous?.messageRead?.seenCursor??'');
   return {...current,
    channels:previous?channels.map(row=>row===previous?next:row):[...channels,next],
    chatGroups:current.chatGroups?.map(group=>group.members.some(member=>member.roleId===channel.roleId)
     ? {...group,members:group.members.map(member=>member.roleId===channel.roleId
      ? {...member,roleName:channel.roleName,duties:channel.duties}:member)} : group),
   };
  });
  void refreshRef.current();
 };
 const removeRole=(roleId:string)=>{deletedRoles.current.add(roleId);setWorkspace(current=>current?{...current,questions:current.questions?.filter(question=>question.author.roleId!==roleId),channels:current.channels?.filter(channel=>channel.roleId!==roleId),workers:current.workers.filter(worker=>worker.roleId!==roleId)}:current);void refreshRef.current();};
 const updateGroup=(group:ChatGroup)=>{
  rosterRevision.current++;
  setWorkspace(current=>current?.project.projectId===group.projectId?{
   ...current,
   chatGroups:current.chatGroups?.map(row=>row.sessionId===group.sessionId&&(row.revision??1)<=(group.revision??1)
    ? {...row,title:group.title,description:group.description,members:group.members,revision:group.revision}:row),
  }:current);
  void refreshRef.current();
 };
 const readChannel=async(channel:SpecialistChannelInfo)=>{
  const state=channel.messageRead;
  if(!state||!hasUnreadMessages(state))return;
  try {
   const {cursor}=await api.readConversation(channel.sessionId,state.cursor);
   setWorkspace(current=>current?.project.projectId===channel.projectId?{
    ...current,
    channels:current.channels?.map(row=>row.sessionId===channel.sessionId?withSeenCursor(row,cursor):row),
   }:current);
  } catch {
   // The visible overview can retry if the receipt could not be saved.
  }
 };
 return {workspace,conversation,error,saveRole,removeRole,updateGroup,readChannel,refresh:()=>refreshRef.current(),subscribeWorkerEvents:conversation?subscribeWorkerEvents:undefined};
}

type ReadMark = {requested: string; acknowledged: string; pending: boolean};

function readKey(channel: SpecialistChannelInfo) {
 return JSON.stringify([channel.projectId, channel.roleId]);
}

// Keep a viewed completion read while its request and the next poll cross.
// The host's monotonic cursor is the durable source across ports and windows.
function useCompletionReads(workspace: SuperWorkspace | null, viewedRole: string | undefined) {
 const marks = useRef(new Map<string, ReadMark>());
 useEffect(() => {
  if (!workspace?.active || !workspace.channels) return;
  const channels = workspace.channels;
  const sync = () => {
   for (const channel of channels) {
    const key = readKey(channel);
    if(channel.messageRead)continue;
    const cursor = channel.completionCursor ?? '';
    let mark = marks.current.get(key);
    if (!document.hidden && channel.roleId === viewedRole && cursor > (channel.seenCompletionCursor ?? '')) {
     if (!mark) {
      mark = {requested: cursor, acknowledged: '', pending: false};
      marks.current.set(key, mark);
     } else if (cursor > mark.requested) mark.requested = cursor;
    }
    if (!mark || mark.pending || mark.requested <= (channel.seenCompletionCursor ?? '') || mark.requested <= mark.acknowledged) continue;
    const saving = mark;
    saving.pending = true;
    api.readSpecialistCompletion(channel.sessionId, saving.requested).then(result => {
     if (result.cursor > saving.acknowledged) saving.acknowledged = result.cursor;
    }).catch(() => { /* Retry the viewed cursor on the next workspace snapshot. */ })
      .finally(() => {saving.pending = false;});
   }
  };
  sync();
  document.addEventListener('visibilitychange', sync);
  return () => document.removeEventListener('visibilitychange', sync);
 }, [workspace, viewedRole]);
 return marks.current;
}

type PilotWorkspaceProps = {
 dutyEntries?:ReadonlyMap<string,DutyRailEntry[]>;
 onDutyEntry?:(entry:DutyRailEntry)=>void;
 showHeading?:boolean;
 presentation?:'list'|'entry'|'rail';
 workspace: SuperWorkspace | null; error: string; selectedId: string | null; selectedRoleId?: string;
 activity?:ConversationAvatarActivity; pilotButton?:RefObject<HTMLButtonElement|null>;
 pilotActivity?:ConversationActivity;pilotDisabled?:boolean;
 onPilot: () => void; onWorker: (worker: SuperWorker) => void; onChannel?: (channel: SpecialistChannelInfo) => void;
 disabled?:boolean; onDeleted?:(channel:SpecialistChannelInfo)=>void;
 onCodexSettings?:(projectId:string,anchor:HTMLButtonElement|null,channel:SpecialistChannelInfo)=>void;
 onSpecialistSaved?:(channel:SpecialistChannelInfo)=>void;
 createSpecialist?:{projectId:string;onCreated:(channel:SpecialistChannelInfo)=>void};
};
function showClippedText(event: ReactPointerEvent<HTMLElement>) {
 const text = event.currentTarget;
 if (text.scrollWidth > text.clientWidth) text.title = text.textContent ?? '';
 else text.removeAttribute('title');
}

type SpecialistNameHint={id:string;target:HTMLButtonElement;source:'pointer'|'keyboard'|'open'};

function SpecialistNameBubble({name,target,onClose}:{name:string;target?:HTMLButtonElement;onClose:()=>void}) {
 const bubble=useRef<HTMLSpanElement>(null);
 useLayoutEffect(()=>{
  const node=bubble.current;
  if(!node||!target)return;
  const roster=target.closest('.sidebar-specialist-roster');
  const place=()=>{
   const bounds=target.getBoundingClientRect(),visible=roster?.getBoundingClientRect();
   if(!target.isConnected||target.closest('[inert]')||bounds.right<=0||!visible||bounds.bottom<=visible.top||bounds.top>=visible.bottom){
    onClose();
    return;
   }
   const center=bounds.top+bounds.height/2,height=node.offsetHeight;
   const top=Math.max(8,Math.min(center-height/2,window.innerHeight-height-8));
   const parent=node.offsetParent?.getBoundingClientRect();
   node.style.left=`${bounds.right+12-(parent?.left??0)}px`;
   node.style.top=`${top-(parent?.top??0)}px`;
   node.style.setProperty('--specialist-bubble-tail',`${Math.min(height-8,Math.max(8,center-top))}px`);
  };
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')onClose();};
  const leftDocument=(event:PointerEvent)=>{if(!event.relatedTarget)onClose();};
  const listeners=new AbortController();
  const {signal}=listeners;
  place();
  window.addEventListener('resize',place,{signal});
  window.addEventListener('scroll',onClose,{signal,capture:true,passive:true});
  window.addEventListener('blur',onClose,{signal});
  window.addEventListener('keydown',escape,{signal});
  document.addEventListener('visibilitychange',onClose,{signal});
  document.addEventListener('pointerdown',onClose,{signal,capture:true});
  document.addEventListener('pointerout',leftDocument,{signal,capture:true,passive:true});
  return()=>listeners.abort();
 },[target,name,onClose]);
 // Hide the same rail element in place so switching roles cannot leave a painted portal behind.
 return <span ref={bubble} className="specialist-name-bubble" aria-hidden="true" hidden={!target}>{name}</span>;
}

export function PilotWorkspace({workspace,error,selectedId,selectedRoleId,activity,pilotButton,pilotActivity='idle',pilotDisabled=false,onPilot,onWorker,onChannel,disabled=false,onDeleted,onCodexSettings,onSpecialistSaved,createSpecialist,showHeading=true,presentation='list',dutyEntries,onDutyEntry}: PilotWorkspaceProps) {
 const [menu,setMenu]=useState<SpecialistChannelInfo|null>(null),[deleting,setDeleting]=useState<SpecialistChannelInfo|null>(null),[creating,setCreating]=useState(false);
 const [editing,setEditing]=useState<SpecialistChannelInfo|null>(null);
 const lastMenu=useRef<SpecialistChannelInfo|null>(null);
 if(menu)lastMenu.current=menu;
 const renderedMenu=menu??lastMenu.current;
 const [nameHint,setNameHint]=useState<SpecialistNameHint|null>(null);
 const anchor=useRef<HTMLButtonElement|null>(null),createButton=useRef<HTMLButtonElement|null>(null);
 const closeNameHint=useCallback(()=>setNameHint(null),[]);
 useEffect(()=>{lastMenu.current=null;setMenu(null);setDeleting(null);setEditing(null);setCreating(false);closeNameHint();},[workspace?.project.projectId,closeNameHint]);
 const roots = workspace?.active?workspace.workers.filter(worker => !worker.parentWorkerId):[];
 const channels = workspace?.active?workspace.channels:undefined;
 const viewedRole = selectedId ? selectedRoleId ?? channels?.find(channel => channel.sessionId === selectedId)?.roleId ??
  roots.find(worker => worker.sessionId === selectedId)?.roleId : undefined;
 useLayoutEffect(closeNameHint,[closeNameHint,selectedId,viewedRole,presentation]);
 const readMarks = useCompletionReads(presentation==='entry'?null:workspace, viewedRole);
 const rail=presentation==='rail';
 const canShowNameHint=rail&&!menu&&!deleting&&!editing&&!creating;
 const visibleHint=canShowNameHint?nameHint:null;
 const routerId=workspace?.active?workspace.project.routerSessionId:undefined;
 const entries = channels ? channels.map(channel => ({channel, workers: roots.filter(worker => worker.roleId === channel.roleId)})) :
  roots.map(worker => ({channel: undefined, workers: [worker]}));
 const hintedEntry=visibleHint&&entries.find(({channel,workers})=>(channel?.id??workers[0].id)===visibleHint.id);
 const hintedName=hintedEntry&&(hintedEntry.channel?.roleName??hintedEntry.workers[0].roleName);
 const preview=hintedEntry?.channel&&onDutyEntry?dutyEntries?.get(hintedEntry.channel.roleId):undefined;
 if(rail&&!entries.length&&!createSpecialist)return null;
 return <><section className={rail?'sidebar-specialist-roster':'pilot-workspace'} aria-label={rail||showHeading?'专员':undefined}>
  {!rail&&<>
   {showHeading&&<div className="nav-heading"><span>专员</span><small>{entries.length+1}</small></div>}
   <SidebarPilotEntry buttonRef={pilotButton} selected={!!routerId&&selectedId===routerId}
    activity={routerId&&activity?.sessionId===routerId?activity.state:pilotActivity} messageRead={workspace?.active?workspace.pilotMessageRead:undefined}
    disabled={pilotDisabled} onPilot={onPilot}/>
   {error&&<p className="pilot-workspace-error" role="status">{error}</p>}
  </>}
  {presentation!=='entry'&&entries.map(({channel, workers}) => {
   const aggregate=specialistTaskActivity(workers),worker = aggregate.worker, task = worker?.task;
   const name = channel?.roleName ?? worker!.roleName;
   const backend = channel ? channel.execution : worker?.execution?.backend;
   const selected = channel ? channel.roleId === viewedRole : worker?.sessionId === selectedId;
   // Only the host can attest that a live, source-bound interaction exists.
   // A task's waiting state (including older protocol snapshots) is not one.
   const needsConfirmation = channel?.needsConfirmation === true;
   const running = channel ? channel.running === true : task?.state === 'running';
   const replyActivity=activity&&(activity.sessionId===channel?.sessionId||workers.some(row=>row.sessionId===activity.sessionId))?activity.state:undefined;
   const preparing = channel?.preparing === true;
   const busy = running || preparing;
   const activityLabel = running ? '执行中' : undefined;
   const cursor = channel?.completionCursor ?? '';
   const read = channel ? readMarks.get(readKey(channel)) : undefined;
   const unread = channel?.messageRead ? hasUnreadMessages(channel.messageRead) : !!channel && !selected && cursor > (channel.seenCompletionCursor ?? '') &&
    cursor > (read?.requested ?? '') && cursor > (read?.acknowledged ?? '');
   const duties=rail&&onDutyEntry&&channel?dutyEntries?.get(channel.roleId):undefined;
   const showUnread = unread && (!busy || !!duties?.length);
   const status = [needsConfirmation && '需确认', activityLabel, showUnread && '有新消息未读'].filter(Boolean).join(' · ') ||
    (preparing ? '' : task && task.state !== 'running' ? channelTaskPresentation(task).label : task ? '暂无正在执行的任务' : '暂无任务');
   const detail=aggregate.detail??(channel?.duties||'持续沟通');
   const detailStatus = detail.endsWith(status) ? undefined : status;
   const label = `${name}${backend?` · Agent 类型：${agentTypeName(backend)}`:''} · ${detail}${detailStatus?` · ${detailStatus}`:''}`;
   const id=channel?.id??worker!.id;
   const dismissRowHint=()=>setNameHint(current=>current?.id===id?null:current);
   const openManagement=(button:HTMLButtonElement)=>{
    if(!channel||disabled)return;
    closeNameHint();
    anchor.current=button;
    setMenu(channel);
   };
   const railActivity = needsConfirmation ? 'waiting' : busy && !duties?.length ? 'running' : showUnread ? 'unread' : undefined;
   const avatar=<SuperRoleAvatar name={name} roleId={channel?.roleId??worker?.roleId}
     motion={preparing?'working':replyActivity?conversationAvatarMotion(replyActivity,task?.state):superAvatarMotion(running,task?.state)}/>;
   return <button type="button" key={id} className={rail?'sidebar-rail-button sidebar-specialist-button':`nav-row pilot-worker-row${selected ? ' active' : ''}`}
     aria-current={selected ? 'page' : undefined} aria-label={duties?.length?label+' · '+dutyRailSummary(duties).label:label}
     aria-haspopup={duties?.length?'dialog':undefined}
     data-activity={rail?railActivity:undefined}
     data-name-hint={visibleHint?.id===id?visibleHint.source:undefined}
     aria-keyshortcuts={channel&&!disabled?'Shift+F10':undefined}
     onPointerEnter={canShowNameHint?event=>{if(event.pointerType==='mouse'&&!event.buttons)setNameHint({id,target:event.currentTarget,source:'pointer'});}:undefined}
     onPointerLeave={rail&&!duties?.length?dismissRowHint:undefined}
     onPointerCancel={rail?dismissRowHint:undefined}
     onFocus={canShowNameHint?event=>{if(event.currentTarget.matches(':focus-visible')&&document.documentElement.dataset.inputModality!=='pointer')
      setNameHint({id,target:event.currentTarget,source:'keyboard'});}:undefined}
     onBlur={rail&&!duties?.length?dismissRowHint:undefined}
     onContextMenu={event=>{event.preventDefault();event.stopPropagation();openManagement(event.currentTarget);}}
     onKeyDown={event=>{
      if(duties?.length&&canShowNameHint&&event.key==='ArrowRight'){
       event.preventDefault();
       setNameHint({id,target:event.currentTarget,source:'open'});
      }
      if(channel&&!disabled&&(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10')){
       event.preventDefault();
       openManagement(event.currentTarget);
      }
     }}
     onClick={event=>{
      closeNameHint();
      if(duties?.length&&canShowNameHint&&event.target instanceof Element&&event.target.closest('.duty-rail-mark')){
       setNameHint({id,target:event.currentTarget,source:'open'});
       return;
      }
      greetRoleAvatar(event.currentTarget);
      if(channel&&onChannel)onChannel(channel);else if(worker)onWorker(worker);
     }}>
    {avatar}
    {!!duties?.length&&<DutyRailMark entries={duties}/>}
    {rail?<span className="sidebar-specialist-status" data-activity={railActivity} aria-hidden="true">
     {needsConfirmation?<span className="sidebar-specialist-attention-dot"/>:busy&&!duties?.length?<ActivityDots compact className="activity-indicator"/>:showUnread?<span className="pilot-worker-unread"/>:null}
    </span>:<span className="nav-row-text">
     <span className="pilot-worker-name">
      <strong onPointerEnter={showClippedText}>{name}</strong>
      <AgentBackendLogo backend={backend} size={12}/>
     </span>
     <span className="pilot-worker-summary" title={detailStatus}>
      <span className="pilot-worker-task" onPointerEnter={showClippedText}>{detail}</span>
      <span className="pilot-worker-status">
       {aggregate.runningCount>1&&<span className="pilot-worker-count" aria-label={`${aggregate.runningCount} 项任务执行中`}>{aggregate.runningCount}</span>}
       {needsConfirmation && <span className="pilot-worker-confirmation">需确认</span>}
       {busy ? <span className="pilot-worker-running" role="img" aria-label={activityLabel??'等待开工'}><ActivityDots className="activity-indicator"/></span> : showUnread && <span className="pilot-worker-unread" role="img" aria-label="有新消息未读"/>}
      </span>
     </span>
    </span>}
   </button>;
  })}
  {rail&&createSpecialist&&<button ref={createButton} type="button" className="sidebar-rail-button sidebar-specialist-create"
   aria-label="新建专员" title="新建专员" disabled={disabled}
   onClick={()=>{closeNameHint();setCreating(true);}}>
   <Glyph name="plus" size={18}/>
  </button>}
  {rail&&<TabSelectionIndicator className="sidebar-specialist-selection" selection={viewedRole??''} selector='.sidebar-specialist-button[aria-current="page"]'/>}
  {renderedMenu&&<NavigationMenu key={renderedMenu.id} open={Boolean(menu)} title={renderedMenu.roleName} placement="beside" anchor={anchor} className="specialist-context-menu"
   headerIcon={<SuperRoleAvatar name={renderedMenu.roleName} roleId={renderedMenu.roleId} avatarId={renderedMenu.avatarId} motion="still" size={19}/>}
   onClose={()=>setMenu(null)} actions={[
   ...(onSpecialistSaved?[{label:'编辑专员',icon:'edit' as const,disabled:disabled||renderedMenu.roleRevision===undefined,run:()=>setEditing(renderedMenu)}]:[]),
   ...(onCodexSettings?[{label:'模型配置',icon:'filter' as const,trailingIcon:'next' as const,disabled,run:()=>onCodexSettings(renderedMenu.projectId,anchor.current,renderedMenu)}]:[]),
   {label:'删除专员',icon:'trash',separatorBefore:true,danger:true,disabled:disabled||renderedMenu.roleRevision===undefined,run:()=>setDeleting(renderedMenu)},
  ]}/>}
  {deleting&&<SpecialistDelete channel={deleting} returnFocus={anchor} onClose={()=>setDeleting(null)} onDeleted={()=>{
   onDeleted?.(deleting);
   if(deleting.roleId===viewedRole){
    onPilot();
    anchor.current=pilotButton?.current??null;
    anchor.current?.scrollIntoView({block:'nearest'});
   }
  }}/>}
  {editing&&onSpecialistSaved&&<SpecialistEdit channel={editing} disabled={disabled} returnFocus={anchor}
   onSaved={onSpecialistSaved} onClose={()=>setEditing(null)}/>}
  {creating&&createSpecialist&&<SpecialistCreate projectId={createSpecialist.projectId} disabled={disabled} returnFocus={createButton}
   onCreated={createSpecialist.onCreated} onClose={()=>setCreating(false)}/>}
 </section>
 {rail&&<SpecialistNameBubble name={hintedName||''} target={hintedEntry&&!preview?.length?visibleHint?.target:undefined} onClose={closeNameHint}/>}
 {visibleHint&&hintedName&&!!preview?.length&&onDutyEntry&&<DutyRailPreview key={visibleHint.id} name={hintedName}
  entries={preview} target={visibleHint.target} focus={visibleHint.source==='open'} onClose={closeNameHint} onOpen={onDutyEntry}/>}
 </>;
}
