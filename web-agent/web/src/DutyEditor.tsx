import {useEffect, useId, useState, type RefObject} from 'react';
import type {LakeEventSource} from '../../shared/contracts';
import type {DutyChange, DutyRule, DutyScope, LocalDuty} from '../../shared/local-duty';
import type {DutyWorkspace} from './useLocalDuties';
import {dutyMatches, dutyMinutes, dutyScopeName, receiverWarning} from './localDutyModel';
import {api, readableError} from './api';
import {AppSelect} from './AppSelect';
import {Glyph, ResourceIcon} from './Icons';
import {DisclosureSummary} from './DisclosureSummary';
import {WorkbenchModalDialog} from './WorkbenchModalDialog';

type Preview = {resourceId:string; revision:number; source?:LakeEventSource|null; rules?:DutyRule[]; error?:string};
type Grant = Extract<DutyChange,{action:'enable'}>;
type EditorProps = {
  workspace:DutyWorkspace; existing?:LocalDuty; owner?:string; initialResource?:string; initialInstruction?:string;
  returnFocus:RefObject<HTMLElement|null>; onClose:()=>void; onSaved?:(duty: LocalDuty)=>void;
};

function ScopePreview({rules, scope}:{rules:DutyRule[];scope:DutyScope}) {
  const matches = rules.filter(rule=>dutyMatches(rule,scope));
  return <details className="duty-matches">
    <DisclosureSummary>{scope.kind==='label'?'规则样本命中':'覆盖规则'} · {matches.length} / {rules.length}</DisclosureSummary>
    {scope.kind==='label' && <p>以收到的告警标签为准，动态标签可能未出现在规则样本中。</p>}
    <ul>{matches.map(rule=><li key={rule.uid}><Glyph name="check" size={13}/>{rule.title}</li>)}</ul>
    {scope.kind!=='all' && rules.length>matches.length && <p>未命中示例　{rules.filter(rule=>!dutyMatches(rule,scope)).slice(0,2).map(rule=>rule.title).join('、')}</p>}
  </details>;
}

function ScopeEditor({rules,scope,onChange}:{rules:DutyRule[];scope?:DutyScope;onChange:(scope:DutyScope)=>void}) {
  const groups = [...new Set(rules.map(rule=>rule.group).filter(Boolean))];
  return <>
    <label className="duty-field">关注范围
      <AppSelect label="关注范围" value={scope?.kind==='group'?'group:'+scope.group:scope?.kind??''}
        onChange={event=>{
          const key=event.target.value;
          onChange(key==='label'?{kind:'label',key:'',value:''}:key==='rules'?{kind:'rules',uids:[]}:
            key==='all'?{kind:'all'}:{kind:'group',group:key.slice(6)});
        }}>
        <option value="" disabled>选择范围</option>
        {groups.length>0&&<optgroup label="规则分组">{groups.map(group=><option value={'group:'+group} key={group}>{group}</option>)}</optgroup>}
        <option value="label">按告警标签</option>
        <option value="rules" disabled={!rules.length}>指定规则</option>
        <option value="all">此资源的全部告警</option>
      </AppSelect>
    </label>
    {scope?.kind==='label'&&<div className="duty-pair">
      <input aria-label="标签名" placeholder="标签名，如 team" value={scope.key} maxLength={128}
        onChange={e=>onChange({...scope,key:e.target.value})}/>
      <input aria-label="标签值" placeholder="标签值，如 server" value={scope.value} maxLength={256}
        onChange={e=>onChange({...scope,value:e.target.value})}/>
    </div>}
    {scope?.kind==='rules'&&<div className="duty-rules" role="group" aria-label="选择告警规则">
      {rules.map(rule=><label key={rule.uid}>
        <input type="checkbox" checked={scope.uids.includes(rule.uid)} onChange={e=>onChange({kind:'rules',
          uids:e.target.checked?[...scope.uids,rule.uid]:scope.uids.filter(uid=>uid!==rule.uid)})}/>
        <span>{rule.title}<small>{rule.group}</small></span>
      </label>)}
    </div>}
    {scope&&<ScopePreview scope={scope} rules={rules}/>}
  </>;
}

export function DutyEditor({workspace,existing,owner,initialResource,initialInstruction='',returnFocus,onClose,onSaved}:EditorProps) {
  const {projectId,channels,resources,duties,connected} = workspace;
  const heading=useId();
  const [roleId,setRoleId]=useState(existing?.roleId??owner??'');
  const [resourceId,setResourceId]=useState(existing?.resourceId??initialResource??'');
  const [instruction,setInstruction]=useState(existing?.instruction??initialInstruction);
  const [minutesInput,setMinutes]=useState(existing?.minutes.toString());
  const minutes=minutesInput??String(dutyMinutes(instruction));
  const [scope,setScope]=useState<DutyScope|undefined>(existing?.scope);
  const [preview,setPreview]=useState<Preview>();
  const [epoch,reload]=useState(0);
  const [confirmation,setConfirmation]=useState<Grant>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const channel=channels.find(c=>c.roleId===roleId);
  const resource=resources.find(r=>r.id===resourceId&&r.kind==='grafana');
  const selected=resource?.id, revision=resource?.configurationRevision??1;
  const current=duties.find(d=>d.roleId===roleId&&d.resourceId===resourceId);
  const result=preview?.resourceId===selected&&preview?.revision===revision?preview:undefined;
  const source=result?.source;
  const rules=result?.rules;
  useEffect(()=>{
    setPreview(undefined);
    if(!selected||!connected)return;
    const controller=new AbortController();
    const {signal}=controller;
    const base={resourceId:selected,revision};
    void Promise.allSettled([api.grafanaResourceWebhook(selected,signal),api.dutyRules(projectId,selected,revision,signal)]).then(([hook,catalog])=>{
      if(signal.aborted)return;
      setPreview({...base,source:hook.status==='fulfilled'?hook.value.source:undefined,
        rules:catalog.status==='fulfilled'?catalog.value.rules:undefined,
        error:hook.status==='rejected'?readableError(hook.reason):catalog.status==='rejected'?readableError(catalog.reason):undefined});
    });
    return ()=>controller.abort();
  },[selected,revision,projectId,epoch,connected]);

  const warning=source===undefined?'':receiverWarning(source);
  const scopeValid=scope&&rules&&(scope.kind==='all'||
    scope.kind==='label'&&/^[a-zA-Z_][a-zA-Z_0-9]{0,127}$/.test(scope.key)&&!!scope.value.trim()||
    scope.kind==='group'&&rules.some(rule=>rule.group===scope.group)||
    scope.kind==='rules'&&scope.uids.length>0&&scope.uids.length<=500&&scope.uids.every(uid=>rules.some(r=>r.uid===uid)));
  const changed=(current?.revision??0)!==(existing?.revision??0)||!!confirmation&&(
    confirmation.roleRevision!==channel?.roleRevision||confirmation.resourceRevision!==revision||confirmation.sourceRevision!==source?.revision);
  const ready=connected&&!busy&&!workspace.loading&&!workspace.error&&!changed&&!warning&&!!source&&!!scopeValid&&
    !!channel?.roleRevision&&!!instruction.trim()&&instruction.trim().length<=2000&&Number.isInteger(+minutes)&&+minutes>=1&&+minutes<=1440;
  const submit=async(close:()=>void)=>{
    if(!ready||!scope||!source||!channel?.roleRevision)return;
    if(!confirmation){
      setConfirmation({action:'enable',expectedRevision:existing?.revision??0,roleId,roleRevision:channel.roleRevision,
        resourceId,resourceRevision:revision,sourceRevision:source.revision,scope,instruction:instruction.trim(),minutes:+minutes});
      return;
    }
    setBusy(true);setError('');
    try{
      const saved=await api.changeDuty(projectId,confirmation);
      workspace.refresh();close();onSaved?.(saved);
    }catch(reason){setBusy(false);setError(readableError(reason));workspace.refresh();}
  };
  return <WorkbenchModalDialog className="duty-editor" busy={busy} labelledBy={heading} returnFocus={returnFocus} onClose={onClose}>
    {close=><>
      <div className="workbench-dialog-header">
        <div><h2 id={heading}>{confirmation?'确认值守职责':existing?'调整值守':'委托值守'}</h2>
          <p>{confirmation?'确认后，专员将自动接手范围内的新告警。':'仅支持 Grafana。本机内核运行、网络可用时值守。'}</p></div>
        <button type="button" className="icon-button" aria-label="关闭值守设置" disabled={busy} onClick={()=>close()}><Glyph name="close" size={17}/></button>
      </div>
      <div className="workbench-dialog-body duty-stack" key={confirmation?'review':'edit'}>
        {confirmation?<div className="duty-review">
          <p>{confirmation.instruction}</p>
          <dl>
            <dt>负责专员</dt><dd>{channel?.roleName}</dd>
            <dt>资源</dt><dd>{resource?.name}</dd>
            <dt>值守范围</dt><dd>{dutyScopeName(confirmation.scope)}</dd>
            <dt>权限</dt><dd>仅读取所选 Grafana，禁止修改</dd>
            <dt>提醒</dt><dd>严重告警立即通知，普通告警持续 {confirmation.minutes} 分钟后核对并提醒</dd>
          </dl>
          {rules&&<ScopePreview scope={confirmation.scope} rules={rules}/>}
          <p className="duty-meta">以确认的范围和提醒时间为准。请确保 Grafana 通知策略已覆盖这些告警，回调测试无法验证规则投递。</p>
        </div>:<>
          {owner||existing?<div className="duty-inline"><Glyph name="users" size={15}/>{channel?.roleName??'专员不可用'}</div>:
            <label className="duty-field">负责专员
              <AppSelect label="负责专员" value={roleId} onChange={event=>setRoleId(event.target.value)}>
                <option value="" disabled>选择专员</option>
                {channels.map(c=><option key={c.roleId} value={c.roleId}>{c.roleName}</option>)}
              </AppSelect>
            </label>}
          <label className="duty-field">值守职责
            <textarea maxLength={2000} rows={3} placeholder="例如，关注主机告警，排查异常趋势、影响范围和可能原因。" value={instruction}
              onChange={event=>setInstruction(event.target.value)}/>
          </label>
          <label className="duty-field">关注资源
            <AppSelect label="关注资源" value={resourceId} disabled={!!existing}
              icon={resource&&<ResourceIcon kind={resource.kind} size={16}/>}
              onChange={event=>{setResourceId(event.target.value);setScope(undefined);setError('');}}>
              <option value="" disabled>选择资源</option>
              {resources.map(r=><option key={r.id} value={r.id} disabled={r.kind!=='grafana'}>{r.name}{r.kind!=='grafana'?'（暂不支持值守）':''}</option>)}
            </AppSelect>
          </label>
          {!resources.some(r=>r.kind==='grafana')&&<p className="duty-meta">当前项目暂无 Grafana，请先添加资源。</p>}
          {resource&&<div className="duty-receiver">
            <span className="duty-inline" data-tone={warning||result?.error?'warning':''}>
              <Glyph name="plug" size={14}/>{!result?'正在核对接入…':warning||result.error||
                (source?.localReceiverReady?'本机接收端已就绪':'Webhook 已启用，回调可达性待验证')}
            </span>
            <div className="duty-inline">
              <button type="button" className="duty-link" onClick={()=>{close();workspace.openResource(resource.id);}}>查看接入配置<Glyph name="outbound" size={12}/></button>
              <button type="button" className="icon-button" aria-label="刷新接入状态和告警规则" disabled={!connected||!result} onClick={()=>reload(n=>n+1)}><Glyph name="refresh" size={14}/></button>
            </div>
          </div>}
          {rules&&<ScopeEditor scope={scope} rules={rules} onChange={setScope}/>}
          <div className="duty-time"><label>普通告警持续 <input type="number" min="1" max="1440" step="1" required aria-label="普通告警持续分钟数"
            value={minutes} onChange={event=>setMinutes(event.target.value)}/> 分钟后提醒</label>
            <small>严重告警立即提醒（severity 为 critical、P0 或 P1）</small>
          </div>
        </>}
        {(!connected||workspace.error||changed||error||instruction.length>2000)&&<p role="alert" className="form-error">
          {!connected?'连接中断，请恢复后重试。':workspace.error||error||(changed?!existing&&current?'这位专员已关注此资源，请到专员值守页调整。':'配置已变化，请关闭后重新核对。':'值守职责请控制在 2000 字内。')}
        </p>}
      </div>
      <div className="workbench-dialog-footer">
        <button className="button secondary" type="button" disabled={busy} onClick={()=>{if(confirmation){setConfirmation(undefined);setError('');}else close();}}>{confirmation?'返回调整':'取消'}</button>
        <button className="button primary" type="button" disabled={!ready} onClick={()=>void submit(()=>close(true))}>{busy?'正在启用…':confirmation?'确认并开始值守':'核对值守职责'}</button>
      </div>
    </>}
  </WorkbenchModalDialog>;
}
