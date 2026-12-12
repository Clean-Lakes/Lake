import {useEffect, useId, useRef, useState} from 'react';
import type {
  GrafanaEventFlow, GrafanaEventRule, LakeEventSource, Project, Resource, SpecialistChannelInfo,
} from '../../shared/contracts';
import {api, readableError} from './api';
import {AppSelect} from './AppSelect';
import {Glyph} from './Icons';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import {WorkbenchModalDialog} from './WorkbenchModalDialog';
import {NodeCard, WorkflowBuilderScreen} from './components/workflow-builder';

type Group = {
  resource: Resource;
  rules: GrafanaEventRule[];
  source?: LakeEventSource | null;
  error?: string;
};
type Props = {
  project: Project;
  resources: Resource[];
  initialResourceId?: string;
  trigger: HTMLButtonElement;
  onClose: (resourceId?: string) => void;
};

function key(resourceId: string, ruleUid: string) {
  return JSON.stringify([resourceId, ruleUid]);
}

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

export function GrafanaEventFlows({project, initialResourceId, resources, trigger, onClose}: Props) {
  const title = useId();
  const returnFocus = useRef(trigger);
  const destination = useRef<string>(undefined);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [groups, setGroups] = useState<Group[]>([]);
  const [flows, setFlows] = useState<GrafanaEventFlow[]>([]);
  const [roles, setRoles] = useState<SpecialistChannelInfo[]>([]);
  const [selection, setSelection] = useState('');
  const [bindings, setBindings] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sheet, setSheet] = useState<'palette' | 'settings'>();
  const [leaving, setLeaving] = useState(false);

  // Catalog refreshes on task progress. Only re-read Grafana when its configuration changes.
  const grafanas = resources.filter(r => r.kind === 'grafana' && r.projectId === project.id);
  const resourceKey = JSON.stringify(grafanas.map(r => [r.id, r.name, r.configurationRevision]));
  useEffect(() => {
    const request = new AbortController();
    const {signal} = request;
    setLoading(true);
    setLoadError('');
    setError('');
    async function load() {
      const [saved, workspace] = await Promise.all([api.eventFlows(project.id, signal), api.superWorkspace(project.id, signal)]);
      const result: Group[] = [];
      for (let i = 0; i < grafanas.length; i += 3) {
        signal.throwIfAborted();
        result.push(...await Promise.all(grafanas.slice(i, i + 3).map(resource => loadGroup(resource, signal))));
      }
      if (signal.aborted) return;
      setRoles(workspace.channels ?? []);
      setFlows(saved.flows);
      setGroups(result);
    }
    void load().catch(e => {
      if (!signal.aborted) setLoadError(readableError(e));
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [project.id, resourceKey, reload]);

  // Keep saved bindings reachable for pausing even when the upstream rule is gone.
  const entries = groups.flatMap(group => {
    const {resource} = group;
    const saved = flows.filter(f => f.resourceId === resource.id);
    const missing = saved.filter(f => !group.rules.some(r => r.uid === f.ruleUid))
      .map(f => ({uid:f.ruleUid, title:f.ruleTitle, group:'规则不可用'}));
    return [...group.rules, ...missing].map(rule => ({
      key:key(resource.id, rule.uid), group, rule, available:!missing.includes(rule),
      flow:saved.find(f => f.ruleUid === rule.uid),
    }));
  });
  const current = entries.find(e => e.key === selection) ??
    (initialResourceId ? entries.find(e => e.group.resource.id === initialResourceId) : entries[0]);
  const {flow, rule, group, available} = current ?? {};
  const binding = current?.key ?? '';
  const roleId = bindings[binding] ?? flow?.roleId ?? '';
  const role = roles.find(r => r.roleId === roleId);
  const draftKey = JSON.stringify([binding, roleId]);
  const savedText = flow?.instructions[roleId] ?? '';
  const instruction = drafts[draftKey] ?? savedText;
  const modified = role && (instruction !== savedText || roleId !== flow?.roleId);
  const dirty = !!Object.keys(drafts).length;
  const locked = loading || saving || !!loadError;
  const editable = !!role && available && !locked;
  const canSave = editable && !!role.roleRevision && !!instruction.trim();
  const source = group?.source;
  const status = flow?.blocker ? '待核对' : flow?.enabled ? '已启用' : flow ? '已保存' : '未配置';
  const hint = loading ? '正在读取告警规则…' : !grafanas.length ? '请先在当前项目添加 Grafana 资源。' :
    !rule ? '暂无可用告警规则' : !available ? '规则不可用，请核对 Grafana 连接。' :
    !roles.length ? '请先在当前项目创建专员。' : !role ? '点击画布上的专员节点，选择负责处理告警的专员。' :
    '告警触发后，专员会查询此 Grafana 并在专员频道回复。仅允许只读查询。';

  async function update(action: 'save' | 'enable' | 'pause') {
    if (locked || !group || !rule || (action !== 'pause' && !canSave)) return;
    const input = {resourceId:group.resource.id, ruleUid:rule.uid, expectedRevision:flow?.revision ?? 0};
    setSaving(true);
    setError('');
    try {
      const next = await api.updateEventFlow(project.id, action === 'pause' ? {...input, action} : {
        ...input, action, instruction, roleId, roleRevision:role!.roleRevision!,
        resourceRevision:group.resource.configurationRevision ?? 1, sourceRevision:source?.revision,
      });
      setFlows(values => [...values.filter(f => f !== flow), next]);
      if (action !== 'pause') {
        setDrafts(({[draftKey]:_, ...rest}) => rest);
        setBindings(({[binding]:_, ...rest}) => rest);
      }
    } catch (e) {
      setError(readableError(e));
    } finally {
      setSaving(false);
    }
  }

  const save = !flow?.enabled && <button type="button" className="ui-wf-btn ui-wf-publish"
    disabled={!canSave || !modified} onClick={() => void update('save')}>保存草稿</button>;
  function cancelLeaving() {
    destination.current = undefined;
    setLeaving(false);
  }
  return <WorkbenchModalDialog className="grafana-flow-dialog" labelledBy={title} busy={saving}
    beforeClose={() => {
      if (!dirty) return true;
      if (leaving) cancelLeaving();
      else setLeaving(true);
      return false;
    }}
    returnFocus={returnFocus} onClose={() => onClose(destination.current)}>
    {requestClose => {
      function leave(resourceId?: string) {
        destination.current = resourceId;
        requestClose();
      }
      return <>
        <div className="wf-editor" inert={leaving}>
        <WorkflowBuilderScreen loading={loading || saving} onRefresh={() => setReload(value => value + 1)}
          sheet={sheet} onSheet={setSheet} selected={role ? 'agent' : 'trigger'}
          header={<>
            <div className="ui-wf-path">
              <span className="ui-wf-crumb wf-project"><Glyph name="folder" size={14}/><span className="ui-wf-crumb__text">{project.name}</span></span>
              <i className="wf-project">/</i>
              <span id={title} className="ui-wf-crumb wf-title"><Glyph name="network" size={14}/>事件流</span>
              <span className="wf-state" role="status">{saving ? '保存中…' : modified ? '未保存' : status}</span>
            </div>
            {save}
            <button type="button" className="ui-wf-btn wf-close" disabled={saving} aria-label="关闭事件流" onClick={() => leave()}><Glyph name="close" size={16}/></button>
          </>}
          palette={<div className="ui-wf-pal__groups" aria-busy={loading}>
            {(loadError || !groups.length) && <p className="ui-wf-pal__none">{loadError || hint}</p>}
            {groups.map(({resource, error:readError}) => {
              const items = entries.filter(e => e.group.resource.id === resource.id);
              return <section className="ui-wf-pal__group" key={resource.id}>
                <h3 className="ui-wf-pal__head" title={resource.name}><Glyph name="grafana" size={14}/>
                  <b className="ui-wf-pal__label">{resource.name}</b><span>{items.length}</span>
                </h3>
                {items.map(item => <button key={item.key} type="button" className="ui-wf-pal__item"
                  title={[item.rule.title, item.rule.group, item.rule.uid].filter(Boolean).join(' · ')}
                  disabled={saving} aria-pressed={binding === item.key}
                  onClick={() => {setSelection(item.key); setError(''); setSheet(undefined);}}>
                  <span className="ui-wf-pal__icon"><Glyph name={item.available ? 'circleAlert' : 'alert'} size={15}/></span>
                  <span className="ui-wf-pal__text">
                    <span className="ui-wf-pal__label">{item.rule.title}</span>
                    <span className="ui-wf-pal__desc">{item.rule.group || item.rule.uid}</span>
                  </span>
                  {item.flow?.enabled && <span className="wf-dot" data-blocked={!!item.flow.blocker || undefined}
                    aria-label={item.flow.blocker ? '待核对' : '已启用'}/>}
                </button>)}
                {(readError || !items.length) && <p className="ui-wf-pal__none">{readError || '暂无告警规则'}</p>}
              </section>;
            })}
          </div>}
          trigger={<NodeCard kind="trigger" icon={<Glyph name="grafana" size={16}/>} title={rule?.title ?? '选择告警规则'}
            status={rule ? 'Grafana' : '待选择'} detail={group ? '收到告警时触发 · ' + group.resource.name : 'Grafana'} mono={rule ? [rule.group, rule.uid].filter(Boolean).join(' / ') : hint}/>}
          agent={<AppSelect label="绑定专员" value={role?.roleId ?? ''} disabled={locked || !available || !roles.length}
            onChange={event => {
              setBindings({...bindings, [binding]:event.target.value});
              setError('');
              setSheet('settings');
            }}
            renderValue={<NodeCard kind="agent" icon={role ? avatar(role, 22) : <Glyph name="brain" size={16}/>}
              title={role?.roleName ?? '选择专员'} status={role ? '更换专员' : '待绑定'}
              detail={role?.duties || (role ? '负责处理此告警' : roles.length ? '点击选择项目专员' : '暂无可用专员')}
              mono={instruction || '用自然语言描述要做的事'}/>}
            renderOption={option => {
              const person = roles.find(r => r.roleId === option.value);
              return <span className="wf-option">{person && avatar(person, 20)}{option.label}</span>;
            }}>
            {roles.map(person => <option key={person.roleId} value={person.roleId}>{person.roleName}</option>)}
          </AppSelect>}
          settings={<>
            <div className="ui-wf-set__head">
              <span className="ui-wf-node__tile">{role ? avatar(role, 24) : <Glyph name="brain" size={16}/>}</span>
              <div className="ui-wf-set__title"><b>{role?.roleName ?? '专员任务'}</b><small>{rule?.title ?? '等待选择告警规则'}</small></div>
            </div>
            <div className="ui-wf-set__body">
              <p className="ui-wf-set__about">{hint}</p>
              <label className="wf-instruction">
                <span>要做的事<small>{instruction.length} / 2000</small></span>
                <textarea disabled={!editable} rows={7} maxLength={2000} value={instruction}
                  placeholder="例如，检查告警前后 15 分钟的 CPU 和请求延迟，列出异常实例、可能原因和排查建议。"
                  onChange={event => {
                    const next = {...drafts, [draftKey]:event.target.value};
                    if (next[draftKey] === savedText) delete next[draftKey];
                    setDrafts(next);
                    setError('');
                  }}/>
              </label>
              {flow?.enabled && modified && <p className="wf-note">更新前仍按已启用的配置派单。</p>}
              {group && !source?.enabled && !loading && <div className="wf-note">
                启用前请在 Grafana 详情中配置 Webhook。
                <button type="button" disabled={saving} onClick={() => leave(group.resource.id)}>查看接入配置</button>
              </div>}
              {flow?.lastRun && <div className="wf-note">最近触发 · {new Date(flow.lastRun.receivedAt).toLocaleString()}<br/>
                {flow.lastRun.error || (flow.lastRun.resolved ? '告警已恢复' : flow.lastRun.taskId ? '已派单' : '等待派单')}</div>}
              {(error || loadError || flow?.blocker) && <div role="alert" className="wf-error">{error || loadError || flow?.blocker}</div>}
              <div className="wf-actions">
                {save}
                {flow?.enabled && <button type="button" className="ui-wf-btn" disabled={saving || loading}
                  onClick={() => void update('pause')}><Glyph name="pause" size={14}/>暂停</button>}
                <button type="button" className="ui-wf-btn ui-wf-btn--primary"
                  disabled={!canSave || !source?.enabled || (flow?.enabled && !modified && !flow.blocker)}
                  onClick={() => void update('enable')}>
                  {flow?.enabled ? '更新并启用' : modified ? '保存并启用' : '启用事件流'}
                </button>
              </div>
            </div>
          </>}/>
        </div>
        {leaving && <div className="ui-wf wf-confirm" role="alertdialog" aria-label="有未保存的任务">
          <div>有未保存的专员任务，确定放弃修改吗？
            <div className="wf-actions">
              <button type="button" autoFocus className="ui-wf-btn" onClick={cancelLeaving}>继续编辑</button>
              <button type="button" className="ui-wf-btn ui-wf-btn--primary" onClick={() => requestClose(true)}>放弃修改</button>
            </div>
          </div>
        </div>}
      </>;
    }}
  </WorkbenchModalDialog>;
}
