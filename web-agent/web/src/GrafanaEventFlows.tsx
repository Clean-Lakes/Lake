import {useEffect, useId, useMemo, useRef, useState} from 'react';
import type {
  GrafanaEventFlow, Project, Resource, SpecialistChannelInfo, SuperWorker,
} from '../../shared/contracts';
import {api, readableError} from './api';
import {AppSelect} from './AppSelect';
import {Glyph, ResourceIcon} from './Icons';
import {EventFlowResourceSelect} from './EventFlowResourceSelect';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import {WorkbenchModalDialog} from './WorkbenchModalDialog';
import {WorkflowBuilderScreen} from './components/workflow-builder';
import {GrafanaEventFlowList} from './GrafanaEventFlowList';

import {
  bindDraft, editorRules, filterRules, flowKey, flowState, projectFlowResources,
  ruleEntries, selectedEventSource, supportsEventFlows, taskTemplates, withDraft,
  type EditorDrafts, type GrafanaRuleGroup as Group, type RuleEntry,
} from './grafanaEventEditor';

type Props = {
  project: Project;
  resources: Resource[];
  initialResourceId?: string;
  trigger: HTMLButtonElement;
  onClose: (resourceId?: string) => void;
  onAddResource: () => void;
  onOpenTask: (worker: SuperWorker) => void;
};

async function loadGroup(resource: Resource, signal: AbortSignal): Promise<Group> {
  const [rules, webhook] = await Promise.allSettled([
    api.grafanaRead(resource.id, resource.configurationRevision ?? 1, {operation:'event-rules'}, signal),
    api.grafanaResourceWebhook(resource.id, signal),
  ]);
  return {
    resource,
    rules:rules.status === 'fulfilled' && rules.value.operation === 'event-rules' ? rules.value.items : [],
    source:webhook.status === 'fulfilled' ? webhook.value.source : undefined,
    error:rules.status === 'rejected' ? readableError(rules.reason) :
      webhook.status === 'rejected' ? readableError(webhook.reason) : undefined,
  };
}

function avatar(role: SpecialistChannelInfo, size: number) {
  return <SuperRoleAvatar roleId={role.roleId} name={role.roleName} avatarId={role.avatarId} size={size}/>;
}

function RuleRow({entry, selected, pending, disabled, onSelect}: {
  entry: RuleEntry; selected: boolean; pending: boolean; disabled: boolean; onSelect: () => void;
}) {
  const {rule, flow, available} = entry;
  const state = flow?.blocker || !available ? '待核对' : pending ? '未保存' : flow ? flowState(flow) : '';
  return <button type="button" className="ui-wf-pal__item" disabled={disabled}
    title={[rule.title, rule.group, rule.uid, state].filter(Boolean).join(' · ')}
    aria-pressed={selected} onClick={onSelect}>
    <span className="wf-rule-title" dir="auto">{rule.title}</span>
    {state ? <span className="wf-rule-state" data-state={state}>{state}</span> :
      selected && <Glyph name="check" size={15}/>}
  </button>;
}

function SpecialistNode({role, roles, disabled, onChange}: {
  role?: SpecialistChannelInfo; roles: SpecialistChannelInfo[]; disabled: boolean; onChange: (id: string) => void;
}) {
  const title = role?.roleName ?? (roles.length ? '选择专员' : '暂无项目专员');
  return <>
    <AppSelect label="绑定专员" value={role?.roleId ?? ''} disabled={disabled || !roles.length}
      onChange={event => onChange(event.target.value)} popupClassName="wf-role-popup" popupMinWidth={248}
      renderValue={<>
        <span className="ui-wf-node__head">
          <span className="ui-wf-node__tile"><Glyph name="users" size={16}/></span>
          处理专员
          <span className="wf-node-action">{role && '更换'}<Glyph name="chevron" size={14}/></span>
        </span>
        <b className="ui-wf-node__title" dir="auto">{role && avatar(role, 22)}{title}</b>
        {(role || !roles.length) && <span className="ui-wf-node__meta" title={role?.duties}>
          {role ? role.duties || '在专员频道回复' : '请先在项目中创建专员'}
        </span>}
      </>}
      renderOption={option => {
        const person = roles.find(r => r.roleId === option.value);
        return <>{person && avatar(person, 23)}<span className="wf-role-option"><strong>{option.label}</strong>
          {person?.duties && <small title={person.duties}>{person.duties}</small>}</span></>;
      }}>
      {roles.map(person => <option key={person.roleId} value={person.roleId}>{person.roleName}</option>)}
    </AppSelect>
    {!role && roles.length > 0 && <div className="wf-avatars" role="group" aria-label="快速选择专员">
      {roles.slice(0, 6).map(person => <button key={person.roleId} type="button"
        disabled={disabled} onClick={() => onChange(person.roleId)} title={person.roleName}
        aria-label={'选择' + person.roleName}>{avatar(person, 22)}</button>)}
      {roles.length > 6 && <span>+{roles.length - 6}</span>}
    </div>}
  </>;
}

export function GrafanaEventFlows({project, initialResourceId, resources, trigger, onClose, onAddResource, onOpenTask}: Props) {
  const title = useId();
  const returnFocus = useRef(trigger);
  const destination = useRef<string>(undefined);
  const addResource = useRef(false);
  const task = useRef<SuperWorker>(undefined);
  const [screen, setScreen] = useState<'list' | 'create' | 'edit'>('list');
  const inEditor = screen !== 'list';
  const [notice, setNotice] = useState('');
  const [names, setNames] = useState<Record<string, string>>({});
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState<Group>();
  const [flows, setFlows] = useState<GrafanaEventFlow[]>([]);
  const [roles, setRoles] = useState<SpecialistChannelInfo[]>([]);
  const [workers, setWorkers] = useState<SuperWorker[]>([]);
  const [selection, setSelection] = useState('');
  const [bindings, setBindings] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<EditorDrafts>({});
  const [resourceId, setResourceId] = useState('');
  const [listResourceId, setListResourceId] = useState(initialResourceId ?? '');
  const [query, setQuery] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [leaving, setLeaving] = useState<'list' | 'close'>();

  // Catalog refreshes on task progress. Only re-read Grafana when its configuration changes.
  const projectResources = useMemo(() => projectFlowResources(resources, project.id), [resources, project.id]);
  const grafanas = projectResources.filter(supportsEventFlows);
  const resource = selectedEventSource(projectResources, resourceId);
  const unsupported = !resource && projectResources.some(r => r.id === resourceId);
  const scope = inEditor ? resource?.id ?? '' : '';
  const resourceKey = JSON.stringify(grafanas.map(r => [r.id, r.name, r.configurationRevision]));
  useEffect(() => {
    if (inEditor || !notice) return;
    const timeout = window.setTimeout(() => setNotice(''), 3500);
    return () => window.clearTimeout(timeout);
  }, [notice, inEditor]);
  useEffect(() => {
    const request = new AbortController();
    const {signal} = request;
    setLoading(true);
    setLoadError('');
    setError('');
    async function load() {
      // Listing is local. Only an editor needs the selected Grafana's rules.
      const [saved, workspace, result] = await Promise.all([
        api.eventFlows(project.id, signal), api.superWorkspace(project.id, signal),
        scope && resource ? loadGroup(resource, signal) : undefined,
      ]);
      if (signal.aborted) return;
      setRoles(workspace.channels ?? []);
      setWorkers(workspace.workers);
      setFlows([...saved.flows].reverse());
      setLoaded(result);
    }
    void load().catch(e => {
      if (!signal.aborted) setLoadError(readableError(e));
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [project.id, resourceKey, reload, scope]);

  function openEditor(target?: GrafanaEventFlow) {
    setLoading(!!target);
    setLoaded(undefined);
    setNotice('');
    setResourceId(target?.resourceId ?? '');
    setSelection(target ? flowKey(target.resourceId, target.ruleUid) : '');
    setScreen(target ? 'edit' : 'create');
  }

  function backToList(message = '') {
    setNotice(message);
    setLeaving(undefined);
    setNames({});
    setBindings({});
    setDrafts({});
    setQuery('');
    setError('');
    setScreen('list');
  }

  const group = loaded?.resource.id === scope ? loaded : undefined;
  const scoped = useMemo(() => group ? ruleEntries([group], flows) : [], [group, flows]);
  const pending = new Set([...Object.keys(drafts), ...Object.keys(names), ...Object.keys(bindings)]);
  const rules = editorRules(scoped, scope, screen === 'create', pending);
  const matches = filterRules(rules, query);
  const current = selection ? rules.find(e => e.key === selection) : rules[0];
  const {flow, rule, available} = current ?? {};
  const binding = current?.key ?? '';
  const role = roles.find(r => r.roleId === (bindings[binding] ?? flow?.roleId));
  const roleId = role?.roleId ?? '';
  const savedText = flow?.instructions[roleId] ?? '';
  const instruction = drafts[binding]?.[roleId] ?? savedText;
  const name = names[binding] ?? flow?.name ?? '';
  const modified = name !== (flow?.name ?? '') || instruction !== savedText || (!!role && roleId !== flow?.roleId);
  const dirty = pending.size > 0;
  const locked = loading || saving || !!loadError;
  const editable = available && !locked;
  const canSave = editable && !!role?.roleRevision && !!instruction.trim();
  const source = group?.source;
  const receiverDown = source?.localReceiverReady === false;
  const webhook = !source ? '未配置' : !source.enabled ? '已停用' : receiverDown ? '接收端未就绪' :
    source.contactPoint ? '已接入' : '已生成接收地址';
  const status = saving ? '保存中…' : loading ? '读取中…' : modified ? '未保存' :
    flow ? flowState(flow) : '待配置';

  function selectRule(id: string) {
    setSelection(id);
    setError('');
  }

  function selectResource(id: string) {
    setLoaded(undefined);
    setResourceId(id);
    setQuery('');
    selectRule('');
  }

  function chooseRole(id: string) {
    setSelection(binding);
    setBindings(prev => {
      const next = {...prev, [binding]:id};
      if (id === flow?.roleId) delete next[binding];
      return next;
    });
    setDrafts(prev => bindDraft(prev, binding, id));
    setError('');
    input.current?.focus({preventScroll:true});
  }

  function writeTask(value: string) {
    setSelection(binding);
    setDrafts(prev => withDraft(prev, binding, roleId, value, savedText));
    setError('');
  }

  function clearFilters() {
    setQuery('');
  }

  async function update(action: 'save' | 'enable' | 'pause') {
    if (locked || !group || !rule || (action !== 'pause' && !canSave)) return;
    const target = {resourceId:group.resource.id, ruleUid:rule.uid, expectedRevision:flow?.revision ?? 0};
    setSaving(true);
    setError('');
    try {
      const next = await api.updateEventFlow(project.id, action === 'pause' ? {...target, action} : {
        ...target, action, name:name.trim(), instruction, roleId, roleRevision:role!.roleRevision!,
        resourceRevision:group.resource.configurationRevision ?? 1, sourceRevision:source?.revision,
      });
      setFlows(values => [next, ...values.filter(f => f.resourceId !== next.resourceId || f.ruleUid !== next.ruleUid)]);
      const message = action === 'pause' ? '已暂停事件流' : action === 'enable' ? '已启用事件流' :
        flow ? '已保存草稿' : '已创建事件流草稿';
      const otherDrafts = [...pending].some(id => id !== binding) ||
        Object.keys(drafts[binding] ?? {}).some(id => id !== roleId);
      if (action !== 'pause') {
        setDrafts(prev => withDraft(prev, binding, roleId, ''));
        setBindings(({[binding]:_, ...rest}) => rest);
        setNames(({[binding]:_, ...rest}) => rest);
      }
      if (otherDrafts || (action === 'pause' && dirty)) {
        setScreen('edit');
        setSelection(binding);
        setNotice(message + '，还有未保存的修改。');
      } else {
        setListResourceId(filter => filter ? group.resource.id : '');
        backToList(message);
      }
    } catch (e) {
      setError(readableError(e));
    } finally {
      setSaving(false);
    }
  }

  function cancelLeaving() {
    destination.current = undefined;
    addResource.current = false;
    setLeaving(undefined);
  }
  return <WorkbenchModalDialog className="grafana-flow-dialog" labelledBy={title} busy={saving}
    beforeClose={() => {
      if (!dirty) return true;
      if (leaving) cancelLeaving();
      else setLeaving('close');
      return false;
    }}
    returnFocus={returnFocus} onClose={() => {
      onClose(destination.current);
      if (addResource.current) onAddResource();
      if (task.current) onOpenTask(task.current);
    }}>
    {requestClose => {
      function leave(resourceId?: string) {
        destination.current = resourceId;
        requestClose();
      }
      function addGrafana() {
        addResource.current = true;
        leave();
      }
      if (!inEditor) return <GrafanaEventFlowList titleId={title} project={project} resources={grafanas}
        flows={flows} roles={roles} workers={workers} resourceId={listResourceId} onResourceChange={setListResourceId}
        loading={loading} error={loadError} notice={notice} onOpen={openEditor}
        onRefresh={() => {setNotice(''); setReload(n => n + 1);}}
        onClose={() => leave()} onAddResource={addGrafana} onViewResource={leave}
        onOpenTask={worker => {task.current = worker; leave();}}/>;
      function goBack() {
        if (dirty) setLeaving('list');
        else backToList();
      }
      return <>
        <div className="wf-editor" inert={!!leaving}>
          <WorkflowBuilderScreen selection={binding} onRevealSelection={clearFilters}
            header={<>
              <div className="ui-wf-path wf-editor-path">
                <button type="button" className="wf-icon" autoFocus aria-label="返回事件流列表" title="返回事件流列表"
                  disabled={saving} onClick={goBack}><Glyph name="previous" size={17}/></button>
                <strong id={title}>{screen === 'create' ? '创建事件流' : '编辑事件流'}</strong>
                <label className="wf-name">
                  <Glyph name="edit" size={13}/>
                  <input type="text" maxLength={80} aria-label="事件流名称" title="留空时使用告警规则名"
                    value={name} disabled={!editable} placeholder="事件流名称（选填）"
                    onChange={event => {
                      const value = event.target.value;
                      setSelection(binding);
                      setNames(prev => {
                        const next = {...prev, [binding]:value};
                        if (value === (flow?.name ?? '')) delete next[binding];
                        return next;
                      });
                      setError('');
                    }}/>
                </label>
              </div>
              <span className="wf-state" role="status" data-state={status}>{status}</span>
              {flow?.enabled
                ? <button type="button" className="ui-wf-btn" disabled={locked} onClick={() => void update('pause')}>
                    <Glyph name="pause" size={14}/>暂停</button>
                : <button type="button" className="ui-wf-btn" disabled={!canSave || !modified}
                    onClick={() => void update('save')}>保存草稿</button>}
              <button type="button" className="ui-wf-btn ui-wf-btn--primary"
                disabled={!canSave || !source?.enabled || (flow?.enabled && !modified && !flow.blocker)}
                onClick={() => void update('enable')}>
                <Glyph name="play" size={13} filled/>{flow?.enabled ? '更新并启用' : !flow ? '创建并启用' : modified ? '保存并启用' : '启用事件流'}
              </button>
              <span className="wf-divider"/>
              <button type="button" className="wf-icon wf-close" disabled={saving} aria-label="关闭事件流"
                title="关闭事件流" onClick={() => leave()}><Glyph name="close" size={18}/></button>
            </>}
            palette={<>
              <div className="ui-wf-pal__top">
                <EventFlowResourceSelect resources={projectResources} value={resourceId} disabled={saving}
                  onChange={selectResource}/>
                {resource && <button type="button" className="wf-icon" disabled={loading || saving} onClick={() => setReload(n => n + 1)}
                  aria-label="刷新告警规则" title="刷新告警规则"><Glyph name={loading ? 'loader' : 'refresh'} size={15}/></button>}
              </div>
              {!resource ? <>
                <div className="wf-rule-heading"><strong>可用资源 · {grafanas.length}</strong><span>目前仅支持 Grafana</span></div>
                <div className="ui-wf-pal__scroll">
                  {unsupported && <p className="wf-source-note" role="status">所选资源暂不支持事件流，请更换资源。</p>}
                  {grafanas.map(r => <button type="button" className="ui-wf-pal__item wf-source-choice"
                    key={r.id} title={r.name} onClick={() => selectResource(r.id)}>
                    <ResourceIcon kind={r.kind} size={17}/><span className="wf-rule-title" dir="auto">{r.name}</span>
                    <Glyph name="next" size={14}/>
                  </button>)}
                  {!grafanas.length && <div className="wf-empty">
                    项目中还没有可用资源
                    <button type="button" className="wf-link" onClick={addGrafana}><Glyph name="plus" size={14}/>添加 Grafana</button>
                  </div>}
                </div>
              </> : <>
                <div className="wf-search">
                  <Glyph name="search" size={15}/>
                  <input type="search" placeholder="搜索规则或分组" aria-label="搜索告警规则" value={query} ref={search}
                    onChange={event => setQuery(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === 'Escape' && query) {
                        event.preventDefault();
                        setQuery('');
                      }
                    }}/>
                  {query && <button type="button" className="wf-icon" aria-label="清空搜索"
                    onClick={() => {setQuery(''); search.current?.focus();}}><Glyph name="close" size={13}/></button>}
                </div>
                <div className="wf-rule-heading">
                  <strong>{screen === 'create' ? '可用规则' : '已配置规则'} · {rules.length}</strong>
                  {screen === 'create' && scoped.length > rules.length &&
                    <span>{scoped.length - rules.length} 条已绑定</span>}
                </div>
                <div className="ui-wf-pal__scroll" aria-busy={loading} key={scope}>
                  {(loadError || group?.error) && <p className="wf-error" role="alert">{loadError || group?.error}</p>}
                  {matches.map(([name, items]) => <section className="ui-wf-pal__group" key={name}>
                    <div className="ui-wf-pal__head"><Glyph name="folder" size={13}/><span dir="auto" title={name}>{name}</span></div>
                    {items.map(entry => <RuleRow key={entry.key} entry={entry} selected={entry.key === binding}
                      pending={pending.has(entry.key)}
                      disabled={saving} onSelect={() => selectRule(entry.key)}/>)}
                  </section>)}
                  {!matches.length && !loadError && !group?.error && <div className="wf-empty" role="status">
                    {loading || !group ? '正在读取告警规则…' :
                      query ? '没有匹配的规则' : screen === 'edit' ? '此资源还没有事件流' :
                      scoped.length ? '此资源的规则都已绑定事件流' : '暂无告警规则'}
                    {!loading && query && <button type="button" className="wf-link"
                      onClick={clearFilters}>查看全部规则</button>}
                    {!loading && group && !query && <button type="button" className="wf-link" onClick={goBack}>返回事件流列表</button>}
                  </div>}
                </div>
              </>}
            </>}
            trigger={<>
              <span className="ui-wf-node__head">
                <span className="ui-wf-node__tile">{resource ? <ResourceIcon kind={resource.kind} size={17}/> :
                  <Glyph name="layers" size={17}/>}</span>{resource ? '告警触发' : '触发来源'}
                <span className="wf-node-action">{resource ? '切换' : '选择'}<Glyph name="layers" size={14}/></span>
              </span>
              <b className="ui-wf-node__title" dir="auto" title={rule?.title}>{rule?.title ??
                (resource ? '选择告警规则' : unsupported ? '更换资源' : '选择资源')}</b>
              <span className="ui-wf-node__meta" title={rule?.uid}>
                {resource ? [resource.name, rule?.group].filter(Boolean).join(' / ') :
                  unsupported ? '此类型暂不支持事件流' : '选择资源后查看触发规则'}
              </span>
            </>}
            agent={<SpecialistNode role={role} roles={roles} disabled={locked || !available} onChange={chooseRole}/>}
            settings={<>
              <div className="wf-task-head">
                <label htmlFor={title + '-instruction'}>要做的事</label>
                <span>{instruction.length} / 2000</span>
              </div>
              <div className="wf-composer">
                <textarea id={title + '-instruction'} disabled={!editable} ref={input} rows={5} maxLength={2000} value={instruction}
                  placeholder={resource ? '收到告警后，希望专员检查什么、给出什么结论？' : '选择资源和触发规则后，填写专员要做的事。'}
                  onChange={event => writeTask(event.target.value)}/>
                <div className="wf-templates" role="group" aria-label="插入任务模板">
                  {taskTemplates.map(template => {
                    const next = instruction.trim() ? instruction.trimEnd() + '\n' + template.text : template.text;
                    return <button key={template.label} type="button" title={template.text}
                      disabled={!editable || next.length > 2000 || instruction.includes(template.text)}
                      onClick={() => {
                        writeTask(next);
                        input.current?.focus();
                        requestAnimationFrame(() => input.current?.setSelectionRange(next.length, next.length));
                      }}><Glyph name={template.icon} size={13}/>{template.label}</button>;
                  })}
                </div>
              </div>
              {notice && dirty && <p className="wf-note" role="status">{notice}</p>}
              {resource && !loading && !loadError && !!selection && !current && <p className="wf-error" role="alert">
                这条规则已变更或已被绑定，请重新选择规则或返回列表。
              </p>}
              {modified && !role && <p className="wf-note">选择专员后即可保存任务。</p>}
              {flow?.enabled && modified && <p className="wf-note">更新前仍按原配置派单。</p>}
              {flow?.roleId && !role && <p className="wf-note">原专员已不可用，请重新选择。</p>}
              {(error || flow?.blocker) && <p role="alert" className="wf-error">{error || flow?.blocker}</p>}
              <div className="wf-details">
                <h3>运行信息</h3>
                <dl>
                  <div><dt><Glyph name="shield" size={15}/>查询范围</dt>
                    <dd>{group ? '仅读取 ' + group.resource.name : '待选择资源'}</dd></div>
                  <div><dt><Glyph name="chat" size={15}/>结果发送至</dt>
                    <dd>{role ? <>{avatar(role, 18)}{role.roleName}频道</> : '专员频道'}</dd></div>
                  <div><dt><Glyph name="plug" size={15}/>Webhook</dt>
                    <dd>{group && !loading ? <button type="button" className="wf-link" disabled={saving}
                      data-warning={receiverDown || !source?.enabled || undefined} title="查看 Webhook 接入配置"
                      onClick={() => leave(group.resource.id)}>
                      <span className="wf-dot"/>{webhook}<Glyph name="outbound" size={13}/>
                    </button> : loading ? '读取中…' : '待选择资源'}</dd></div>
                  {flow?.lastRun && <div className="wf-last-run"><dt><Glyph name="clock" size={15}/>最近触发</dt>
                    <dd>{new Date(flow.lastRun.receivedAt).toLocaleString()} · {flow.lastRun.error ||
                      (flow.lastRun.resolved ? '告警已恢复' : flow.lastRun.taskId ? '已派单' : '等待派单')}</dd></div>}
                </dl>
              </div>
            </>}/>
        </div>
        {leaving && <div className="ui-wf wf-confirm" role="alertdialog" aria-label="有未保存的任务">
          <div>有未保存的修改，确定放弃并{leaving === 'list' ? '返回列表' : '离开'}吗？
            <div className="wf-actions">
              <button type="button" autoFocus className="ui-wf-btn" onClick={cancelLeaving}>继续编辑</button>
              <button type="button" className="ui-wf-btn ui-wf-btn--primary"
                onClick={() => leaving === 'list' ? backToList() : requestClose(true)}>放弃修改</button>
            </div>
          </div>
        </div>}
      </>;
    }}
  </WorkbenchModalDialog>;
}
