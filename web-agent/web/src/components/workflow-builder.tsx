/*
 * Lake's adaptation of affectUI Pro Workflow Builder. See THIRD_PARTY_NOTICES.md.
 * With one fixed edge, the two nodes can fit the viewport without manual zoom.
 */
import {useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {Glyph} from '../Icons';
import './workflow-builder.css';

type BuilderProps = {
  header: ReactNode;
  palette: ReactNode;
  trigger: ReactNode;
  agent: ReactNode;
  settings: ReactNode;
  selection?: string;
  onRevealSelection: () => void;
};

function moveSelection(event: KeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const panel = event.currentTarget;
  const items = Array.from(panel.querySelectorAll<HTMLButtonElement>('.ui-wf-pal__item:enabled'));
  const at = items.indexOf(document.activeElement as HTMLButtonElement);
  if (!items.length) return;
  if (at === -1) {
    if (event.key !== 'ArrowDown' || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    items[0].focus();
    return;
  }
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
    at + (event.key === 'ArrowDown' ? 1 : -1);
  event.preventDefault();
  items[index]?.focus();
}

function Connection() {
  return <div className="ui-wf-edge" aria-hidden="true">
    <svg viewBox="0 0 56 20" preserveAspectRatio="none">
      <path d="M 3 10 H 53 M 48 5 L 53 10 L 48 15"/>
      <circle cx="3" cy="10" r="3"/>
    </svg>
  </div>;
}

export function WorkflowBuilderScreen({header, palette, trigger, agent, settings, selection, onRevealSelection}: BuilderProps) {
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const triggerButton = useRef<HTMLButtonElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [open, setOpen] = useState(false);
  const drawer = narrow && open;
  const restore = useRef<HTMLElement | null>(null);

  function firstField() {
    return panel.current?.querySelector<HTMLElement>('input[type="search"]') ??
      panel.current?.querySelector<HTMLElement>('.app-select-trigger');
  }

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const compact = entry.contentRect.width < 800;
      setNarrow(compact);
      if (!compact) setOpen(false);
    });
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (drawer) firstField()?.focus();
    else if (restore.current) {
      (restore.current.isConnected ? restore.current : triggerButton.current)?.focus();
      restore.current = null;
    }
  }, [drawer]);

  useLayoutEffect(() => {
    panel.current?.querySelector('[aria-pressed="true"].ui-wf-pal__item')?.scrollIntoView({block:'nearest'});
  }, [selection, drawer]);

  function showPalette(button: HTMLElement) {
    const selected = () => panel.current?.querySelector<HTMLElement>('.ui-wf-pal__item[aria-pressed="true"]');
    if (selection && !selected()) onRevealSelection();
    if (narrow) {
      restore.current = button;
      setOpen(true);
    } else {
      requestAnimationFrame(() => {
        (selected() ?? firstField())?.focus();
      });
    }
  }

  return <div ref={root} className="ui-wf" data-narrow={narrow || undefined}
    onKeyDown={event => {
      if (drawer && event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        setOpen(false);
      }
    }}>
    <header className="ui-wf-top" inert={drawer}>
      {narrow && <button type="button" className="wf-icon" aria-label="选择资源和规则" title="选择资源和规则"
        onClick={event => showPalette(event.currentTarget)}><Glyph name="panel" size={17}/></button>}
      {header}
    </header>
    <div className="ui-wf__area">
      {drawer && <div className="ui-wf-scrim" onClick={() => setOpen(false)}/>}
      <aside ref={panel} className="ui-wf-pal" data-open={drawer || undefined} aria-label="选择资源和规则"
        onKeyDown={moveSelection}
        onClick={event => {
          if (drawer && (event.target as Element).closest('.ui-wf-pal__item[aria-pressed]')) setOpen(false);
        }}>
        {drawer && <button className="wf-icon wf-drawer-close" type="button" aria-label="关闭资源和规则"
          onClick={() => setOpen(false)}><Glyph name="close" size={16}/></button>}
        {palette}
      </aside>
      <div className="ui-wf-editor" inert={drawer}>
        <section className="ui-wf-vp" aria-label="事件流画布">
          <div className="ui-wf-world">
            <button className="ui-wf-node" type="button" data-kind="trigger" ref={triggerButton}
              title="选择资源和规则" onClick={event => showPalette(event.currentTarget)}>
              {trigger}
            </button>
            <Connection/>
            <div className="ui-wf-node" data-kind="agent">{agent}</div>
          </div>
        </section>
        <aside className="ui-wf-set" aria-label="专员任务">{settings}</aside>
      </div>
    </div>
  </div>;
}
