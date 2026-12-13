import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Badge} from './components/ui/badge-clean';
import {RunningTaskRing} from './components/ui/running-now-clean';
import {LakeRunningNowEmbedded} from './LakeRunningNow';
import type {DutyRailEntry} from './dutyRailModel';

export function dutyRailSummary(entries: DutyRailEntry[]) {
  const unread = entries.filter(entry => entry.unread).length;
  const running = entries.length - unread;
  return {unread, label: [unread && unread + ' 份值守报告未读', running && running + ' 项排查中'].filter(Boolean).join(' · ')};
}

export function DutyRailMark({entries}: {entries: DutyRailEntry[]}) {
  const {unread} = dutyRailSummary(entries);
  return <span className="duty-rail-mark" aria-hidden="true">
    {unread ? <Badge count={unread} max={9} tone="warning"/> :
      <span className="ui-rnc"><RunningTaskRing task={entries[0].task}/></span>}
  </span>;
}

type PreviewProps = {
  entries: DutyRailEntry[]; name: string; target: HTMLButtonElement; focus: boolean;
  onClose: () => void; onOpen: (entry: DutyRailEntry) => void;
};

export function DutyRailPreview({entries, name, target, focus, onClose, onOpen}: PreviewProps) {
  const panel = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(focus);
  useEffect(() => {
    if (focus) return;
    const timer = window.setTimeout(() => setReady(true), 190);
    return () => window.clearTimeout(timer);
  }, [focus]);
  const visible = ready || focus;
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    let timer: number | undefined;
    const keep = () => window.clearTimeout(timer);
    const leave = () => {
      keep();
      timer = window.setTimeout(() => {
        if (!node.contains(document.activeElement) && !node.matches(':hover') &&
          !target.matches(':hover, :focus-visible')) onClose();
      }, 200);
    };
    const place = () => {
      const rect = target.getBoundingClientRect();
      const roster = target.closest('.sidebar-specialist-roster')?.getBoundingClientRect();
      if (!roster || !target.isConnected || rect.bottom <= roster.top || rect.top >= roster.bottom ||
          rect.right <= 0 || target.closest('[inert]')) return onClose();
      node.style.left = Math.max(6, Math.min(rect.right + 10, window.innerWidth - node.offsetWidth - 8)) + 'px';
      node.style.top = Math.max(8, Math.min(rect.top - 8, window.innerHeight - node.offsetHeight - 8)) + 'px';
    };
    const outside = (e: Event) => {
      if (e.target instanceof Node && !node.contains(e.target) && !target.contains(e.target)) onClose();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (node.contains(document.activeElement)) target.focus({preventScroll:true});
      onClose();
    };
    const ac = new AbortController();
    const opts = {signal:ac.signal};
    const resize = new ResizeObserver(place);
    resize.observe(node);
    place();
    for (const element of [target,node]) {
      element.addEventListener('pointerenter', keep, opts);
      element.addEventListener('pointerleave', leave, opts);
      element.addEventListener('focusin', keep, opts);
      element.addEventListener('focusout', leave, opts);
    }
    document.addEventListener('pointerdown', outside, {...opts,capture:true});
    document.addEventListener('focusin', outside, opts);
    document.addEventListener('keydown', escape, opts);
    document.addEventListener('visibilitychange', onClose, opts);
    window.addEventListener('scroll', outside, {...opts,capture:true});
    window.addEventListener('resize', place, opts);
    window.addEventListener('blur', onClose, opts);
    if (focus) node.querySelector('button')?.focus({preventScroll:true});
    return () => { keep(); ac.abort(); resize.disconnect(); };
  }, [target, focus, onClose]);
  const tasks = entries.map(({task, group, item}) => {
    const destination = group && item.notifiedAt ? group.title : '任务详情';
    return task.state === 'done' ? {...task,doneLabel:task.step+' · '+destination} :
      {...task,step:task.step+' · '+destination};
  });
  return createPortal(
    <div ref={panel} className="duty-rail-preview" role="dialog" aria-label={name+'的值守动态'} hidden={!visible}>
      <header><strong>{name}</strong><span>{dutyRailSummary(entries).label}</span></header>
      <LakeRunningNowEmbedded tasks={tasks} onOpenTask={id => {
        const entry = entries.find(row => row.task.id === id);
        onClose();
        if (entry) onOpen(entry);
      }}/>
    </div>, document.body);
}
