import {useEffect, useId, useLayoutEffect, useRef, useState, type RefObject} from 'react';
import type {ChatGroup, LakeEventSource, Resource} from '../../shared/contracts';
import type {DutyChange, DutyRule, DutyScope, LocalDuty} from '../../shared/local-duty';
import type {DutyWorkspace} from './useLocalDuties';
import {canNotifyDutyGroup, defaultSshScope, dutyMatches, dutyMinutes, dutyResourceOptions, dutyScopeName, receiverAction, receiverWarning, sshThresholdError, supportsDuty} from './localDutyModel';
import {SshDutyFields, sshDutyExample} from './SshDutyFields';
import {parseSshDuty} from './sshDutyLanguage';
import {api, ApiRequestError, readableError} from './api';
import {ApprovalCard} from './components/ui/approval-card-clean';
import {AppSelect} from './AppSelect';
import {Glyph, ResourceIcon} from './Icons';
import {DisclosureSummary} from './DisclosureSummary';
import {WorkbenchModalDialog} from './WorkbenchModalDialog';

type Preview = {
  resourceId:string; revision:number; source?:LakeEventSource|null; rules?:DutyRule[];
  probe?:Awaited<ReturnType<typeof api.testSshDuty>>; error?:string; receiverError?:string;
};
type Grant = Extract<DutyChange,{action:'enable'}>;
type EditorProps = {
  workspace:DutyWorkspace; existing?:LocalDuty; owner?:string; initialResource?:string; initialInstruction?:string;
  returnFocus:RefObject<HTMLElement|null>; onClose:()=>void; onSaved?:(duty: LocalDuty)=>void;
};

function DutyResourceSelect({resources,resource,disabled,onChange}:{
  resources:Resource[]; resource?:Resource; disabled:boolean; onChange:(id:string)=>void;
}) {
  const [query,setQuery]=useState<string|null>(null);
  const options=dutyResourceOptions(resources,query??'');
  return <AppSelect label="关注资源" value={resource?.id??''} disabled={disabled}
    icon={resource&&<ResourceIcon kind={resource.kind} size={16}/>}
    renderValue={resource?resource.name+(resource.kind==='ssh'?' · SSH':''):'选择资源'}
    onChange={event=>onChange(event.target.value)}
    onOpenChange={open=>setQuery(open?'':null)}
    popupHeader={({listId,activeId})=>query!==null&&<label className="duty-resource-search">
      <Glyph name="search" size={16}/>
      <input type="search" autoFocus role="combobox" aria-label="搜索资源" placeholder="搜索资源名称、IP 或类型"
        aria-expanded="true" aria-controls={listId} aria-activedescendant={activeId} aria-autocomplete="list"
        autoComplete="off" value={query} onChange={event=>setQuery(event.target.value)}/>
    </label>}
    emptyMessage={query?.trim()?'没有匹配的资源':'暂无资源'}>
    {options.map(option=><option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
  </AppSelect>;
}

const defaultDestination='主对话与专员频道';

export function DutyGroupSelect({groups,roleId,disabled,value,onChange,previousRevision}:{
  groups:ChatGroup[]; roleId:string; disabled:boolean; value:string;
  onChange:(id:string)=>void; previousRevision?:number;
}) {
  const selected=groups.find(group=>group.sessionId===value);
  const eligible=groups.some(group=>canNotifyDutyGroup(group,roleId));
  const invalid=!!value&&(!selected||!canNotifyDutyGroup(selected,roleId));
  const updated=selected&&previousRevision!==undefined&&(selected.revision??1)!==previousRevision;
  const hint=!roleId?'请先选择负责专员。':invalid?'原群聊不可用或不含这位专员，请重新选择。':
    updated?'群聊已更新，请重新核对群名和成员。':
    selected?'提醒和排查报告将发到此群，可在群里继续讨论原任务。':
    !eligible?'如需群聊通知，请先将这位专员加入项目群聊。':'';
  return <label className="duty-field">通知与后续沟通
    <AppSelect label="通知与后续沟通" icon={<Glyph name="chat" size={16}/>} value={value}
      disabled={disabled||!roleId} aria-invalid={invalid||undefined} onChange={e=>onChange(e.target.value)}>
      <option value="">{defaultDestination}</option>
      {value&&!selected&&<option value={value} disabled>原群聊不可用</option>}
      {groups.map(group=>{
        const allowed=canNotifyDutyGroup(group,roleId);
        return <option key={group.sessionId} value={group.sessionId} disabled={!allowed}>
          {group.title}{!allowed?'（专员不在群内）':''}
        </option>;
      })}
    </AppSelect>
    {hint&&<span className="duty-meta" data-tone={invalid||updated?'warning':undefined}>{hint}</span>}
  </label>;
}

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

// Preserve an existing manual grant unless its exact thresholds, comparisons and duration can be reproduced.
function needsManualSettings(existing?:LocalDuty) {
  if(existing?.scope.kind!=='ssh')return false;
  const parsed=parseSshDuty(existing.instruction);
  return !parsed.scope||parsed.minutes!==existing.minutes||dutyScopeName(parsed.scope)!==dutyScopeName(existing.scope);
}

export function DutyApproval({grant,group,roleName,resourceName,rules,error,onApprove,onEdit,onCancel,manualSsh}:{
  group?:ChatGroup;
  grant:Grant; manualSsh?:boolean; roleName:string; resourceName:string; rules:DutyRule[]; error:string;
  onApprove:()=>Promise<void>; onEdit:()=>void; onCancel:()=>void;
}) {
  const failure=useRef<HTMLParagraphElement>(null);
  useLayoutEffect(()=>{
    failure.current?.scrollIntoView({block:'nearest'});
  },[error]);

  const ssh=grant.scope.kind==='ssh';
  // The dialog closes on success. Until then the card must stay pending, even on a failed save.
  return <ApprovalCard title="确认值守职责" description={ssh?'每分钟只读巡检一次':'专员将按下方范围和提醒时间接手新告警。'}
    icon={<Glyph name="shield" size={16}/>} status="pending" allowAlways={false}
    approveLabel="确认并开始值守" denyLabel="取消" editLabel="返回调整"
    onApprove={onApprove} onDeny={onCancel} onEdit={onEdit}
    details={[
      {label:'负责专员',value:roleName},
      {label:'资源',value:resourceName},
      {label:'通知与后续沟通',value:group?<><strong>{group.title}</strong>
        <div>群成员 · {group.members.filter(member=>!member.unavailable).map(member=>member.roleName).join('、')}</div>
        <div>提醒和排查报告发到此群，可在群里继续讨论原任务。专员频道保留任务记录。</div>
      </>:defaultDestination},
      {label:ssh?(manualSsh?'手动条件':'识别条件'):'值守范围',value:<>{dutyScopeName(grant.scope)}{!ssh&&<ScopePreview scope={grant.scope} rules={rules}/>}</>},
      ...(ssh?[
        {label:'触发时机',value:grant.minutes===0?'任一条件首次满足时，立即提醒并交给专员分析':
          `任一条件连续满足 ${grant.minutes} 分钟后，提醒并交给专员分析`},
        {label:'权限',value:'通过 SSH 固定采集 CPU、内存和根分区使用率。专员仅分析采样数据，不能执行命令。'},
      ]:[
        {label:'权限',value:'仅读取所选 Grafana，禁止修改'},
        {label:'提醒',value:`严重告警立即提醒，普通告警持续 ${grant.minutes} 分钟后核对并提醒`},
        {label:'告警投递',value:'请确保 Grafana 通知策略覆盖所选告警。回调测试无法验证规则投递。'},
      ]),
    ]}>
    {error&&<p ref={failure} role="alert" className="form-error">{error}</p>}
    <p style={{whiteSpace:'pre-wrap'}}>{grant.instruction}</p>
  </ApprovalCard>;
}

export function DutyEditor({workspace,existing,owner,initialResource,initialInstruction='',returnFocus,onClose,onSaved}:EditorProps) {
  const {projectId,channels,resources,duties,connected} = workspace;
  const heading=useId();
  const instructionField=useRef<HTMLTextAreaElement>(null);
  const reviewPanel=useRef<HTMLDivElement>(null);
  const submitting=useRef(false);
  const [roleId,setRoleId]=useState(existing?.roleId??owner??'');
  const [resourceId,setResourceId]=useState(existing?.resourceId??initialResource??'');
  const [groupId,setGroupId]=useState(existing?.groupSessionId??'');
  const group=workspace.groups.find(g=>g.sessionId===groupId&&canNotifyDutyGroup(g,roleId));
  const groupRevision=group?(group.revision??1):undefined;
  const [instruction,setInstruction]=useState(existing?.instruction??initialInstruction);
  const [manualSsh,setManualSsh]=useState(()=>needsManualSettings(existing));
  const useSaved=existing?.scope.kind!=='ssh'||manualSsh;
  const [minutesInput,setMinutes]=useState(useSaved?existing?.minutes.toString():undefined);
  const [draftScope,setScope]=useState<DutyScope|undefined>(useSaved?existing?.scope:undefined);
  const [preview,setPreview]=useState<Preview>();
  const [epoch,reload]=useState(0);
  const [reviewDraft,setConfirmation]=useState<{grant:Grant;group?:ChatGroup}>();
  const confirmation=reviewDraft?.grant;
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const [connecting,setConnecting]=useState(false);
  const busy=saving||connecting;
  const refreshButton=useRef<HTMLButtonElement>(null);
  const channel=channels.find(c=>c.roleId===roleId);
  const resource=resources.find(r=>r.id===resourceId&&supportsDuty(r));
  const ssh=resource?.kind==='ssh';
  const parsed=ssh&&!manualSsh?parseSshDuty(instruction):undefined;
  const scope=parsed?parsed.scope:draftScope;
  const minutes=parsed?String(parsed.minutes??''):minutesInput??String(dutyMinutes(instruction));
  const toggleSshMode=()=>{
    // Seed the manual editor only once. Returning to the description keeps any manual edits.
    if(!manualSsh&&draftScope?.kind!=='ssh'){
      setScope(parsed?.scope??defaultSshScope);
      setMinutes(String(parsed?.minutes??5));
    }
    setManualSsh(previous=>!previous);
  };
  const selected=resource?.id, revision=resource?.configurationRevision??1;
  const current=duties.find(d=>d.roleId===roleId&&d.resourceId===resourceId);
  const result=preview?.resourceId===selected&&preview?.revision===revision?preview:undefined;
  const source=result?.source;
  const rules=result?.rules;
  const probe=result?.probe;
  useEffect(()=>{
    setPreview(undefined);
    if(!selected||!connected||ssh)return;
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
  },[selected,revision,projectId,epoch,connected,ssh]);

  const warning=source===undefined?'':receiverWarning(source);
  const action=receiverAction(source);
  const needsConnection=action?.kind==='inject'&&(!resource?.settings?.endpoint||!resource.settings.credentialRef);
  const affected=duties.filter(d=>d.resourceId===resourceId&&d.enabled).length;
  const sshOwner=ssh&&duties.find(d=>d.enabled&&d.resourceId===resourceId&&d.id!==existing?.id);
  const sshBlocked=sshOwner?'这台服务器已由'+(channels.find(c=>c.roleId===sshOwner.roleId)?.roleName??'其他专员')+'值守，请先调整原委托。':
    ssh&&resource.status!=='available'?'这台服务器不可用，请先检查 SSH 连接配置。':'';
  const canConnect=!sshBlocked&&connected&&!workspace.loading&&!workspace.error&&!busy&&!needsConnection;
  const connectReceiver=async()=>{
    if(!result||!action||!resource||!canConnect||submitting.current)return;
    submitting.current=true;
    setConnecting(true);setError('');
    try{
      // Only this explicit click may change the receiver. Keep the draft and the
      // existing rules, and use the server's new source revision for approval.
      const response=action.kind==='enable'
        ? await api.updateEventSource(action.id,{expectedRevision:action.revision,enabled:true})
        : await api.injectGrafanaResourceWebhook(resource.id,{revision});
      setPreview(previous=>previous===result?{...result,source:response.source,receiverError:undefined}:previous);
      requestAnimationFrame(()=>refreshButton.current?.focus({preventScroll:true}));
    }catch(reason){
      // A lost response can leave a new source revision. Read it back without retrying the write.
      const latest=await api.grafanaResourceWebhook(resource.id).catch(()=>undefined);
      setPreview(previous=>previous===result?{...result,source:latest?.source,
        receiverError:readableError(reason)}:previous);
    }finally{
      workspace.refresh();
      submitting.current=false;
      setConnecting(false);
    }
  };
  const testSsh=async()=>{
    if(!ssh||!selected||!canConnect||submitting.current)return;
    const pending={resourceId:selected,revision};
    submitting.current=true;
    setConnecting(true);setError('');setPreview(pending);
    try{
      const probe=await api.testSshDuty(projectId,selected,revision);
      setPreview(previous=>previous===pending?{...pending,probe}:previous);
    }catch(reason){
      setPreview(previous=>previous===pending?{...pending,error:readableError(reason)}:previous);
    }finally{
      submitting.current=false;
      setConnecting(false);
    }
  };
  const scopeValid=ssh
    ? !sshBlocked&&scope?.kind==='ssh'&&!!probe?.probeId&&!sshThresholdError(scope)
    : source&&!warning&&scope&&rules&&(scope.kind==='all'||
    scope.kind==='label'&&/^[a-zA-Z_][a-zA-Z_0-9]{0,127}$/.test(scope.key)&&!!scope.value.trim()||
    scope.kind==='group'&&rules.some(rule=>rule.group===scope.group)||
    scope.kind==='rules'&&scope.uids.length>0&&scope.uids.length<=500&&scope.uids.every(uid=>rules.some(r=>r.uid===uid)));
  const changed=(current?.revision??0)!==(existing?.revision??0)||!!confirmation&&(
    confirmation.groupSessionId!==(groupId||undefined)||confirmation.groupRevision!==groupRevision||
    confirmation.roleRevision!==channel?.roleRevision||confirmation.resourceRevision!==revision||
    confirmation.sourceRevision!==source?.revision||confirmation.probeId!==probe?.probeId);
  const ready=connected&&!busy&&!workspace.loading&&!workspace.error&&!changed&&(!groupId||!!group)&&!!scopeValid&&
    !!channel?.roleRevision&&!!instruction.trim()&&instruction.trim().length<=2000&&minutes!==''&&Number.isInteger(+minutes)&&+minutes>=(ssh?0:1)&&+minutes<=1440;
  const review=confirmation&&(ready||saving)?confirmation:undefined;
  useEffect(()=>{
    // A dropped connection or a changed revision invalidates the human review.
    if(confirmation&&!review){
      setConfirmation(undefined);
      setError(previous=>previous||(confirmation.groupRevision!==groupRevision?
        '群聊已变化，请重新核对群名和成员。':'值守配置需要重新核对，请检查接入状态和关注范围。'));
    }
  },[confirmation,review,groupRevision]);
  useLayoutEffect(()=>{
    if(confirmation)reviewPanel.current?.querySelector('button')?.focus();
    else instructionField.current?.focus();
  },[confirmation]);

  const requestApproval=()=>{
    if(!ready||!scope||!channel?.roleRevision)return;
    setError('');
    setConfirmation({group,grant:{action:'enable',expectedRevision:existing?.revision??0,roleId,roleRevision:channel.roleRevision,
      ...(group&&{groupSessionId:group.sessionId,groupRevision}),
      resourceId,resourceRevision:revision,...(ssh?{probeId:probe?.probeId}:{sourceRevision:source?.revision}),
      scope,instruction:instruction.trim(),minutes:+minutes}});
  };
  const submit=async(grant:Grant,close:()=>void)=>{
    if(!ready||submitting.current)return;
    submitting.current=true;
    setSaving(true);setError('');
    let saved:LocalDuty;
    try{
      saved=await api.changeDuty(projectId,grant);
    }catch(reason){
      submitting.current=false;
      setSaving(false);setError(readableError(reason));workspace.refresh();
      if(reason instanceof ApiRequestError&&reason.status===409){
        setConfirmation(undefined);
        setPreview(undefined);
        reload(n=>n+1);
      }
      throw reason;
    }
    workspace.refresh();close();onSaved?.(saved);
  };
  return <WorkbenchModalDialog className={review?'duty-editor duty-approval':'duty-editor'} busy={busy} labelledBy={heading}
    initialFocus={instructionField} returnFocus={returnFocus} onClose={onClose}>
    {close=>review?<div className="duty-approval-body" ref={reviewPanel}>
      <h2 className="visually-hidden" id={heading}>本机值守授权</h2>
      <DutyApproval grant={review} group={reviewDraft?.group} manualSsh={manualSsh} roleName={channel?.roleName??'专员不可用'} resourceName={resource?.name??'资源不可用'}
        rules={rules??[]} error={error} onApprove={()=>submit(review,()=>close(true))}
        onEdit={()=>{setConfirmation(undefined);setError('');}} onCancel={()=>close()}/>
    </div>:<>
      <div className="workbench-dialog-header">
        <div><h2 id={heading}>{existing?'调整值守':'委托值守'}</h2>
          <p>支持 Grafana 和 SSH 直连的 Linux 服务器。值守时需保持本机内核运行、网络可用。</p></div>
        <button type="button" className="icon-button" aria-label="关闭值守设置" disabled={busy} onClick={()=>close()}><Glyph name="close" size={17}/></button>
      </div>
      <div className="workbench-dialog-body duty-stack">
          {owner||existing?<div className="duty-inline"><Glyph name="users" size={15}/>{channel?.roleName??'专员不可用'}</div>:
            <label className="duty-field">负责专员
              <AppSelect label="负责专员" value={roleId} onChange={event=>setRoleId(event.target.value)}>
                <option value="" disabled>选择专员</option>
                {channels.map(c=><option key={c.roleId} value={c.roleId}>{c.roleName}</option>)}
              </AppSelect>
            </label>}
          <label className="duty-field">值守职责
            <textarea ref={instructionField} maxLength={2000} rows={3} placeholder={ssh?'例如，'+sshDutyExample:'例如，关注主机告警，排查异常趋势、影响范围和可能原因。'} value={instruction}
              onChange={event=>setInstruction(event.target.value)}/>
          </label>
          <label className="duty-field">关注资源
            <DutyResourceSelect resources={resources} resource={resource} disabled={busy||!!existing}
              onChange={id=>{
                if(id===resourceId)return;
                setResourceId(id);setScope(undefined);setError('');setPreview(undefined);
                setMinutes(undefined);setManualSsh(false);
              }}/>
          </label>
          {!resources.some(supportsDuty)&&<p className="duty-meta">请先添加 Grafana 或 SSH 直连的 Linux 服务器。</p>}
          {sshBlocked&&<p role="alert" data-tone="warning">{sshBlocked}</p>}
          {ssh&&!sshBlocked&&<SshDutyFields key={resource.id} scope={scope?.kind==='ssh'?scope:undefined} sample={probe?.sample}
            onExample={instruction?undefined:()=>{setInstruction(sshDutyExample);instructionField.current?.focus();}}
            minutes={minutes} manual={manualSsh} onToggle={toggleSshMode} onMinutes={setMinutes} hint={parsed?.error}
            testing={connecting} disabled={!canConnect} error={result?.error} onTest={testSsh} onChange={setScope}/>}
          {resource?.kind==='grafana'&&<div className="duty-receiver" aria-busy={connecting}>
            <div className="duty-receiver-status" role="status">
              <span className="duty-inline" data-tone={warning||result?.error?'warning':source?.localReceiverReady?'success':''}>
                <Glyph name={source?.localReceiverReady&&!warning?'check':'plug'} size={14}/>
                {!connected?'等待恢复连接':!result?'正在核对接入…':warning||result.error||
                  (source===undefined?'无法核对接入状态，请刷新重试':'')||
                  (source?.localReceiverReady?'本机接收端已就绪':'Webhook 已启用，回调可达性待验证')}
              </span>
              {action&&<span>{needsConnection?'请先补全 Grafana 地址和访问凭据':action.hint}</span>}
            </div>
            <div className="duty-inline">
              {needsConnection?<button type="button" className="duty-link" onClick={()=>{close();workspace.openResource(resource.id);}}>配置连接<Glyph name="outbound" size={12}/></button>
                :action&&<button type="button" className="button primary" disabled={!canConnect}
                  onClick={()=>void connectReceiver()}>{connecting?(action.kind==='enable'?'正在开启…':'正在接入…'):action.label}</button>}
              <button ref={refreshButton} type="button" className="icon-button" aria-label="刷新接入状态和告警规则" disabled={!connected||!result||busy} onClick={()=>{reload(n=>n+1);workspace.refresh();}}><Glyph name="refresh" size={14}/></button>
            </div>
            {action&&affected>0&&!needsConnection&&<span className="duty-receiver-note">接入变更后，使用此资源的 {affected} 份值守需要重新确认。</span>}
            {result?.receiverError&&!connecting&&<span className="duty-receiver-note form-error" role="alert">{result.receiverError}</span>}
          </div>}
          {!ssh&&rules&&<ScopeEditor scope={scope} rules={rules} onChange={setScope}/>}
          {resource?.kind==='grafana'&&<div className="duty-time"><label>普通告警持续 <input type="number" min="1" max="1440" step="1" required aria-label="普通告警持续分钟数"
            value={minutes} onChange={event=>setMinutes(event.target.value)}/> 分钟后提醒</label>
            <small>严重告警立即提醒（severity 为 critical、P0 或 P1）</small>
          </div>}
          <DutyGroupSelect groups={workspace.groups} roleId={roleId} disabled={busy} value={groupId}
            previousRevision={existing?.groupSessionId===groupId?existing.groupRevision:undefined}
            onChange={id=>{setGroupId(id);setError('');}}/>
        {(!connected||workspace.error||changed||error||instruction.length>2000)&&<p role="alert" className="form-error">
          {!connected?'连接中断，请恢复后重试。':workspace.error||error||(changed?!existing&&current?'这位专员已关注此资源，请到专员值守页调整。':'配置已变化，请关闭后重新核对。':'值守职责请控制在 2000 字内。')}
        </p>}
      </div>
      <div className="workbench-dialog-footer">
        <button className="button secondary" type="button" disabled={busy} onClick={()=>close()}>取消</button>
        <button className="button primary" type="button" disabled={!ready} onClick={requestApproval}>核对值守职责</button>
      </div>
    </>}
  </WorkbenchModalDialog>;
}
