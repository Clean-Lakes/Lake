import {useState} from 'react';
import type {Resource} from '../../shared/contracts';
import {AppSelect} from './AppSelect';
import {Glyph, ResourceIcon} from './Icons';
import {resourceOptions, supportsEventFlows} from './grafanaEventEditor';
import {resourceTypeLabel} from './serviceResourceModel';

export function EventFlowResourceSelect({resources, value, disabled, onChange}: {
  resources: Resource[];
  value: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const selected = resources.find(r => r.id === value);
  const visible = new Map(resourceOptions(resources, query).map(r => [r.id, r]));
  return <AppSelect label="选择资源" title={selected?.name ?? '选择资源'} disabled={disabled}
    value={selected?.id ?? ''} renderValue={selected?.name ?? '选择资源'}
    icon={selected ? <ResourceIcon kind={selected.kind} size={18}/> : <Glyph name="layers" size={17}/>}
    popupClassName="wf-resource-popup" popupMinWidth={304} popupMaxHeight={370}
    onChange={e => onChange(e.target.value)} onOpenChange={open => {if (!open) setQuery('');}}
    emptyMessage={query ? '没有匹配的资源' : '项目中还没有资源'}
    popupHeader={({listId, activeId}) => <label className="wf-resource-search">
      <Glyph name="search" size={15}/>
      <input type="search" autoFocus role="combobox" aria-label="搜索资源" placeholder="搜索资源名称或类型"
        aria-autocomplete="list" aria-expanded="true" aria-controls={listId} aria-activedescendant={activeId}
        autoComplete="off" value={query} onChange={e => setQuery(e.target.value)}/>
    </label>}
    renderOption={option => {
      const resource = visible.get(option.value)!;
      return <>
        <ResourceIcon kind={resource.kind} size={17}/>
        <span className="wf-resource-option">
          <strong dir="auto">{resource.name}</strong>
          <small>{resourceTypeLabel(resource)}</small>
        </span>
        {!supportsEventFlows(resource) && <small>暂不支持</small>}
      </>;
    }}>
    {Array.from(visible.values(), r => <option key={r.id} value={r.id}>{r.name}</option>)}
  </AppSelect>;
}
