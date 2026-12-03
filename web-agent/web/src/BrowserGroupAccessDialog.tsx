import {useEffect,useId,useRef,useState,type RefObject} from 'react';
import type {BrowserGroupAccessState,ChatGroup} from '../../shared/contracts';
import {api,readableError} from './api';
import {Glyph} from './Icons';
import {WorkbenchModalDialog} from './WorkbenchModalDialog';

export function BrowserGroupAccessDialog({group,disabled,returnFocus,onClose}:{
  group:ChatGroup;
  disabled:boolean;
  returnFocus:RefObject<HTMLElement|null>;
  onClose:()=>void;
}) {
  const heading=useId();
  const closeButton=useRef<HTMLButtonElement>(null);
  const linkInput=useRef<HTMLInputElement>(null);
  const [access,setAccess]=useState<BrowserGroupAccessState>();
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [copied,setCopied]=useState(false);
  const {projectId,sessionId}=group;

  useEffect(()=>{
    const controller=new AbortController();
    void api.browserGroupAccess(projectId,sessionId,controller.signal).then(state=>{
      if(!controller.signal.aborted)setAccess(state);
    }).catch(reason=>{
      if(!controller.signal.aborted)setError(readableError(reason));
    }).finally(()=>{
      if(!controller.signal.aborted)setLoading(false);
    });
    return()=>controller.abort();
  },[projectId,sessionId]);

  async function update(method:'POST'|'DELETE'){
    setBusy(true);
    setError('');
    setCopied(false);
    try{
      setAccess(await (method==='POST'?api.createBrowserGroupInvite:api.revokeBrowserGroupInvite)(projectId,sessionId));
    }catch(reason){
      setError(readableError(reason));
    }finally{
      setBusy(false);
    }
  }

  async function copy(){
    if(!access?.inviteUrl)return;
    try{
      await navigator.clipboard.writeText(access.inviteUrl);
      setCopied(true);
    }catch{
      linkInput.current?.focus();
      linkInput.current?.select();
    }
  }

  return <WorkbenchModalDialog className="chat-group-edit-dialog" labelledBy={heading} busy={busy}
    returnFocus={returnFocus} initialFocus={closeButton} onClose={onClose}>
    {requestClose=><>
      <header className="workbench-dialog-header">
        <div><h2 id={heading}>浏览器访问</h2><p>{group.title}</p></div>
        <button ref={closeButton} type="button" className="icon-button" aria-label="关闭" disabled={busy} onClick={()=>requestClose()}><Glyph name="close" size={16}/></button>
      </header>
      <div className="workbench-dialog-body chat-group-share-body">
        <p>内网访客可凭链接与此群组对话，并通过专员使用项目已开放的 MCP 和服务器资源。需要审批的操作在 Lake 客户端确认。</p>
        {loading&&<p role="status">正在读取访问状态…</p>}
        {access?.inviteUrl&&<label className="field-label">邀请链接
          <span className="chat-group-share-link">
            <input ref={linkInput} value={access.inviteUrl} readOnly onFocus={event=>event.target.select()}/>
            <button type="button" className="button secondary" onClick={()=>void copy()}><Glyph name={copied?'check':'copy'} size={14}/>{copied?'已复制':'复制'}</button>
          </span>
        </label>}
        {access?.enabled&&<p>{access.available?'换发链接会使旧链接失效。':'当前内网入口不可用。联网后可重新生成链接。'}</p>}
        {error&&<p className="form-error" role="alert">{error}</p>}
      </div>
      <footer className="workbench-dialog-footer">
        {access?.enabled&&<button type="button" className="button secondary" disabled={disabled||busy} onClick={()=>void update('DELETE')}>关闭访问</button>}
        <button type="button" className="button primary" disabled={disabled||busy||loading||!access} onClick={()=>void update('POST')}>
          {access?.enabled?'换发链接':'生成邀请链接'}
        </button>
      </footer>
    </>}
  </WorkbenchModalDialog>;
}
