import {useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import type {BrowserGroupChat,BrowserGroupTurn,WorkSession} from '../../shared/contracts';
import {initializeAppearance} from './appearance';
import {initializeFocusModality} from './focusModality';
import {initializeScrollbarVisibility} from './scrollbarVisibility';
import {ComposerTextInput,type ComposerInputHandle} from './ComposerTextInput';
import {CompositionGuard,isSendKey} from './composerKeyboard';
import type {ComposerReference} from './composerMentionState';
import {Glyph} from './Icons';
import {AITranscript} from './AIPanel';
import {TextOnlyReplies} from './AssistantMarkdown';
import {ConversationComposer,ConversationDock,ConversationHeader,ConversationPane,ConversationSendButton} from './ConversationView';
import {browserGroupSnapshot,browserGroupWorkspace} from './browserGroupSnapshot';
import {ReplyProcessSelect,SessionInspector} from './SessionInspector';
import {SessionInspectorProvider,useSessionInspector,type InspectSpecialist} from './SessionInspectorContext';
import {superPilotActivity} from './superPilotActivity';
import {HeaderSweep} from './HeaderSweep';
import {LakeIslandCompactLive,LakeIslandDrawer} from './LakeIslandDrawer';
import {SessionStateBadge} from './SessionPresentation';
import {sessionBadgeState} from './sessionBadgeState';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import {WorkbenchIsland} from './WorkbenchIsland';
import './conversationStyles';
import './browserGroupChat.css';

const emptyReferences:ComposerReference[]=[];
const invalidLink='邀请链接无效或访问已关闭。';
const lake={name:'Lake',pilot:true};

class ChatError extends Error {
  constructor(message:string,readonly status:number){super(message);}
}

async function request<T>(token:string,path:string,init:RequestInit={},threadId?:string):Promise<T>{
  const response=await fetch(path,{
    ...init,cache:'no-store',credentials:'omit',
    headers:{Authorization:`Bearer ${token}`,...(init.body&&{'Content-Type':'application/json'}),...(threadId&&{'X-Lake-Chat-Thread':threadId})},
  });
  if(!response.ok){
    const {error}=await response.json().catch(()=>({error:undefined}));
    throw new ChatError(error??'暂时无法连接群聊。',response.status);
  }
  return response.json();
}

const accessLost=(error:unknown)=>error instanceof ChatError&&[401,403,404].includes(error.status);
const conflict=(error:unknown)=>error instanceof ChatError&&error.status===409;

function GuestChat({token,onThreadChange}:{token:string;onThreadChange:()=>void}) {
  const inspector=useSessionInspector()!;
  const sessionKey=useId();
  const [chat,setChat]=useState<BrowserGroupChat>();
  const [turns,setTurns]=useState<BrowserGroupTurn[]>([]);
  const [hasOlder,setHasOlder]=useState(false);
  const [loadingOlder,setLoadingOlder]=useState(false);
  const [draft,setDraft]=useState('');
  const [connection,setConnection]=useState<'connecting'|'ready'|'retrying'|'closed'>(token?'connecting':'closed');
  const [error,setError]=useState('');
  const [sending,setSending]=useState(false);
  const operation=useRef<{text:string;requestId:string}|undefined>(undefined);
  const composer=useRef<ComposerInputHandle>(null);
  const composition=useRef(new CompositionGuard());
  const timeline=useRef<HTMLElement>(null);
  const nearBottom=useRef(true);
  const earlierHeight=useRef<number|undefined>(undefined);
  const historyLoaded=useRef(false);
  const unavailable=useRef(false);
  const lifetime=useRef<AbortController>(null);
  const refreshRecent=useRef<()=>void>(null);

  function closeAccess(){
    unavailable.current=true;
    setConnection('closed');
    setChat(undefined);
    setTurns([]);
  }

  useEffect(()=>{
    if(!token)return;
    const controller=new AbortController();
    lifetime.current=controller;
    let timer:ReturnType<typeof setTimeout>;
    let reading=false;
    let refreshQueued=false;
    let pollDelay=2000;
    let threadId:string|undefined;

    async function poll(){
      reading=true;
      try{
        const next=await request<BrowserGroupChat>(token,'/api/chat',{signal:controller.signal});
        if(controller.signal.aborted||unavailable.current)return;
        if(threadId!==undefined&&threadId!==next.threadId){
          unavailable.current=true;
          onThreadChange();
          return;
        }
        threadId=next.threadId;
        setChat(next);
        setConnection('ready');
        pollDelay=next.turns.some(turn=>turn.state==='pending')?450:2000;
        setTurns(old=>{
          const ids=new Set(next.turns.map(turn=>turn.id));
          return [...next.turns,...old.filter(turn=>!ids.has(turn.id))];
        });
        if(!historyLoaded.current)setHasOlder(!!next.nextCursor);
      }catch(reason){
        if(controller.signal.aborted||unavailable.current)return;
        if(accessLost(reason)){closeAccess();return;}
        setConnection('retrying');
      }finally{
        reading=false;
        if(!controller.signal.aborted&&!unavailable.current){
          timer=setTimeout(()=>void poll(),refreshQueued?0:pollDelay);
          refreshQueued=false;
        }
      }
    }
    refreshRecent.current=()=>{
      if(controller.signal.aborted||unavailable.current)return;
      // A read started before the send receipt may not contain the new message.
      if(reading){refreshQueued=true;return;}
      clearTimeout(timer);
      void poll();
    };
    void poll();
    return()=>{refreshRecent.current=null;clearTimeout(timer);controller.abort();};
  },[onThreadChange,token]);

  useLayoutEffect(()=>{
    const region=timeline.current;
    if(!region)return;
    if(earlierHeight.current!==undefined){
      region.scrollTop+=region.scrollHeight-earlierHeight.current;
      earlierHeight.current=undefined;
    }else if(nearBottom.current)region.scrollTop=region.scrollHeight;
  },[turns]);

  async function loadEarlier(){
    const cursor=turns.at(-1)?.id;
    if(unavailable.current||!cursor||loadingOlder)return;
    setLoadingOlder(true);
    setError('');
    try{
      const next=await request<BrowserGroupChat>(token,`/api/chat?cursor=${encodeURIComponent(cursor)}`,{signal:lifetime.current?.signal},chat?.threadId);
      if(unavailable.current||lifetime.current?.signal.aborted)return;
      earlierHeight.current=timeline.current?.scrollHeight;
      historyLoaded.current=true;
      setHasOlder(!!next.nextCursor);
      setTurns(old=>{
        const ids=new Set(old.map(turn=>turn.id));
        return [...old,...next.turns.filter(turn=>!ids.has(turn.id))];
      });
    }catch(reason){
      if(accessLost(reason))closeAccess();
      else if(conflict(reason))refreshRecent.current?.();
      else if(!lifetime.current?.signal.aborted)setError('暂时无法载入更早的消息。');
    }finally{setLoadingOlder(false);}
  }

  async function send(){
    const text=draft.trim();
    if(unavailable.current||!text||sending||connection!=='ready')return;
    if(new TextEncoder().encode(text).length>16384){setError('单条消息最多 16 KB。');return;}
    if(operation.current?.text!==text){
      const requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
      operation.current={text,requestId};
    }
    setSending(true);
    setError('');
    try{
      await request(token,'/api/chat',{method:'POST',body:JSON.stringify(operation.current),signal:lifetime.current?.signal},chat?.threadId);
      if(unavailable.current||lifetime.current?.signal.aborted)return;
      operation.current=undefined;
      setDraft(current=>current.trim()===text?'':current);
      nearBottom.current=true;
      composer.current?.focus({preventScroll:true});
      refreshRecent.current?.();
    }catch(reason){
      if(accessLost(reason))closeAccess();
      else if(!lifetime.current?.signal.aborted){
        setError(reason instanceof ChatError?reason.message:'发送暂未确认，请重试。');
        if(conflict(reason))refreshRecent.current?.();
      }
    }finally{setSending(false);}
  }

  const latest=turns[0];
  const connected=connection==='ready';
  const running=connected&&turns.some(turn=>turn.state==='pending');
  const waitingApproval=connected&&turns.some(turn=>turn.state==='waiting_approval');
  const status:WorkSession['status']=running?'investigating':waitingApproval?'waiting_approval':
    !connected||!latest?'idle':latest.state==='failed'?'failed':'completed';
  const statusLabel={idle:'待命',investigating:'正在回复',waiting_approval:'待确认',completed:'回复结束',failed:'需要关注'}[status];
  const tone=sessionBadgeState(status).tone;
  const title=chat?.title??'Lake 群聊';
  const snapshot=useMemo(()=>browserGroupSnapshot(sessionKey,title,turns,status),[sessionKey,title,turns,status]);
  const {workspace,workerSnapshots}=useMemo(()=>browserGroupWorkspace(snapshot,turns),[snapshot,turns]);
  const activity=superPilotActivity(workspace,snapshot.session,connected);
  const participants=new Map(activity?.participants.map(member=>[member.roleId,member]));
  const roster=chat?.roster??chat?.members.map((roleName,index)=>({roleId:`guest-member-${index}`,roleName,avatarId:undefined}))??[];
  const members=roster.map(member=>{
    const active=participants.get(member.roleId);
    return {key:member.roleId,roleId:member.roleId,name:member.roleName,avatarId:member.avatarId,
      detail:active?.detail??'',phase:active?.phase,moving:active?.moving??false};
  });
  const inspectSpecialist:InspectSpecialist=(author,pilot)=>{
    if(!workerSnapshots.has(author.sessionId))return;
    inspector.open({sessionId:author.sessionId,canonicalGoalId:author.taskId,tab:'execution',
      ...(pilot&&{replySources:{pilot,specialist:author}})});
  };
  const selected=inspector.selection??inspector.lastSelection;
  const inspected=selected?.sessionId===sessionKey?snapshot:selected&&workerSnapshots.get(selected.sessionId);
  const inspectorView=chat&&inspected&&<SessionInspector key={inspected.session.id} snapshot={inspected} connected={connected}
    readOnly onUpdated={()=>refreshRecent.current?.()} worker={workspace.workers.find(worker=>worker.sessionId===inspected.session.id)}
    taskNavigation={<ReplyProcessSelect sessionId={sessionKey} onSpecialist={inspectSpecialist}/>}/>;
  const readyToSend=!!draft.trim()&&connected;
  function jumpToLatest(){
    const container=timeline.current;
    if(container)container.scrollTop=container.scrollHeight;
  }

  return <div className="app-shell browser-group has-workbench-conversation has-docked-conversation">
    <WorkbenchIsland
      sessionKey={sessionKey} activity={<HeaderSweep active={running}/>} terminal={null} terminalOpen={false} pilotTone={tone}
      conversation={controls=><ConversationHeader sessionId={sessionKey} title={title} tone={tone} controls={controls}
        avatar={<SuperRoleAvatar pilot size={20} motion={running?'working':'idle'}/>}
        roster={{participants:members,fixedRoster:true}}
        state={{model:null,status,normal:running
          ?<LakeIslandCompactLive active resetKey={sessionKey} label={statusLabel}/>
          :<SessionStateBadge session={snapshot.session} iconOnly/>}}/>}
      expandedPanel={chat?({close})=><LakeIslandDrawer title={title} sessionKey={sessionKey} statusLabel={statusLabel}
        tone={tone} pilot running={running} participants={members} guest onClose={close}/>:undefined}
    />
    <main className="workspace has-floating-header">
      <ConversationPane backdrop conversationRef={timeline} inspector={inspectorView} onScroll={event=>{
        const node=event.currentTarget;
        nearBottom.current=node.scrollHeight-node.clientHeight-node.scrollTop<64;
      }} content={chat
        ?<div className="timeline-list">
          <AITranscript snapshot={snapshot} assistantIdentity={lake} connected={connected} onFollowLatest={jumpToLatest}
            pilotWorkspace={workspace} pilotConnected={connected} workerSnapshots={workerSnapshots} onInspectSpecialist={inspectSpecialist}
            history={{loadOlder:hasOlder?()=>void loadEarlier():undefined,loading:loadingOlder}}/>
        </div>
        :<div className="timeline-list"><div className="timeline-empty" role="status">
          <Glyph name={connection==='closed'?'link':'chat'} size={22}/>
          <p>{connection==='closed'?(token?invalidLink:'请使用 Lake 发出的群聊邀请链接。'):
            connection==='retrying'?'暂时无法连接群聊，正在重连…':'正在连接群聊…'}</p>
        </div></div>}
        dock={chat&&<ConversationDock conversation={timeline} onLatest={jumpToLatest}>
          {connection==='retrying'&&<p className="browser-group-feedback" role="status">连接暂时中断，正在重连…</p>}
          {waitingApproval&&<p className="browser-group-feedback" role="status">等待 Lake 客户端确认…</p>}
          {error&&<p className="browser-group-feedback form-error" role="alert">{error}</p>}
          <ConversationComposer sessionId={sessionKey} dragging={false} pinnedOpen={!!draft||sending}
            onSubmit={event=>{event.preventDefault();void send();}}
            input={<ComposerTextInput id="message-input" ref={composer} value={draft} references={emptyReferences} renderReference={()=>null}
              placeholder="想让 Lake 帮你做什么？" onChange={setDraft}
              onCompositionStart={()=>composition.current.start()} onCompositionEnd={()=>composition.current.end()}
              onBlur={()=>{composition.current=new CompositionGuard();}}
              onKeyDown={event=>{
                if(!composition.current.ignores(event.nativeEvent)&&isSendKey(event.nativeEvent,'enter')){
                  event.preventDefault();
                  event.currentTarget.closest('form')?.requestSubmit();
                }
              }}/>}
            sendActions={<>
              {sending&&<span className="composer-send-feedback" role="status">正在发送…</span>}
              <ConversationSendButton label={sending?'正在发送…':'发送消息'} glyph={sending?'loader':'up'}
                ready={readyToSend} sending={sending} disabled={!readyToSend||sending}/>
            </>}/>
        </ConversationDock>}/>
    </main>
  </div>;
}

function BrowserGroupPage(){
  const [token,setToken]=useState(()=>window.location.hash.slice(1));
  const [conversationVersion,setConversationVersion]=useState(0);
  const onThreadChange=useCallback(()=>setConversationVersion(version=>version+1),[]);
  useEffect(()=>{
    const changed=()=>setToken(window.location.hash.slice(1));
    window.addEventListener('hashchange',changed);
    return()=>window.removeEventListener('hashchange',changed);
  },[]);
  return <TextOnlyReplies.Provider value={true}>
    <SessionInspectorProvider key={`${token}:${conversationVersion}`}><GuestChat token={token} onThreadChange={onThreadChange}/></SessionInspectorProvider>
  </TextOnlyReplies.Provider>;
}

window.lakeAppearance='system';
initializeAppearance();
initializeFocusModality();
initializeScrollbarVisibility();
createRoot(document.getElementById('root')!).render(<BrowserGroupPage/>);
