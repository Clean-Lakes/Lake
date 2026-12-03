import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import type {BrowserGroupChat,BrowserGroupReply,BrowserGroupTurn,WorkSession} from '../../shared/contracts';
import type {AgentBackendRef} from '../../shared/external-agents';
import {initializeAppearance} from './appearance';
import {initializeFocusModality} from './focusModality';
import {initializeScrollbarVisibility} from './scrollbarVisibility';
import {ComposerSurface} from './ComposerSurface';
import {ComposerTextInput,type ComposerInputHandle} from './ComposerTextInput';
import {CompositionGuard,isSendKey} from './composerKeyboard';
import type {ComposerReference} from './composerMentionState';
import {Glyph} from './Icons';
import {AssistantMarkdown} from './AssistantMarkdown';
import {ConversationDirectory,conversationTurnId} from './ConversationDirectory';
import {ConversationLatest} from './ConversationLatest';
import {ExternalMessageBadge} from './ExternalMessageBadge';
import {HeaderSweep} from './HeaderSweep';
import {LakeIslandCompactLive,LakeIslandDrawer} from './LakeIslandDrawer';
import {PilotActiveSpecialists} from './PilotActiveSpecialists';
import {PilotHeaderState} from './PilotHeaderState';
import {ReplyFooter} from './ReplyFooter';
import {ReplyIdentity} from './ReplyIdentity';
import {specialistElapsed} from './replyDurationState';
import {SessionStateBadge} from './SessionPresentation';
import {sessionBadgeState} from './sessionBadgeState';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import {UserMessageCopy} from './UserMessageCopy';
import {WorkbenchIsland} from './WorkbenchIsland';
import './sreCollaboration.css';
import './styles.css';
import './conversationBubbles.css';
import './floatingHeader.css';
import './sessionEntrance.css';
import './sessionInspector.css';
import './sessionPresentation.css';
import './conversationDirectory.css';
import './pilotWorkspace.css';
import './pilotIsland.css';
import './specialistAvatars.css';
import './assistantProse.css';
import './composerCompletion.css';
import './chatAttachments.css';
import './providerIcon.css';
import './browserGroupChat.css';

const emptyReferences:ComposerReference[]=[];
const invalidLink='邀请链接无效或访问已关闭。';
const guestOrigin={kind:'web'} as const;

class ChatError extends Error {
  constructor(message:string,readonly status:number){super(message);}
}

async function request<T>(token:string,path:string,init:RequestInit={}):Promise<T>{
  const response=await fetch(path,{
    ...init,cache:'no-store',credentials:'omit',
    headers:{Authorization:`Bearer ${token}`,...(init.body&&{'Content-Type':'application/json'})},
  });
  if(!response.ok){
    const {error}=await response.json().catch(()=>({error:undefined}));
    throw new ChatError(error??'暂时无法连接群聊。',response.status);
  }
  return response.json();
}

const accessLost=(error:unknown)=>error instanceof ChatError&&[401,403,404].includes(error.status);

function BrowserGroupReplyRow({reply,roleBreak}:{reply:BrowserGroupReply;roleBreak:boolean}){
  const {specialist}=reply;
  const pilot=!specialist&&reply.author==='Pilot';
  const agent=specialist?.agent;
  const execution:AgentBackendRef|undefined=agent==='native'?{kind:'native'}:agent?{kind:'acp',agent}:undefined;
  const duration=reply.durationMs!==undefined&&reply.durationMs>=1000?specialistElapsed(reply.durationMs):undefined;
  return <div className={`ai-chat-message ai-role-assistant${roleBreak?' is-role-break':''}`}>
    <ReplyIdentity identity={{name:pilot?'Lake':reply.author,pilot,roleId:specialist?.roleId,avatarId:specialist?.avatarId,execution}}
      showAvatar staticBadge={!pilot} showBackendName={!!execution}/>
    <AssistantMarkdown allowImages={false} allowLinks={false}>{reply.text}</AssistantMarkdown>
    <ReplyFooter duration={duration}/>
  </div>;
}

function GuestChat({token}:{token:string}) {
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
  const timeline=useRef<HTMLDivElement>(null);
  const nearBottom=useRef(true);
  const earlierHeight=useRef<number|undefined>(undefined);
  const historyLoaded=useRef(false);
  const unavailable=useRef(false);
  const lifetime=useRef<AbortController>(null);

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
    async function poll(){
      try{
        const next=await request<BrowserGroupChat>(token,'/api/chat',{signal:controller.signal});
        if(controller.signal.aborted||unavailable.current)return;
        setChat(next);
        setConnection('ready');
        setTurns(old=>{
          const ids=new Set(next.turns.map(turn=>turn.id));
          return [...next.turns,...old.filter(turn=>!ids.has(turn.id))];
        });
        if(!historyLoaded.current)setHasOlder(!!next.nextCursor);
      }catch(reason){
        if(controller.signal.aborted||unavailable.current)return;
        if(accessLost(reason)){closeAccess();return;}
        setConnection('retrying');
      }
      timer=setTimeout(()=>void poll(),2000);
    }
    void poll();
    return()=>{clearTimeout(timer);controller.abort();};
  },[token]);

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
    if(!cursor||loadingOlder)return;
    setLoadingOlder(true);
    setError('');
    try{
      const next=await request<BrowserGroupChat>(token,`/api/chat?cursor=${encodeURIComponent(cursor)}`,{signal:lifetime.current?.signal});
      if(unavailable.current)return;
      earlierHeight.current=timeline.current?.scrollHeight;
      historyLoaded.current=true;
      setHasOlder(!!next.nextCursor);
      setTurns(old=>{
        const ids=new Set(old.map(turn=>turn.id));
        return [...old,...next.turns.filter(turn=>!ids.has(turn.id))];
      });
    }catch(reason){
      if(accessLost(reason))closeAccess();
      else if(!lifetime.current?.signal.aborted)setError('暂时无法载入更早的消息。');
    }finally{setLoadingOlder(false);}
  }

  async function send(){
    const text=draft.trim();
    if(!text||sending||connection!=='ready')return;
    if(new TextEncoder().encode(text).length>16384){setError('单条消息最多 16 KB。');return;}
    if(operation.current?.text!==text){
      const requestId=Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
      operation.current={text,requestId};
    }
    setSending(true);
    setError('');
    try{
      await request(token,'/api/chat',{method:'POST',body:JSON.stringify(operation.current),signal:lifetime.current?.signal});
      operation.current=undefined;
      setDraft(current=>current.trim()===text?'':current);
      nearBottom.current=true;
      composer.current?.focus({preventScroll:true});
    }catch(reason){
      if(accessLost(reason))closeAccess();
      else if(!lifetime.current?.signal.aborted)setError(reason instanceof ChatError?reason.message:'发送暂未确认，请重试。');
    }finally{setSending(false);}
  }

  const chronological=[...turns].reverse();
  const latest=turns[0];
  const running=connection==='ready'&&turns.some(turn=>turn.state==='pending');
  const status:WorkSession['status']=running?'investigating':connection!=='ready'||!latest?'idle':latest.state==='failed'?'failed':'completed';
  const statusLabel={idle:'待命',investigating:'正在回复',waiting_approval:'待确认',completed:'回复结束',failed:'需要关注'}[status];
  const tone=sessionBadgeState(status).tone;
  const title=chat?.title??'Lake 群聊';
  const roster=chat?.roster??chat?.members.map((roleName,index)=>({roleId:`guest-member-${index}`,roleName,avatarId:undefined}))??[];
  const members=roster.map(member=>({
    key:member.roleId,roleId:member.roleId,name:member.roleName,avatarId:member.avatarId,detail:'',moving:false,
  }));
  const directoryItems=chronological.map((turn,index)=>({id:turn.id,number:index+1,label:turn.text.replace(/\s+/g,' ').trim()}));
  function jumpToLatest(){
    const container=timeline.current;
    if(container)container.scrollTop=container.scrollHeight;
  }

  return <div className="app-shell browser-group has-workbench-conversation has-docked-conversation">
    <WorkbenchIsland
      sessionKey={sessionKey} activity={<HeaderSweep active={running}/>} terminal={null} terminalOpen={false} pilotTone={tone}
      conversation={controls=><header className="workspace-header" data-pilot-island-tone={tone} inert={controls.expanded}>
        <div className={`breadcrumbs${members.length?' has-pilot-participants':''}`}>
          <strong><SuperRoleAvatar pilot size={20} motion={running?'working':'idle'}/><span className="crumb-title" title={title}>{title}</span></strong>
          <PilotActiveSpecialists participants={members} fixedRoster popover={controls.specialists}/>
        </div>
        <PilotHeaderState model={null} status={status} normal={running
          ?<LakeIslandCompactLive active resetKey={sessionKey} label={statusLabel}/>
          :<SessionStateBadge session={{status}} iconOnly/>}/>
      </header>}
      expandedPanel={chat?({close})=><LakeIslandDrawer title={title} sessionKey={sessionKey} statusLabel={statusLabel}
        tone={tone} pilot running={running} participants={members} guest onClose={close}/>:undefined}
    />
    <main className="workspace has-floating-header">
      <div className="session-layout"><div className="session-view">
        <span className="conversation-header-backdrop" aria-hidden="true"/>
        <div className="conversation-stage">
          <section id="session-view-panel" ref={timeline} tabIndex={-1} className="conversation" aria-label="会话记录"
            onScroll={event=>{
              const node=event.currentTarget;
              nearBottom.current=node.scrollHeight-node.clientHeight-node.scrollTop<64;
            }}>
            {chat ? <div className="timeline-list">
              <div className="ai-transcript" data-transcript-mode="conversation" role="log" aria-live="polite">
                <ConversationDirectory sessionId={sessionKey} items={directoryItems} onLatest={jumpToLatest}
                  onJump={id=>document.getElementById(conversationTurnId(sessionKey,id))?.scrollIntoView({block:'start'})}
                  onLoadOlder={hasOlder?()=>void loadEarlier():undefined} loading={loadingOlder}/>
                {chronological.map(turn=><article className="ai-turn" id={conversationTurnId(sessionKey,turn.id)} key={turn.id}>
                  <div className="ai-chat-message ai-role-user">
                    <ExternalMessageBadge origin={guestOrigin}/>
                    <div className="user-message-text">{turn.text}</div>
                    <UserMessageCopy text={turn.text}/>
                  </div>
                  {turn.replies.map((reply,index)=><BrowserGroupReplyRow key={index} reply={reply}
                    roleBreak={index>0&&turn.replies[index-1]?.author!==reply.author}/>)}
                  {turn.state==='pending'&&<ReplyFooter liveStatus="正在等待回复…"/>}
                  {turn.state==='failed'&&<ReplyFooter status={turn.replies.length?'部分回复未完成':'本轮未收到回复'}/>}
                </article>)}
              </div>
            </div> : <div className="timeline-list"><div className="timeline-empty" role="status">
              <Glyph name={connection==='closed'?'link':'chat'} size={22}/>
              <p>{connection==='closed'?(token?invalidLink:'请使用 Lake 发出的群聊邀请链接。'):
                connection==='retrying'?'暂时无法连接群聊，正在重连…':'正在连接群聊…'}</p>
            </div></div>}
          </section>
        </div>
        {chat&&<div className="composer-dock">
          <ConversationLatest container={timeline} onJump={jumpToLatest}/>
          {connection==='retrying'&&<p className="browser-group-feedback" role="status">连接暂时中断，正在重连…</p>}
          {error&&<p className="browser-group-feedback form-error" role="alert">{error}</p>}
          <form className="composer" onSubmit={event=>{event.preventDefault();void send();}}>
            <ComposerSurface sessionId={sessionKey} dragging={false} pinnedOpen={!!draft||sending}>
              <div className="composer-body">
                <ComposerTextInput ref={composer} value={draft} references={emptyReferences} renderReference={()=>null}
                  aria-label="群聊消息输入框" placeholder="想让 Lake 帮你做什么？" onChange={setDraft}
                  onCompositionStart={()=>composition.current.start()} onCompositionEnd={()=>composition.current.end()}
                  onBlur={()=>{composition.current=new CompositionGuard();}}
                  onKeyDown={event=>{
                    if(!composition.current.ignores(event.nativeEvent)&&isSendKey(event.nativeEvent,'enter')){
                      event.preventDefault();
                      event.currentTarget.closest('form')?.requestSubmit();
                    }
                  }}/>
              </div>
              <div className="composer-foot"><div className="composer-foot-actions"><div className="composer-send-actions">
                {sending&&<span className="composer-send-feedback" role="status">正在发送…</span>}
                <button type="submit" className="send-button" data-send-ready={!!draft.trim()||undefined} data-sending={sending||undefined}
                  aria-label="发送消息" title="发送消息" disabled={!draft.trim()||sending||connection!=='ready'}>
                  <Glyph name={sending?'loader':'up'} size={16}/>
                </button>
              </div></div></div>
            </ComposerSurface>
          </form>
        </div>}
      </div></div>
    </main>
  </div>;
}

function BrowserGroupPage(){
  const [token,setToken]=useState(()=>window.location.hash.slice(1));
  useEffect(()=>{
    const changed=()=>setToken(window.location.hash.slice(1));
    window.addEventListener('hashchange',changed);
    return()=>window.removeEventListener('hashchange',changed);
  },[]);
  return <GuestChat key={token} token={token}/>;
}

window.lakeAppearance='system';
initializeAppearance();
initializeFocusModality();
initializeScrollbarVisibility();
createRoot(document.getElementById('root')!).render(<BrowserGroupPage/>);
