// affectUI Pro – licensed under https://www.affectui.com/license, not under this project's open-source license. Don't copy it out of this project.
// Adapted from https://www.affectui.com/components/agent-router and https://www.affectui.com/components/agent-tree.
import {useId, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import type {GroupRoutingModel, GroupRoutingNode} from './groupRoutingModel';
import {Glyph} from './Icons';
import {SuperRoleAvatar} from './SuperRoleAvatar';

const phaseLabels: Record<GroupRoutingModel['phase'], string> = {
  routing: '正在分派', working: '专员处理中', waiting: '等待处理', summarizing: '正在汇总', settled: '本轮路由',
};

const hopDuration = 380;
const lightLayers = 8;
const edgeKey = (node: GroupRoutingNode) => JSON.stringify([node.parentId ?? null, node.id]);
const curve = 'cubic-bezier(0.45, 0, 0.3, 1)';

type Flight = {stop: () => void; arrival: number};

// Agent Router's light uses overlapping dashes, longest at the bottom and brightest in the middle.
function startFlight(edge: SVGGElement, card: HTMLElement, delay: number, onFinish: () => void): Flight | undefined {
  const line = edge.querySelector('path');
  const lights = edge.querySelector('g');
  if (!line || !lights || !line.hasAttribute('d') || !line.animate) return;
  const length = line.getTotalLength();
  if (!length) return;
  const light = Math.min(44, length * 0.7);
  const animations: Animation[] = [
    line.animate([{strokeDashoffset: '1'}, {strokeDashoffset: '0'}], {
      duration: hopDuration, delay, easing: curve, fill: 'backwards',
    }),
  ];
  for (let k = 0; k < lightLayers; k++) {
    const layer = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    layer.setAttribute('d', line.getAttribute('d')!);
    const dash = light * (lightLayers - k) / lightLayers;
    layer.style.strokeDasharray = `${dash} ${length + 2 * light}`;
    lights.appendChild(layer);
    const offset = (center: number) => String(dash / 2 - center);
    animations.push(layer.animate([
      {strokeDashoffset: offset(-light / 2)}, {strokeDashoffset: offset(length + light / 2)},
    ], {duration: hopDuration, delay, easing: curve, fill: 'both'}));
  }
  const revealDelay = delay + hopDuration - 110;
  const reveal = card.animate([
    {opacity: 0, transform: 'translateY(4px)'}, {opacity: 1, transform: 'translateY(0)'},
  ], {duration: 200, delay: revealDelay, easing: 'ease-out', fill: 'backwards'});
  animations.push(reveal);
  let stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    for (const animation of animations) animation.cancel();
    lights!.replaceChildren();
  }
  reveal.onfinish = () => {stop(); onFinish();};
  return {stop, arrival: performance.now() + revealDelay};
}

// Agent Tree's connectors follow the actual card anchors. Wide first-level siblings share a bus;
// the compact layout and deeper children hang from the left edge of their own parent.
function connector(parent: DOMRect, child: DOMRect, origin: DOMRect, wide: boolean, scale: number) {
  const y1 = (parent.bottom - origin.top) / scale;
  if (wide) {
    const x1 = (parent.left + parent.width / 2 - origin.left) / scale;
    const x2 = (child.left + child.width / 2 - origin.left) / scale;
    const y2 = (child.top - origin.top) / scale;
    const middle = (y1 + y2) / 2;
    const r = Math.max(0, Math.min(7, (y2 - y1) / 4, Math.abs(x2 - x1) / 2));
    const sign = Math.sign(x2 - x1);
    return `M${x1} ${y1}V${middle-r}Q${x1} ${middle} ${x1+sign*r} ${middle}H${x2-sign*r}Q${x2} ${middle} ${x2} ${middle+r}V${y2}`;
  }
  const x1 = (parent.left - origin.left) / scale + 12;
  const x2 = (child.left - origin.left) / scale;
  const y2 = (child.top + child.height / 2 - origin.top) / scale;
  const r = Math.max(0, Math.min(7, (x2 - x1) / 2, (y2 - y1) / 2));
  return `M${x1} ${y1}V${y2-r}Q${x1} ${y2} ${x1+r} ${y2}H${x2}`;
}

export function GroupRoutingReply({model, live}: {model: GroupRoutingModel; live: boolean}) {
  return <RoutingTurn key={model.turnId} model={model} live={live}/>;
}

function RoutingTurn({model, live}: {model: GroupRoutingModel; live: boolean}) {
  const regionId = useId();
  const board = useRef<HTMLDivElement>(null);
  const rootAnchor = useRef<HTMLDivElement>(null);
  const anchors = useRef(new Map<string, HTMLDivElement>());
  const edges = useRef(new Map<string, SVGGElement>());
  const seen = useRef<Set<string> | null>(null);
  const priorLive = useRef(live);
  const flights = useRef(new Map<string, Flight>());
  const [open, setOpen] = useState(live || model.phase !== 'settled');
  const userToggled = useRef(false);
  const previousPhase = useRef({phase: model.phase, live});
  useLayoutEffect(() => {
    const previous = previousPhase.current;
    if (previous.live && previous.phase !== 'settled' && model.phase === 'settled'
        && !userToggled.current && !board.current?.contains(document.activeElement)) {
      setOpen(false);
    }
    previousPhase.current = {phase: model.phase, live};
  }, [model.phase, live]);
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const branches = new Map<string | undefined, GroupRoutingNode[]>();
  for (const node of model.nodes) {
    const siblings = branches.get(node.parentId);
    if (siblings) siblings.push(node);
    else branches.set(node.parentId, [node]);
  }
  const roots = branches.get(undefined) ?? [];
  const visible: GroupRoutingNode[] = [];
  function row(node: GroupRoutingNode): ReactNode {
    visible.push(node);
    const children = branches.get(node.id) ?? [];
    const expanded = !folded.has(node.id);
    const contents = <>
      <span className="group-routing-mark" aria-hidden="true">{node.roleId || node.avatarId
        ? <SuperRoleAvatar roleId={node.roleId} name={node.name} avatarId={node.avatarId} size={20} motion="still"/>
        : <Glyph name="lakeSpecialists" size={15}/>}</span>
      <span className="group-routing-name">{node.name}</span>
      <span className="group-routing-state" data-state={node.state}>{node.label}</span>
      {children.length > 0 && <Glyph name={expanded ? 'chevron' : 'next'} size={12}/>}
    </>;
    return <li key={node.id}>
      <div className="group-routing-anchor" ref={el => {
        if (el) anchors.current.set(node.id, el); else anchors.current.delete(node.id);
      }}>
        {children.length ? <button type="button" className="group-routing-chip" aria-expanded={expanded}
          onClick={() => {
            userToggled.current = true;
            setFolded(current => {
              const next = new Set(current);
              if (next.has(node.id)) next.delete(node.id); else next.add(node.id);
              return next;
            });
          }}>{contents}</button> : <span className="group-routing-chip">{contents}</span>}
      </div>
      {children.length > 0 && expanded && <ul className="group-routing-descendants">{children.map(row)}</ul>}
    </li>;
  }
  const tree = open ? roots.map(row) : [];
  // Streaming prose may re-render the entire transcript. Only a changed topology needs
  // new measurements or observers; card text and viewport changes go through ResizeObserver.
  const topology = JSON.stringify([model.nodes.map(edgeKey), visible.map(edgeKey)]);
  const canAnimate = live && model.phase !== 'settled';

  useLayoutEffect(() => {
    if (!board.current) return;
    const graph = board.current;
    function measure() {
      const origin = graph.getBoundingClientRect();
      const scale = graph.offsetWidth ? origin.width / graph.offsetWidth : 1;
      if (!scale) return;
      const rootList = graph.querySelector('ul');
      const wide = rootList && getComputedStyle(rootList).display === 'grid';
      for (const node of visible) {
        const child = anchors.current.get(node.id);
        const parent = node.parentId === undefined ? rootAnchor.current : anchors.current.get(node.parentId);
        const edge = edges.current.get(node.id);
        if (!child || !parent || !edge) continue;
        const d = connector(parent.getBoundingClientRect(), child.getBoundingClientRect(), origin, !!wide && node.parentId === undefined, scale);
        for (const path of edge.querySelectorAll('path')) {
          if (path.getAttribute('d') !== d) path.setAttribute('d', d);
        }
      }
    }
    measure();
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const active = flights.current;
    const eligible = canAnimate && !motion.matches && !document.hidden;
    for (const [id, flight] of active) {
      if (!eligible || !edges.current.has(id)) {flight.stop(); active.delete(id);}
    }
    const observed = seen.current;
    if (eligible && priorLive.current && observed) {
      const counts = new Map<string | undefined, number>();
      const now = performance.now();
      for (const node of visible) {
        if (observed.has(edgeKey(node))) continue;
        const edge = edges.current.get(node.id);
        const card = anchors.current.get(node.id)?.firstElementChild;
        if (!edge || !(card instanceof HTMLElement)) continue;
        const sibling = counts.get(node.parentId) ?? 0;
        counts.set(node.parentId, sibling + 1);
        const parentArrival = node.parentId === undefined ? now : active.get(node.parentId)?.arrival ?? now;
        const delay = Math.min(800, Math.max(0, parentArrival - now) + Math.min(sibling, 3) * 50);
        active.get(node.id)?.stop();
        const flight = startFlight(edge, card, delay, () => active.delete(node.id));
        if (flight) active.set(node.id, flight);
      }
    }
    const observedIds = seen.current ?? new Set<string>();
    for (const node of model.nodes) observedIds.add(edgeKey(node));
    seen.current = observedIds;
    priorLive.current = live;
    const observer = new ResizeObserver(measure);
    observer.observe(graph);
    for (const el of anchors.current.values()) observer.observe(el);
    if (rootAnchor.current) observer.observe(rootAnchor.current);
    function stopMotion() {
      if (!motion.matches && !document.hidden) return;
      for (const flight of active.values()) flight.stop();
      active.clear();
    }
    motion.addEventListener('change', stopMotion);
    document.addEventListener('visibilitychange', stopMotion);
    return () => {
      observer.disconnect();
      motion.removeEventListener('change', stopMotion);
      document.removeEventListener('visibilitychange', stopMotion);
    };
  }, [topology, live, canAnimate]);

  useLayoutEffect(() => {
    const active = flights.current;
    return () => {
      for (const flight of active.values()) flight.stop();
      active.clear();
    };
  }, []);

  const rootContent = <>
    <span className="group-routing-mark" data-router="" data-routing={live && model.phase === 'routing' || undefined} aria-hidden="true"><Glyph name="lakeNetwork" size={16}/></span>
    <span className="group-routing-name">Super-agent</span>
    <span className="group-routing-phase">{phaseLabels[model.phase]}</span>
    {roots.length > 0 && <Glyph name={open ? 'chevron' : 'next'} size={12}/>}
  </>;
  return <section className="group-routing-reply" data-phase={model.phase} data-live={live || undefined} aria-label="群组回答路由">
    <div className="group-routing-board" ref={board}>
      <div className="group-routing-anchor group-routing-root" ref={rootAnchor}>
        {roots.length ? <button type="button" className="group-routing-chip" aria-expanded={open}
          aria-controls={regionId} onClick={() => {userToggled.current = true; setOpen(current => !current);}}>{rootContent}</button>
          : <span className="group-routing-chip">{rootContent}</span>}
      </div>
      <ul id={regionId} className="group-routing-roots" hidden={!open || !roots.length} data-columns={roots.length > 0 && roots.length <= 3 ? roots.length : undefined}>{tree}</ul>
      <svg className="group-routing-links" aria-hidden="true">{visible.map(node =>
        <g key={node.id} ref={el => {if (el) edges.current.set(node.id, el); else edges.current.delete(node.id);}}>
          <path className="group-routing-link" pathLength={1}/><g className="group-routing-light"/>
        </g>)}</svg>
    </div>
    {live && <span className="visually-hidden" role="status">{phaseLabels[model.phase]}{model.nodes.length ? `，${model.nodes.length} 位专员参与` : ''}</span>}
  </section>;
}
