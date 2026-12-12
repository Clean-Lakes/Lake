/*
 * Workflow Builder from affectUI Pro, adapted for Lake. See THIRD_PARTY_NOTICES.md.
 * The two node types and their connection are fixed by the event binding.
 */
import {useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {Glyph} from '../Icons';
import './workflow-builder.css';

type Point = {x: number; y: number};
const nodeWidth = 272;
const nodeHeight = 110;
const spacing = 162;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(n, min));

function curve(x1: number, y1: number, x2: number, y2: number) {
  const d = Math.max(28, Math.abs(y2 - y1) / 2);
  return `M${x1} ${y1} C${x1} ${y1 + d} ${x2} ${y2 - d} ${x2} ${y2}`;
}

export function NodeCard({kind, icon, title, status, detail, mono}: {
  kind: 'trigger' | 'agent'; icon: ReactNode; title: string; status: string; detail: string; mono: string;
}) {
  return <>
    <span className="ui-wf-node__kind" aria-hidden="true">{kind === 'trigger' ? '触发' : '专员'}</span>
    <span className="ui-wf-node__head">
      <span className="ui-wf-node__tile" aria-hidden="true">{icon}</span>
      <b title={title} dir="auto">{title}</b>
      <span className="ui-wf-node__chip">{status}</span>
    </span>
    <span className="ui-wf-node__line" title={detail} dir="auto">{detail}</span>
    <span className="ui-wf-node__well"><code className="ui-wf-node__mono" title={mono}>{mono}</code></span>
    {kind === 'agent'
      ? <span className="ui-wf-port ui-wf-port--in" aria-hidden="true"/>
      : <span className="ui-wf-out" style={{left:nodeWidth / 2}}><span className="ui-wf-port" aria-hidden="true"/></span>}
  </>;
}

function moveSelection(event: KeyboardEvent<HTMLDivElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const list = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.ui-wf-pal__item:not(:disabled)')];
  const at = list.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? list.length - 1 :
    clamp(at + (event.key === 'ArrowDown' ? 1 : -1), 0, list.length - 1);
  event.preventDefault();
  list[next]?.focus();
}

type Sheet = 'palette' | 'settings';
type BuilderProps = {
  header: ReactNode; palette: ReactNode; trigger: ReactNode; agent: ReactNode; settings: ReactNode;
  selected: 'trigger' | 'agent'; sheet?: Sheet; onSheet: (sheet?: Sheet) => void;
  onRefresh: () => void; loading: boolean;
};

export function WorkflowBuilderScreen({header, palette, trigger, agent, settings, selected, sheet, onSheet, onRefresh, loading}: BuilderProps) {
  const area = useRef<HTMLDivElement>(null);
  const palettePanel = useRef<HTMLElement>(null);
  const settingsPanel = useRef<HTMLElement>(null);
  const triggerButton = useRef<HTMLButtonElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const previousSheet = useRef<Sheet | undefined>(undefined);
  const [size, setSize] = useState({width:0, height:0});
  const [offset, setOffset] = useState<Point>({x:0, y:0});
  const [zoom, setZoom] = useState(1);
  const pan = useRef<Point | null>(null);
  const narrow = size.width < 875;
  const open = narrow ? sheet : undefined;
  const width = narrow ? size.width : size.width - 226 - 330;
  const fit = Math.max(0.35, Math.min(1, (width - 16) / nodeWidth, (size.height - 144) / (nodeHeight + spacing)));
  const scale = fit * zoom;
  const x = (narrow ? 0 : 226) + (width - nodeWidth * scale) / 2 + offset.x;
  const y = (size.height - (nodeHeight + spacing) * scale) / 2 + 10 + offset.y;

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setSize({width:entry.contentRect.width, height:entry.contentRect.height});
    });
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!narrow && sheet) onSheet();
    if (open === 'palette') {
      const panel = palettePanel.current;
      (panel?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? panel?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus();
    } else if (open === 'settings') {
      const panel = settingsPanel.current;
      (panel?.querySelector<HTMLElement>('textarea:enabled') ?? panel?.querySelector<HTMLElement>('button'))?.focus();
    } else if (narrow && previousSheet.current) {
      // Return focus after React removes inert from the canvas and toolbar.
      (previousSheet.current === 'palette' ? triggerButton : settingsButton).current?.focus();
    }
    previousSheet.current = open;
  }, [narrow, open, sheet, onSheet]);

  function closeSheet() {
    onSheet();
  }
  function fitView() {
    setOffset({x:0, y:0});
    setZoom(1);
  }
  function adjustZoom(delta: number) {
    setZoom(value => clamp(Math.round((value + delta) * 10) / 10, 0.6, 1.6));
  }
  return <div className="ui-wf" data-narrow={narrow || undefined} onKeyDown={event => {
    if (event.key === 'Escape' && open && !event.defaultPrevented) {
      event.preventDefault();
      closeSheet();
    }
  }}>
    <div className="ui-wf__area" ref={area} data-palette={!narrow || undefined} data-settings={!narrow || undefined}>
      <div className="ui-wf-top" inert={!!open}>{header}</div>
      {open && <div className="ui-wf-scrim" onClick={closeSheet}/>}
      {(!narrow || sheet === 'palette') &&
        <aside ref={palettePanel} className="ui-wf-pal" data-sheet={narrow || undefined} aria-label="Grafana 告警规则">
          <header className="ui-wf-pal__top">
            <span>Grafana 告警规则</span>
            <button type="button" className="ui-wf-tb__btn" disabled={loading} aria-label="刷新告警规则" title="刷新告警规则" onClick={onRefresh}>
              <Glyph name={loading ? 'loader' : 'refresh'} size={14}/>
            </button>
            {narrow && <button type="button" className="ui-wf-tb__btn" aria-label="关闭告警规则" onClick={closeSheet}><Glyph name="close" size={14}/></button>}
          </header>
          <div className="ui-wf-pal__scroll" onKeyDown={moveSelection}>{palette}</div>
        </aside>}
      <div className="ui-wf-vp" role="group" aria-label="事件流画布" inert={!!open}
        style={{backgroundPosition:`${x}px ${y}px`, backgroundSize:`${20 * scale}px ${20 * scale}px`}}
        onPointerDown={event => {
          if (event.target !== event.currentTarget || event.button !== 0) return;
          pan.current = {x:event.clientX - offset.x, y:event.clientY - offset.y};
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          if (pan.current && event.currentTarget.hasPointerCapture(event.pointerId))
            setOffset({x:event.clientX - pan.current.x, y:event.clientY - pan.current.y});
        }}
        onLostPointerCapture={() => { pan.current = null; }}>
        <div className="ui-wf-world" style={{transform:`translate(${x}px,${y}px) scale(${scale})`}}>
          <svg className="ui-wf-edges" aria-hidden="true">
            <path className="ui-wf-edge" d={curve(nodeWidth / 2, nodeHeight, nodeWidth / 2, spacing)}/>
          </svg>
          <button type="button" ref={triggerButton} className="ui-wf-node" data-kind="trigger"
            data-selected={selected === 'trigger' || undefined}
            onClick={() => {
              if (narrow) onSheet('palette');
              else palettePanel.current?.querySelector<HTMLElement>('[aria-pressed="true"], .ui-wf-pal__item')?.focus();
            }}>{trigger}</button>
          <div className="ui-wf-node" data-kind="agent" style={{top:spacing}} data-selected={selected === 'agent' || undefined}>
            {agent}
          </div>
        </div>
      </div>
      <div className="ui-wf-tb" role="group" aria-label="画布工具" inert={!!open}>
        {narrow && <button className="ui-wf-tb__btn" type="button" aria-label="选择告警规则" onClick={() => onSheet('palette')}><Glyph name="layers" size={16}/></button>}
        <button className="ui-wf-tb__btn" type="button" aria-label="适应画布" title="适应画布" onClick={fitView}><Glyph name="expand" size={16}/></button>
        <span className="ui-wf-tb__sep"/>
        <button className="ui-wf-tb__btn" type="button" aria-label="缩小" disabled={zoom <= 0.6} onClick={() => adjustZoom(-0.1)}><Glyph name="minus" size={15}/></button>
        <button className="ui-wf-tb__zoom" type="button" aria-label="重置画布" onClick={fitView}>{Math.round(scale * 100)}%</button>
        <button className="ui-wf-tb__btn" type="button" aria-label="放大" disabled={zoom >= 1.6} onClick={() => adjustZoom(0.1)}><Glyph name="plus" size={15}/></button>
        {narrow && <button type="button" ref={settingsButton} className="ui-wf-btn wf-edit" aria-label="编辑专员任务" onClick={() => onSheet('settings')}><Glyph name="edit" size={14}/>任务</button>}
      </div>
      {(!narrow || sheet === 'settings') && <aside className="ui-wf-set" ref={settingsPanel} aria-label="专员任务" data-sheet={narrow || undefined}>
        {narrow && <button type="button" className="ui-wf-tb__btn wf-sheet-close" aria-label="关闭专员任务" onClick={closeSheet}><Glyph name="close" size={16}/></button>}
        {settings}
      </aside>}
    </div>
  </div>;
}
