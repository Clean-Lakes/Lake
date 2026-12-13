import {useRef, useState} from 'react';
import type {SpecialistChannelInfo, SuperWorker} from '../../shared/contracts';
import type {LocalDuty, LocalDutyCase} from '../../shared/local-duty';
import type {DutyWorkspace} from './useLocalDuties';
import type {ComposerDraft} from './sessionComposerDrafts';
import {api, readableError} from './api';
import {Glyph, ResourceIcon} from './Icons';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import {DutyEditor} from './DutyEditor';
import {DutyRecap, type CaseAction} from './DutyRecap';
import {boundDutyGroup, dutyPending, dutyScopeName, dutyStatus, dutySuggestion, sshSampleText, supportsDuty} from './localDutyModel';

function timestamp(value?:string) {
  if (!value || !Number.isFinite(Date.parse(value))) return '暂无';
  return new Date(value).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
}

function DutyHealth({duty,connected}:{duty:LocalDuty;connected:boolean}) {
  const status=connected?dutyStatus(duty):'连接中断';
  const tone=status==='值守中'||status==='巡检中'?'success':
    status==='已暂停'||status==='等待首次投递'||status==='等待首次巡检'?'':'warning';
  return <span className="duty-inline duty-health" data-tone={tone}><span aria-hidden="true"/>{status}</span>;
}

export function SpecialistDuty({workspace,channel,workers,onTask}:{
  workspace:DutyWorkspace;channel:SpecialistChannelInfo;workers:SuperWorker[];onTask:(worker:SuperWorker)=>void;
}) {
  const {resources,connected,duties,loading,refresh,error}=workspace;
  const own=duties.filter(d=>d.roleId===channel.roleId);
  const [selected,setSelected]=useState('');
  const [editor,setEditor]=useState<LocalDuty|'new'>();
  const [pending,setPending]=useState(false);
  const [failure,setFailure]=useState('');
  const trigger=useRef<HTMLButtonElement>(null);
  const current=own.find(d=>d.id===selected)??own.find(d=>d.enabled&&d.cases.some(dutyPending))??own[0];
  const openEditor=(button:HTMLButtonElement,existing?:LocalDuty)=>{
    trigger.current=button;setFailure('');setEditor(existing??'new');
  };
  const name=(d:LocalDuty)=>resources.find(r=>r.id===d.resourceId)?.name??'资源不可用';
  const group=current&&boundDutyGroup(workspace.groups,channel.roleId,current);
  const ssh=current?.scope.kind==='ssh';
  const busy=pending||!connected;
  const update=async(action:'pause'|CaseAction,item?:LocalDutyCase)=>{
    if(!current||busy)return;
    setPending(true);setFailure('');
    try {
      const base={id:current.id,expectedRevision:current.revision};
      if(action==='pause')await api.changeDuty(workspace.projectId,{...base,action});
      else if(item)await api.changeDuty(workspace.projectId,{...base,caseId:item.id,action});
    }catch(reason){setFailure(readableError(reason));}
    finally{setPending(false);refresh();}
  };
  return <section className="local-duty duty-stack" aria-label="本机值守">
    <div className="duty-line">
      <h2>本机值守</h2>
      <div className="duty-inline">
        <button type="button" className="icon-button" aria-label="刷新值守状态" onClick={refresh} disabled={busy}><Glyph name="refresh" size={15}/></button>
        {current&&<button className="button secondary" type="button" onClick={e=>openEditor(e.currentTarget)} disabled={busy||!!error}><Glyph name="plus" size={14}/>添加值守</button>}
      </div>
    </div>
    {(!connected||error||failure)&&<p className="form-error" role="alert">{!connected?'连接中断，当前状态待核对。':failure||error}</p>}
    {!current&&!error&&connected&&(loading?<p role="status">正在读取值守职责…</p>:
      <div className="duty-empty">
        <Glyph name="shield" size={27}/>
        <h3>让这位专员帮你值守</h3>
        <p>选择 Grafana 告警或 SSH 服务器，用一句话交代排查要求。</p>
        <button className="button primary" type="button" onClick={e=>openEditor(e.currentTarget)}><Glyph name="plus" size={14}/>委托值守</button>
      </div>)}
    {own.length>1&&<div className="duty-inline" role="group" aria-label="查看值守资源">
      {own.map(d=><button key={d.id} className="duty-resource-tab" type="button" aria-pressed={current?.id===d.id}
        onClick={()=>{setSelected(d.id);setFailure('');}} disabled={pending}>
        <ResourceIcon kind={d.scope.kind==='ssh'?'ssh':'grafana'} size={14}/>{name(d)}{d.enabled&&d.cases.some(dutyPending)&&' · 待确认'}
      </button>)}
    </div>}
    {current&&<>
      <div className="duty-brief duty-stack">
        <div className="duty-line">
          <div className="duty-inline"><ResourceIcon kind={ssh?'ssh':'grafana'} size={18}/><strong>{name(current)}</strong><DutyHealth duty={current} connected={connected&&!error}/></div>
          <div className="duty-inline">
            <button type="button" className="duty-link" disabled={busy||!!error} onClick={e=>openEditor(e.currentTarget,current)}>
              <Glyph name="edit" size={14}/>{current.enabled?'调整职责':'核对并恢复'}
            </button>
            {current.enabled&&<button className="duty-link" type="button" disabled={busy} onClick={()=>void update('pause')}><Glyph name="pause" size={13}/>暂停值守</button>}
          </div>
        </div>
        <p className="duty-instruction">{current.instruction}</p>
        <div className="duty-inline duty-meta">
          <span className="duty-inline"><Glyph name="shield" size={13}/>只读排查</span>
          {current.groupSessionId&&(group?
            <button type="button" className="duty-link" disabled={busy} onClick={()=>workspace.openGroup(group.sessionId)}>
              <Glyph name="chat" size={13}/>打开群聊 · {group.title}<Glyph name="outbound" size={12}/>
            </button>:<span data-tone="warning">通知群聊已变更，请重新核对</span>)}
          <span>{dutyScopeName(current.scope)}</span>
          {ssh?<span>每分钟巡检，{current.minutes ? '持续满足条件 '+current.minutes+' 分钟后' : '首次满足条件即'}提醒并排查</span>
            :<span>普通告警持续 {current.minutes} 分钟提醒，严重立即提醒</span>}
        </div>
        <div className="duty-line duty-meta">
          {ssh?<span>{current.sshSample?'上次采样 '+timestamp(current.sshSample.observedAt)+'　'+sshSampleText(current.sshSample):'暂无采样'}</span>
            :<span>最近收件 {timestamp(current.lastReceivedAt)}　最近核对 {timestamp(current.lastCheckedAt)}</span>}
          {resources.some(r=>r.id===current.resourceId)&&<button className="duty-link" type="button" onClick={()=>workspace.openResource(current.resourceId)}>{ssh?'查看服务器':'查看接入配置'}<Glyph name="outbound" size={12}/></button>}
        </div>
        {!ssh&&current.enabled&&current.receiverReady===false&&<p data-tone="warning">接收端口未就绪，无法实时接收告警。请核对 VPN 和接入配置。</p>}
        {current.enabled&&current.blocker&&<p role="alert" data-tone="warning">{current.blocker}</p>}
        {current.enabled&&current.checkError&&<p role="alert" data-tone="warning">{current.checkError}</p>}
      </div>
      <DutyRecap key={current.id+':'+current.revision} duty={current} workspace={workspace} workers={workers} roleName={channel.roleName}
        onTask={onTask} busy={busy||!!error} onAction={(action,item)=>void update(action,item)}/>
    </>}
    {editor&&<DutyEditor workspace={workspace} owner={channel.roleId} existing={editor==='new'?undefined:editor}
      returnFocus={trigger} onClose={()=>setEditor(undefined)} onSaved={saved=>setSelected(saved.id)}/>}
  </section>;
}

export function ResourceDuties({workspace,resourceId,onChannel}:{
  workspace:DutyWorkspace;resourceId:string;onChannel:(channel:SpecialistChannelInfo)=>void;
}){
  const duties=workspace.duties.filter(d=>d.resourceId===resourceId);
  return <section className="resource-duties" aria-label="值守专员">
    <h2>值守专员</h2>
    {workspace.error?<p role="alert">{workspace.error}</p>:!duties.length?<p className="duty-meta">{workspace.loading?'正在读取…':'暂无值守。打开专员的「值守」页，可委托自动排查。'}</p>:
      duties.map(d=>{
        const channel=workspace.channels.find(c=>c.roleId===d.roleId);
        return <div className="duty-line" key={d.id}>
          <button className="duty-link" type="button" disabled={!channel} onClick={()=>channel&&onChannel(channel)}>
            {channel&&<SuperRoleAvatar name={channel.roleName} roleId={channel.roleId} avatarId={channel.avatarId} size={18} motion="still"/>}
            {channel?.roleName??'专员不可用'}<Glyph name="next" size={13}/>
          </button>
          <span className="duty-meta">{dutyScopeName(d.scope)}</span>
          <DutyHealth duty={d} connected={workspace.connected}/>
        </div>;
      })}
  </section>;
}

export function DutyDraftAction({workspace,draft,onSaved}:{workspace:DutyWorkspace;draft:ComposerDraft;onSaved:()=>void}){
  const trigger=useRef<HTMLButtonElement>(null);
  const [open,setOpen]=useState(false);
  if(!dutySuggestion(draft.message)||draft.files.length||draft.images.length)return null;
  const roleIds=new Set(draft.references.filter(ref=>ref.kind==='role').map(ref=>ref.resourceId));
  const resourceIds=new Set(draft.references.filter(ref=>ref.kind==='resource').map(ref=>ref.resourceId));
  const role=roleIds.size===1?workspace.channels.find(c=>roleIds.has(c.roleId)):undefined;
  const selected=resourceIds.size===1?workspace.resources.find(r=>resourceIds.has(r.id)&&supportsDuty(r)):undefined;
  return <div className="duty-draft">
    <button type="button" className="duty-link" ref={trigger} onClick={()=>setOpen(true)} disabled={!workspace.connected}>
      <Glyph name="shield" size={15}/>把这段话交给专员值守<Glyph name="next" size={13}/>
    </button>
    {open&&<DutyEditor workspace={workspace} initialInstruction={draft.message.trim()} initialResource={selected?.id} owner={role?.roleId}
      returnFocus={trigger} onClose={()=>setOpen(false)} onSaved={onSaved}/>}
  </div>;
}
