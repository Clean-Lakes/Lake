import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import type {BrowserGroupChat,BrowserGroupTurn} from '../../shared/contracts';
import {initializeAppearance} from './appearance';
import {ComposerTextInput,type ComposerInputHandle} from './ComposerTextInput';
import {CompositionGuard,isSendKey} from './composerKeyboard';
import type {ComposerReference} from './composerMentionState';
import {Glyph} from './Icons';
import './theme.css';
import './browserGroupChat.css';

const emptyReferences:ComposerReference[]=[];
const invalidLink='邀请链接无效或访问已关闭。';
const time=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit'});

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

function GuestChat({token}:{token:string}) {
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

  return <main className="browser-group">
    <header className="browser-group-header">
      <div className="browser-group-icon"><Glyph name="users" size={20}/></div>
      <div><h1>{chat?.title??'Lake 群聊'}</h1>{chat?.members.length ? <p>{chat.members.join(' · ')}</p> : null}</div>
    </header>
    {chat ? <>
      <div ref={timeline} onScroll={event=>{
        const node=event.currentTarget;
        nearBottom.current=node.scrollHeight-node.clientHeight-node.scrollTop<64;
      }} className="browser-group-timeline" aria-label="群聊消息" tabIndex={0}>
        <div className="browser-group-feed" role="log" aria-live="polite">
          {hasOlder&&<button type="button" className="browser-group-earlier" onClick={()=>void loadEarlier()} disabled={loadingOlder}>
            {loadingOlder?'正在载入…':'载入更早的消息'}
          </button>}
          {!turns.length&&<div className="browser-group-empty"><Glyph name="chat" size={28}/><p>向群组发送第一条消息</p></div>}
          {[...turns].reverse().map(turn=><article className="browser-group-turn" key={turn.id}>
            <time dateTime={turn.createdAt}>{time.format(new Date(turn.createdAt))}</time>
            <p className="browser-group-user">{turn.text}</p>
            {turn.replies.map((reply,index)=><div className="browser-group-reply" key={index}>
              <strong>{reply.author}</strong><p>{reply.text}</p>
            </div>)}
            {turn.state==='pending'&&<span className="browser-group-status"><Glyph name="clock" size={14}/>正在等待回复…</span>}
            {turn.state==='failed'&&<span className="browser-group-status"><Glyph name="circleAlert" size={14}/>{turn.replies.length?'部分回复未完成':'本轮未收到回复'}</span>}
          </article>)}
        </div>
      </div>
      <div className="browser-group-dock">
        {connection==='retrying'&&<p className="browser-group-status" role="status">连接暂时中断，正在重连…</p>}
        {error&&<p className="browser-group-error" role="alert">{error}</p>}
        <form className="browser-group-composer" onSubmit={event=>{event.preventDefault();void send();}}>
          <ComposerTextInput ref={composer} value={draft} references={emptyReferences} renderReference={()=>null}
            aria-label="群聊消息输入框" placeholder="发消息给群组" onChange={setDraft}
            onCompositionStart={()=>composition.current.start()} onCompositionEnd={()=>composition.current.end()}
            onBlur={()=>{composition.current=new CompositionGuard();}}
            onKeyDown={event=>{
              if(!composition.current.ignores(event.nativeEvent)&&isSendKey(event.nativeEvent,'enter')){
                event.preventDefault();
                event.currentTarget.closest('form')?.requestSubmit();
              }
            }}/>
          <button type="submit" className="browser-group-send" aria-label="发送消息" title="发送消息"
            disabled={!draft.trim()||sending||connection!=='ready'}><Glyph name="send" size={17}/></button>
        </form>
      </div>
    </> : <div className="browser-group-empty" role="status">
      <Glyph name={connection==='closed'?'link':'chat'} size={28}/>
      <p>{connection==='closed'?(token?invalidLink:'请使用 Lake 发出的群聊邀请链接。'):
        connection==='retrying'?'暂时无法连接群聊，正在重连…':'正在连接群聊…'}</p>
    </div>}
  </main>;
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
createRoot(document.getElementById('root')!).render(<BrowserGroupPage/>);
