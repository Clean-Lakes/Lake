import {useState} from 'react';
import type {GrafanaEventFlow, Project, Resource, SpecialistChannelInfo, SuperWorker} from '../../shared/contracts';
import {AppSelect} from './AppSelect';
import {Glyph} from './Icons';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import {SegmentedControl} from './components/ui/segmented-control';
import {dispatchLabel, filterFlows, flowKey, flowState, type FlowFilter} from './grafanaEventEditor';
import {GrafanaFlowHistory} from './GrafanaFlowHistory';
import './grafanaEventFlowList.css';

type Props = {
  titleId: string;
  project: Project;
  resources: Resource[];
  flows: GrafanaEventFlow[];
  roles: SpecialistChannelInfo[];
  workers: SuperWorker[];
  resourceId: string;
  onResourceChange: (resourceId: string) => void;
  loading: boolean;
  error: string;
  notice: string;
  onOpen: (flow?: GrafanaEventFlow) => void;
  onViewResource: (resourceId: string) => void;
  onOpenTask: (worker: SuperWorker) => void;
  onRefresh: () => void;
  onClose: () => void;
  onAddResource: () => void;
};

function LastRun({run}: {run: GrafanaEventFlow['lastRun']}) {
  if (!run) return <span className="wf-list-last">尚未触发</span>;
  const date = new Date(run.receivedAt);
  const label = run.resolved && !run.error ? '已恢复' : dispatchLabel(run);
  return <span className="wf-list-last" title={run.error || date.toLocaleString()}>
    <time dateTime={run.receivedAt}>{date.toLocaleString('zh-CN', {
      month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false,
    })}</time>
    <small>{label}</small>
  </span>;
}

function EmptyDiagram() {
  return <div className="wf-list-empty-art" aria-hidden="true">
    <span><Glyph name="layers" size={23}/></span>
    <i/><span><Glyph name="users" size={23}/></span>
    <i/><span><Glyph name="document" size={21}/></span>
  </div>;
}

function FlowColumns() {
  return <div className="wf-flow-columns" aria-hidden="true">
    <span>事件流 / 触发规则</span><span>处理专员</span><span>状态</span><span>最近触发</span><span/>
  </div>;
}

export function GrafanaEventFlowList({titleId, project, resources, flows, roles, workers, resourceId, onResourceChange,
  loading, error, notice, onOpen, onRefresh, onClose, onAddResource, onViewResource, onOpenTask}: Props) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<FlowFilter>('全部');
  const [history, setHistory] = useState('');
  const scope = resources.find(r => r.id === resourceId);
  const sources = new Map(resources.filter(r => !scope || r.id === scope.id).map(r => [r.id, r.name]));
  const people = new Map(roles.map(role => [role.roleId, role]));
  const scoped = flows.filter(f => sources.has(f.resourceId));
  const rows = filterFlows(scoped, status, query, sources, new Map(roles.map(r => [r.roleId, r.roleName])));
  const filters: FlowFilter[] = ['全部', '已启用', '草稿', '已暂停'];
  if (status === '待核对' || scoped.some(flow => flow.blocker)) filters.push('待核对');
  const hasResource = resources.length > 0;
  return <div className="ui-wf wf-list">
    <header className="ui-wf-top">
      <div className="ui-wf-path">
        <Glyph name="workflow" size={19}/><strong id={titleId}>事件流</strong>
        <span className="wf-project" title={project.name}>{project.name}</span>
      </div>
      {notice && <span className="wf-list-notice" role="status"><Glyph name="check" size={14}/>{notice}</span>}
      <button type="button" className="ui-wf-btn ui-wf-btn--primary wf-create" onClick={() => onOpen()}
        disabled={loading || !!error}>
        <Glyph name="plus" size={15}/>创建事件流
      </button>
      <span className="wf-divider"/>
      <button type="button" className="wf-icon wf-close" aria-label="关闭事件流" title="关闭事件流" onClick={onClose}>
        <Glyph name="close" size={18}/>
      </button>
    </header>
    {hasResource && !error && <div className="wf-list-toolbar">
      <SegmentedControl<FlowFilter> aria-label="事件流状态" variant="underline" size="md" inlineStyles={false}
        value={status} onChange={setStatus} options={filters.map(value => ({
          value, label:value, count:value === '全部' ? scoped.length : scoped.filter(flow => flowState(flow) === value).length,
        }))}/>
      <div className="wf-list-tools">
        {resources.length > 1 && <AppSelect label="筛选资源" value={scope?.id ?? ''}
          onChange={e => onResourceChange(e.target.value)}>
          <option value="">全部资源</option>
          {resources.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </AppSelect>}
        <div className="wf-search">
          <Glyph name="search" size={14}/>
          <input type="search" aria-label="搜索事件流" placeholder="搜索名称、规则或专员" value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {if (e.key === 'Escape' && query) {e.preventDefault(); setQuery('');}}}/>
          {query && <button type="button" className="wf-icon" aria-label="清空搜索" onClick={() => setQuery('')}>
            <Glyph name="close" size={13}/></button>}
        </div>
        <button type="button" className="wf-icon" aria-label="刷新事件流" title="刷新事件流"
          disabled={loading} onClick={onRefresh}><Glyph name="refresh" size={15}/></button>
      </div>
    </div>}
    {hasResource && !error && !rows.length && <FlowColumns/>}
    {error ? <div className="wf-list-empty" role="alert">
      <Glyph name="alert" size={24}/><h2>无法读取事件流</h2><p>{error}</p>
      <button type="button" className="ui-wf-btn" onClick={onRefresh}>重新加载</button>
    </div> : loading ? <div className="wf-list-empty" role="status"><Glyph name="loader" size={20}/>正在读取事件流…</div>
    : !scoped.length ? <div className="wf-list-empty">
      <EmptyDiagram/>
      <h2>{scope ? '此资源还没有事件流' : '还没有事件流'}</h2>
      <p>{hasResource ? '选择资源和触发规则，指定处理专员，再写下要做的事。' :
        '先给当前项目添加 Grafana 资源，再选择告警规则和处理专员。'}</p>
      <button type="button" className="ui-wf-btn wf-list-start" onClick={() => hasResource ? onOpen() : onAddResource()}>
        <Glyph name={hasResource ? 'layers' : 'grafana'} size={16}/>
        <span>{hasResource ? '选择资源' : '添加 Grafana'}</span>
        <Glyph name="arrow" size={14}/>
      </button>
    </div> : !rows.length ? <div className="wf-list-empty" role="status">
      <Glyph name="search" size={22}/><h2>没有匹配的事件流</h2>
      <button type="button" className="ui-wf-btn" onClick={() => {setStatus('全部'); setQuery('');}}>清空筛选</button>
    </div> : <section className="wf-flow-rows" aria-label="事件流列表">
      <FlowColumns/>
      {rows.map(flow => {
        const role = people.get(flow.roleId);
        const name = flow.name || flow.ruleTitle;
        const state = flowState(flow);
        const source = sources.get(flow.resourceId);
        const context = [source, flow.name && flow.name !== flow.ruleTitle ? flow.ruleTitle : flow.instructions[flow.roleId]].filter(Boolean).join(' · ');
        const key = flowKey(flow.resourceId, flow.ruleUid);
        const expanded = history === key;
        return <div key={key}>
          <div className="wf-flow-row" data-expanded={expanded || undefined}>
            <span className="wf-list-title">
              <span className="ui-wf-node__tile"><Glyph name="grafana" size={19}/></span>
              <span><strong dir="auto" title={name}>{name}</strong><small title={context}>{context}</small></span>
            </span>
            <span className="wf-list-role">
              {role && <SuperRoleAvatar roleId={role.roleId} name={role.roleName} avatarId={role.avatarId} size={21}/>}
              <span>{role?.roleName ?? '原专员不可用'}</span>
            </span>
            <span className="wf-state" data-state={state} title={flow.blocker}>{state}</span>
            <LastRun run={flow.lastRun}/>
            <div className="wf-flow-actions">
              <button type="button" className="wf-history-toggle" aria-expanded={expanded}
                aria-label={'触发记录 · ' + name} onClick={() => setHistory(expanded ? '' : key)}>
                触发记录<Glyph name="chevron" size={13}/>
              </button>
              <button type="button" className="wf-list-edit" aria-label={'编辑 · ' + name}
                onClick={() => onOpen(flow)}>编辑<Glyph name="next" size={14}/></button>
            </div>
          </div>
          {expanded && <GrafanaFlowHistory projectId={project.id} flow={flow} workers={workers}
            onViewResource={onViewResource} onOpenTask={onOpenTask}/>}
        </div>;
      })}
    </section>}
  </div>;
}
