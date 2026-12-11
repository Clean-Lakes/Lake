// Agent Router – Clean from affectUI Pro. Subject to https://www.affectui.com/license.
// components/ui/agent-router-clean.tsx
"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";

/*
 * Agent Router (Clean) – a router agent sorting incoming requests to the agents that handle them, in a single
 * self-contained file. Built from Agent Crew's parts: the same small white cards, its soft blue connectors with hollow
 * dots, its light along a connector and the Gradient Floor that lights up the card it reaches.
 * Requests come in on the left – mail, chat, tickets – each a card with its channel, subject, sender and a line of it.
 * The router sits in the middle: when it picks one up, a light runs along its connector into the router, which reads it
 * and settles on an agent with a confidence; then the light runs on to that agent, whose card lights up in its color.
 * Unsure, it hands the request to a person instead. A click on a request opens why it went where it went, with every
 * agent's score – and, when you allow it, a way to send it elsewhere. A click on an agent keeps its requests clear and
 * fades the rest.
 * Clean style: white cards on your own background.
 * The styles are injected below, so no extra files are needed.
 */

export type RouterStatus = "active" | "idle" | "waiting" | "paused" | "done" | "failed";

export type RouterAgent = {
  id: string;
  name: string;
  /** The model – or what it is, "人工" for a person */
  model?: string;
  status?: RouterStatus;
  statusLabel?: string;
  /** What it does right now – one line, shimmering while it works */
  activity?: string;
  /** How busy it is, 0–1 – a thin bar in its color */
  load?: number;
  /** Unit shown with load when it measures recorded outcomes */
  loadLabel?: string;
  /** How many requests wait for it – shown by the bar ("3 in queue") */
  queue?: number;
  /** A person, not an agent: drawn with the full square in ink, and escalations go here */
  human?: boolean;
  /** Its color – one of the palette by default */
  color?: string;
  /** A small mark instead of its pixel mark */
  logo?: ReactNode;
  /** The model maker's logo – it sits before the model's name */
  modelLogo?: ReactNode;
};

export type RequestStatus = "new" | "routing" | "routed" | "escalated" | "done";

export type RouterRequest = {
  id: string;
  title: string;
  /** Who sent it */
  from?: string;
  /** Where it came in – picks its icon */
  channel?: "email" | "chat" | "ticket" | "call" | "slack" | (string & {});
  /** Your own icon instead of the channel's */
  icon?: ReactNode;
  /** A line of it */
  preview?: string;
  status: RequestStatus;
  /** The agent it went to */
  to?: string;
  /** How sure the router is, 0–1 */
  confidence?: number;
  /** Every agent's score, 0–1 – shown when the request is open */
  scores?: Record<string, number>;
  /** When it came in – its task row shows it */
  time?: string;
  /** Why it went there */
  reason?: string;
  /** Actual recipients for this dispatch, including parallel assignments */
  assignedRoleIds?: readonly string[];
  /** The work instruction included in the dispatch receipt */
  instruction?: string;
  /** Small tags on its card in the queue – a word, or a word with its own color */
  tags?: (string | { label: string; color?: string })[];
};

export type AgentRouterProps = {
  /** The router itself */
  router: RouterAgent;
  /** The agents – and people – it sends requests to */
  agents: RouterAgent[];
  /** Newest first */
  requests: RouterRequest[];
  title?: string;
  /** How many requests show on the left */
  max?: number;
  /** Send a request to another agent – with it, the open request lists every agent as a button */
  onReroute?: (request: RouterRequest, agentId: string) => void;
  onSelect?: (request: RouterRequest) => void;
  /** Show the inspected request in the input slot, with its actual recipients emphasized. */
  dispatchTrace?: { request: RouterRequest; assignments: ReadonlyMap<string, RouterRequest> };
  /** Keeps details inside a host scroll area. */
  detailBoundary?: RefObject<HTMLElement | null>;
  /**
   * "lanes" (default): the request coming in on top, the router under it, the agents side by side at the bottom, each
   * with its inbox below – as in Agent Handoff. "columns": requests, router and agents side by side.
   */
  layout?: "lanes" | "columns";
  minLaneWidth?: number;
  /** Keep dispatches in their agent lanes when the graph needs to scroll horizontally. */
  scrollLanes?: boolean;
  className?: string;
};

const STATUS: Record<RouterStatus, string> = { active: "运行中", idle: "空闲", waiting: "待人工", paused: "已暂停", done: "已完成", failed: "失败" };
const REQ: Record<RequestStatus, { label: string; icon: RouterStatus }> = {
  new: { label: "新请求", icon: "idle" },
  routing: { label: "匹配中", icon: "active" },
  routed: { label: "已派单", icon: "done" },
  escalated: { label: "待人工", icon: "waiting" },
  done: { label: "已完成", icon: "done" },
};

/** A name to show – an agent or person without one still reads as something */
const named = (a: RouterAgent) => (typeof a.name === "string" && a.name.trim()) || (a.human ? "人工" : "专员");
const pct = (v?: number) => Math.round(Math.min(1, Math.max(0, Number.isFinite(v) ? (v as number) : 0)) * 100);
const has = (v?: number) => typeof v === "number" && Number.isFinite(v);
const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Twinkle order of a pixel mark – a diagonal wave */
const WAVE = [0, 120, 240, 120, 240, 360, 240, 360, 480];
const FULL = [1, 1, 1, 1, 1, 1, 1, 1, 1];
/** Each agent's own pixel mark: a 3×3 pattern, mirrored left to right, from its id – never fewer than five squares */
const pattern = (id: string) => {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  for (let k = 0; k < 64; k++) {
    const bits = (h >> (k % 26)) & 63;
    const cells = [0, 1, 2].flatMap((r) => {
      const a = (bits >> (r * 2)) & 1;
      const b = (bits >> (r * 2 + 1)) & 1;
      return [a, b, a];
    });
    if (cells.filter(Boolean).length >= 5) return cells;
    h = (h * 1103515245 + 12345) >>> 0;
  }
  return [1, 0, 1, 0, 1, 0, 1, 0, 1];
};
/** The agents' colors, as in Agent Crew – the router is blue */
const COLORS = ["rgba(166, 81, 240, 0.85)", "rgba(20, 179, 240, 0.85)", "rgba(95, 200, 138, 0.9)", "rgba(238, 62, 158, 0.8)", "rgba(94, 106, 210, 0.85)", "rgba(20, 160, 150, 0.85)"];

/** One light per hop, this long – a longer path runs a little longer */
const HOP = 520;

/* Status glyphs: Hugeicons Free (MIT, © Hugeicons, hugeicons.com); the loader is a plain arc */
const StatusIcon = ({ status }: { status: RouterStatus }) => {
  if (status === "active")
    return (
      <svg className="ui-artrc__spin" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
        <path d="M12 3.5A8.5 8.5 0 0 1 20.5 12" stroke="currentColor" strokeLinecap="round" strokeWidth="2.5" />
      </svg>
    );
  if (status === "done")
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M5 14L8.5 17.5L19 6.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4" />
      </svg>
    );
  if (status === "failed")
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M13.9248 21H10.0752C5.44476 21 3.12955 21 2.27636 19.4939C1.42317 17.9879 2.60736 15.9914 4.97574 11.9985L6.90057 8.75333C9.17559 4.91778 10.3131 3 12 3C13.6869 3 14.8244 4.91777 17.0994 8.75332L19.0243 11.9985C21.3926 15.9914 22.5768 17.9879 21.7236 19.4939C20.8704 21 18.5552 21 13.9248 21Z" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
        <path d="M12 9V13" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.2" />
        <path d="M12 16.8V17" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.6" />
      </svg>
    );
  if (status === "paused")
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M9 6.5V17.5M15 6.5V17.5" stroke="currentColor" strokeLinecap="round" strokeWidth="2.6" />
      </svg>
    );
  if (status === "waiting")
    return (
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M22 12C22 17.5228 17.5228 22 12 22C6.47715 22 2 17.5228 2 12C2 6.47715 6.47715 2 12 2C17.5228 2 22 6.47715 22 12Z" stroke="currentColor" strokeWidth="2" />
        <path d="M12 7.5V12L14.5 14.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
      </svg>
    );
  // Idle: a dashed ring – nothing running, ready for the next one
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="2.2" strokeDasharray="3.2 3.48" strokeLinecap="round" transform="rotate(-12 12 12)" />
    </svg>
  );
};
/* Arrow: Hugeicons Free (MIT) */
const InArrow = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M5 5V10.5C5 12.433 6.567 14 8.5 14H19M19 14L15 10M19 14L15 18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
  </svg>
);
const Close = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M18 6L6 18M6 6L18 18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
  </svg>
);

/* Channels: Hugeicons Free (MIT) – mail-01, message-01, ticket-01, call-02, slack */
const CHANNELS: Record<string, string[]> = {
  email: [
    "M2 6L8.91302 9.91697C11.4616 11.361 12.5384 11.361 15.087 9.91697L22 6",
    "M2.01577 13.4756C2.08114 16.5412 2.11383 18.0739 3.24496 19.2094C4.37608 20.3448 5.95033 20.3843 9.09883 20.4634C11.0393 20.5122 12.9607 20.5122 14.9012 20.4634C18.0497 20.3843 19.6239 20.3448 20.7551 19.2094C21.8862 18.0739 21.9189 16.5412 21.9842 13.4756C22.0053 12.4899 22.0053 11.5101 21.9842 10.5244C21.9189 7.45886 21.8862 5.92609 20.7551 4.79066C19.6239 3.65523 18.0497 3.61568 14.9012 3.53657C12.9607 3.48781 11.0393 3.48781 9.09882 3.53656C5.95033 3.61566 4.37608 3.65521 3.24495 4.79065C2.11382 5.92608 2.08114 7.45885 2.01576 10.5244C1.99474 11.5101 1.99475 12.4899 2.01577 13.4756Z",
  ],
  chat: [
    "M8.5 14.5H15.5M8.5 9.5H12",
    "M14.1706 20.8905C18.3536 20.6125 21.6856 17.2332 21.9598 12.9909C22.0134 12.1607 22.0134 11.3009 21.9598 10.4707C21.6856 6.22838 18.3536 2.84913 14.1706 2.57107C12.7435 2.47621 11.2536 2.47641 9.8294 2.57107C5.64639 2.84913 2.31441 6.22838 2.04024 10.4707C1.98659 11.3009 1.98659 12.1607 2.04024 12.9909C2.1401 14.536 2.82343 15.9666 3.62791 17.1746C4.09501 18.0203 3.78674 19.0758 3.30021 19.9978C2.94941 20.6626 2.77401 20.995 2.91484 21.2351C3.05568 21.4752 3.37026 21.4829 3.99943 21.4982C5.24367 21.5285 6.08268 21.1757 6.74868 20.6846C7.1264 20.4061 7.31527 20.2668 7.44544 20.2508C7.5756 20.2348 7.83177 20.3403 8.34401 20.5513C8.8044 20.7409 9.33896 20.8579 9.8294 20.8905C11.2536 20.9852 12.7435 20.9854 14.1706 20.8905Z",
  ],
  ticket: [
    "M2.46433 9.34375C2.21579 9.34375 1.98899 9.14229 2.00041 8.87895C2.06733 7.33687 2.25481 6.33298 2.78008 5.53884C3.08228 5.08196 3.45765 4.68459 3.88923 4.36468C5.05575 3.5 6.70139 3.5 9.99266 3.5H14.0074C17.2986 3.5 18.9443 3.5 20.1108 4.36468C20.5424 4.68459 20.9177 5.08196 21.2199 5.53884C21.7452 6.33289 21.9327 7.33665 21.9996 8.87843C22.011 9.14208 21.7839 9.34375 21.5351 9.34375C20.1493 9.34375 19.0259 10.533 19.0259 12C19.0259 13.467 20.1493 14.6562 21.5351 14.6562C21.7839 14.6562 22.011 14.8579 21.9996 15.1216C21.9327 16.6634 21.7452 17.6671 21.2199 18.4612C20.9177 18.918 20.5424 19.3154 20.1108 19.6353C18.9443 20.5 17.2986 20.5 14.0074 20.5H9.99266C6.70139 20.5 5.05575 20.5 3.88923 19.6353C3.45765 19.3154 3.08228 18.918 2.78008 18.4612C2.25481 17.667 2.06733 16.6631 2.00041 15.1211C1.98899 14.8577 2.21579 14.6562 2.46433 14.6562C3.85012 14.6562 4.97352 13.467 4.97352 12C4.97352 10.533 3.85012 9.34375 2.46433 9.34375Z",
    "M9 3.5L9 20.5",
  ],
  call: [
    "M9.1585 5.71217L8.75584 4.80619C8.49256 4.21382 8.36092 3.91762 8.16405 3.69095C7.91732 3.40688 7.59571 3.19788 7.23592 3.08779C6.94883 2.99994 6.6247 2.99994 5.97645 2.99994C5.02815 2.99994 4.554 2.99994 4.15597 3.18223C3.68711 3.39696 3.26368 3.86322 3.09497 4.35054C2.95175 4.76423 2.99278 5.18937 3.07482 6.03964C3.94815 15.0901 8.91006 20.052 17.9605 20.9254C18.8108 21.0074 19.236 21.0484 19.6496 20.9052C20.137 20.7365 20.6032 20.3131 20.818 19.8442C21.0002 19.4462 21.0002 18.972 21.0002 18.0237C21.0002 17.3755 21.0002 17.0514 20.9124 16.7643C20.8023 16.4045 20.5933 16.0829 20.3092 15.8361C20.0826 15.6393 19.7864 15.5076 19.194 15.2443L18.288 14.8417C17.6465 14.5566 17.3257 14.414 16.9998 14.383C16.6878 14.3533 16.3733 14.3971 16.0813 14.5108C15.7762 14.6296 15.5066 14.8543 14.9672 15.3038C14.4304 15.7511 14.162 15.9748 13.834 16.0946C13.5432 16.2009 13.1588 16.2402 12.8526 16.1951C12.5071 16.1442 12.2426 16.0028 11.7135 15.7201C10.0675 14.8404 9.15977 13.9327 8.28011 12.2867C7.99738 11.7576 7.85602 11.4931 7.80511 11.1476C7.75998 10.8414 7.79932 10.457 7.90554 10.1662C8.02536 9.83822 8.24905 9.5698 8.69643 9.03294C9.14586 8.49362 9.37058 8.22396 9.48939 7.91885C9.60309 7.62688 9.64686 7.31234 9.61719 7.00042C9.58618 6.67446 9.44362 6.3537 9.1585 5.71217Z",
  ],
  slack: [
    "M13 9.25V3.75C13 2.7835 13.7835 2 14.75 2C15.7165 2 16.5 2.7835 16.5 3.75V9.25C16.5 10.2165 15.7165 11 14.75 11C13.7835 11 13 10.2165 13 9.25Z",
    "M7.5 20.25V14.75C7.5 13.7835 8.2835 13 9.25 13C10.2165 13 11 13.7835 11 14.75V20.25C11 21.2165 10.2165 22 9.25 22C8.2835 22 7.5 21.2165 7.5 20.25Z",
    "M14.75 13L20.25 13C21.2165 13 22 13.7835 22 14.75C22 15.7165 21.2165 16.5 20.25 16.5L14.75 16.5C13.7835 16.5 13 15.7165 13 14.75C13 13.7835 13.7835 13 14.75 13Z",
    "M3.75 7.5L9.25 7.5C10.2165 7.5 11 8.2835 11 9.25C11 10.2165 10.2165 11 9.25 11L3.75 11C2.7835 11 2 10.2165 2 9.25C2 8.2835 2.7835 7.5 3.75 7.5Z",
  ],
};
const ChannelIcon = ({ channel }: { channel?: string }) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    {(CHANNELS[channel ?? ""] ?? CHANNELS.ticket).map((d) => (
      <path key={d} d={d} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
    ))}
  </svg>
);

/** An agent's pixel mark in its color – a person is the full square in ink */
function Mark({ agent, busy }: { agent: RouterAgent; busy?: boolean }) {
  if (agent.logo) return <>{agent.logo}</>;
  return (
    <span className="ui-artrc__mark" data-busy={busy ? "" : undefined} data-person={agent.human ? "" : undefined}>
      {(agent.human ? FULL : pattern(agent.id)).map((on, i) => (
        <i key={i} data-on={on ? "" : undefined} style={{ animationDelay: `${WAVE[i]}ms` }} />
      ))}
    </span>
  );
}

type Side = "top" | "bottom" | "left";
type Link = { id: string; d: string; dot: [number, number]; rest: boolean; dim: boolean; fade?: [number, number]; ghost?: "on" | "off" };
type Pulse = { key: string; link: string; to: string; side: Side; req?: string };

/* ---------- Component ---------- */

export function AgentRouter({ router, agents, requests, title = "派单流向", max = 4, onReroute, onSelect, dispatchTrace, detailBoundary, layout = "lanes", minLaneWidth = 168, scrollLanes = false, className }: AgentRouterProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const every = (Array.isArray(requests) ? requests : []).filter((r) => r && typeof r.id === "string" && r.id);
  const team = (Array.isArray(agents) ? agents : []).filter((a) => a && typeof a.id === "string" && a.id).map((a) => ({ ...a, name: named(a) }));
  const colorOf = new Map<string, string>([[router.id, "var(--ui-artrc-blue)"]]);
  let n = 0;
  team.forEach((a) => colorOf.set(a.id, a.color ?? (a.human ? "var(--ui-artrc-orange)" : COLORS[n++ % COLORS.length])));
  const nameOf = (id?: string) => team.find((a) => a.id === id)?.name;
  // In lanes the people sit off to the right: a line out of the router that fades, with a tag on it – never a card
  const crew = team.filter((a) => !a.human);
  const people = team.filter((a) => a.human);

  /* ----- Wide or narrow – lanes need room for every agent side by side, columns for three cards ----- */
  const [room, setRoom] = useState<{ w: number; card: number } | null>(null);
  const scrollLaneLayout = scrollLanes && layout === "lanes";
  const lanesWidth = Math.max(
    (room?.card ?? 224) + (people.length ? 240 : 0),
    Math.max(1, crew.length) * minLaneWidth + Math.max(0, crew.length - 1) * 12,
  );
  const wide = scrollLaneLayout || !room || room.w >= (layout === "lanes" ? lanesWidth : room.card * 3 + 80);
  const mode: "lanes" | "columns" | "narrow" = !wide ? "narrow" : layout;
  // Columns and narrow show the newest requests on the left; lanes show the one coming in on top and every agent's inbox
  const list = mode === "lanes" ? every : every.slice(0, Math.max(1, max));
  const trace = mode === "lanes" ? dispatchTrace : undefined;
  const top = trace?.request ?? list.find((r) => r.status === "routing") ?? list.find((r) => r.status === "new");
  // The slot and the lane may show the same request, but each is a distinct focus and details anchor.
  const topKey = top ? `slot:${top.id}` : undefined;
  const traceTargets = trace ? Array.from(trace.assignments.keys(), nameOf).filter(Boolean).join("、") : "";

  /* ----- Which agent you look at: its requests stay clear, the rest fade ----- */
  const [focusAgent, setFocusAgent] = useState<string | null>(null);
  const dimReq = (r: RouterRequest) => !!focusAgent && r.to !== focusAgent;
  const dimInbox = (a: RouterAgent) => !!focusAgent && a.id !== focusAgent;
  const dimAgent = (a: RouterAgent) => focusAgent ? dimInbox(a) : !!trace && !trace.assignments.has(a.id);

  /* ----- The connectors, measured from the cards ----- */
  const nodes = useRef(new Map<string, HTMLElement>());
  const [links, setLinks] = useState<Link[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tagAt, setTagAt] = useState<[number, number] | null>(null);
  const uid = `artrc${useId().replace(/[^\w-]/g, "")}`;
  const drawn = useRef("");
  const measure = () => {
    const box = boxRef.current;
    const hub = nodes.current.get(router.id);
    if (!box || !hub) return;
    const outer = box.getBoundingClientRect();
    const scale = box.offsetWidth ? outer.width / box.offsetWidth : 1;
    // Where a card sits in the layout – its offsets, so a card still sliding in (or zoomed) doesn't bend the lines
    const at = (el: HTMLElement) => {
      let x = 0;
      let y = 0;
      let n: HTMLElement | null = el;
      while (n && n !== box) {
        x += n.offsetLeft;
        y += n.offsetTop;
        n = n.offsetParent as HTMLElement | null;
      }
      if (n === box) return { x, y, w: el.offsetWidth, h: el.offsetHeight };
      const r = el.getBoundingClientRect();
      return { x: (r.left - outer.left) / scale, y: (r.top - outer.top) / scale, w: r.width / scale, h: r.height / scale };
    };
    const R = 8;
    const p = at(hub);
    const next: Link[] = [];
    if (mode === "lanes") {
      // The request on top straight down into the router – under it a gray dashed line that shows while the slot is
      // empty; a request coming in draws the blue one over it
      const slot = box.querySelector<HTMLElement>(".ui-artrc__slot");
      if (slot) {
        // From the card on top when there is one – it can be shorter than the empty slot
        const card = topKey ? nodes.current.get(topKey) : undefined;
        const q = at(card ?? slot);
        const x = Math.round(p.x + p.w / 2);
        const d = `M${x} ${q.y + q.h}V${p.y}`;
        next.push({ id: "in:slot", d, dot: [x, q.y + q.h], rest: true, dim: false, ghost: !top ? "on" : "off" });
        if (top) next.push({ id: `in:${top.id}`, d, dot: [x, q.y + q.h], rest: top.status !== "routing", dim: dimReq(top) });
      }
      // Down from the router, along a bar, and into each agent's top – Agent Crew's connectors, both bends rounded
      const row = boxRef.current?.querySelector<HTMLElement>(".ui-artrc__row");
      const rowTop = row ? at(row).y : null;
      for (const a of crew) {
        const ce = nodes.current.get(`agent:${a.id}`);
        if (!ce) continue;
        const q = at(ce);
        const x1 = p.x + p.w / 2;
        const y1 = p.y + p.h;
        const x2 = q.x + q.w / 2;
        const y2 = q.y;
        const mid = Math.round(y1 + ((rowTop ?? y2) - y1) / 2);
        const dx = x2 - x1;
        const sg = Math.sign(dx);
        const r = Math.max(0, Math.min(R, Math.abs(dx) / 2, (y2 - mid) / 2));
        const r1 = Math.max(0, Math.min(R, Math.abs(dx) / 2 - r, (mid - y1) / 2));
        const d = Math.abs(dx) < 12 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}V${mid - r1}Q${x1} ${mid} ${x1 + sg * r1} ${mid}H${x2 - sg * r}Q${x2} ${mid} ${x2} ${mid + r}V${y2}`;
        next.push({ id: `out:${a.id}`, d, dot: [x1, y1], rest: (a.status ?? "idle") === "idle", dim: dimAgent(a) });
      }
      // The people: one line out of the router's right side, fading out before the edge
      const x1 = Math.round(p.x + p.w);
      const y1 = Math.round(p.y + p.h / 2);
      const x2 = Math.max(x1 + 80, box.clientWidth);
      for (const a of people) next.push({ id: `out:${a.id}`, d: `M${x1} ${y1}H${x2}`, dot: [x1, y1], rest: !list.some((r) => r.to === a.id && r.status === "escalated"), dim: dimAgent(a), fade: [x1, x2] });
    }
    for (const r of mode === "lanes" ? [] : list) {
      const el = nodes.current.get(`req:${r.id}`);
      if (!el) continue;
      const q = at(el);
      const rest = r.status !== "routing" && r.status !== "new";
      if (mode === "columns") {
        // Out of the request's right edge, over to the middle of the gap, and into the router's left edge
        const x1 = q.x + q.w;
        const y1 = q.y + q.h / 2;
        const x2 = p.x;
        const y2 = p.y + p.h / 2;
        const mid = Math.round(x1 + (x2 - x1) / 2);
        const dy = y2 - y1;
        const s = Math.sign(dy);
        const rr = Math.max(0, Math.min(R, Math.abs(dy) / 2, (mid - x1) / 2));
        const d = Math.abs(dy) < 2 ? `M${x1} ${y1}H${x2}` : `M${x1} ${y1}H${mid - rr}Q${mid} ${y1} ${mid} ${y1 + s * rr}V${y2 - s * rr}Q${mid} ${y2} ${mid + rr} ${y2}H${x2}`;
        next.push({ id: `in:${r.id}`, d, dot: [x1, y1], rest, dim: dimReq(r) });
      } else {
        // Out of the request's left side, over to the router's left column and down into its top
        const x1 = q.x;
        const y1 = q.y + 21;
        const xs = p.x + 21;
        const y2 = p.y;
        const rr = Math.max(0, Math.min(R, (x1 - xs) / 2, (y2 - y1) / 2));
        const d = `M${x1} ${y1}H${xs + rr}Q${xs} ${y1} ${xs} ${y1 + rr}V${y2}`;
        next.push({ id: `in:${r.id}`, d, dot: [x1, y1], rest, dim: dimReq(r) });
      }
    }
    for (const a of mode === "lanes" ? [] : team) {
      const el = nodes.current.get(`agent:${a.id}`);
      if (!el) continue;
      const q = at(el);
      const rest = (a.status ?? "idle") === "idle";
      if (mode === "columns") {
        // Out of the router's right edge, along a bar in the middle of the gap, and into each agent's left edge
        const x1 = p.x + p.w;
        const y1 = p.y + p.h / 2;
        const x2 = q.x;
        const y2 = q.y + q.h / 2;
        const mid = Math.round(x1 + (x2 - x1) / 2);
        const dy = y2 - y1;
        const s = Math.sign(dy);
        const rr = Math.max(0, Math.min(R, Math.abs(dy) / 2, (x2 - mid) / 2));
        const d = Math.abs(dy) < 2 ? `M${x1} ${y1}H${x2}` : `M${x1} ${y1}H${mid - rr}Q${mid} ${y1} ${mid} ${y1 + s * rr}V${y2 - s * rr}Q${mid} ${y2} ${mid + rr} ${y2}H${x2}`;
        next.push({ id: `out:${a.id}`, d, dot: [x1, y1], rest, dim: dimAgent(a) });
      } else {
        // Hanging below, as in Agent Crew: down along the router's left edge, then into the agent's side
        const x1 = p.x + 21;
        const y1 = p.y + p.h;
        const x2 = q.x;
        const y2 = q.y + 21;
        const rr = Math.max(0, Math.min(R, (x2 - x1) / 2, (y2 - y1) / 2));
        const d = `M${x1} ${y1}V${y2 - rr}Q${x1} ${y2} ${x1 + rr} ${y2}H${x2}`;
        next.push({ id: `out:${a.id}`, d, dot: [x1, y1], rest, dim: dimAgent(a) });
      }
    }
    // Inbox cards scroll inside their lanes and do not extend the connector canvas.
    const ends = mode === "lanes" ? [] : [...nodes.current.values()].map(at);
    const w = Math.ceil(Math.max(box.clientWidth, ...ends.map((e) => e.x + e.w)));
    const h = Math.ceil(Math.max(box.clientHeight, ...ends.map((e) => e.y + e.h)));
    const tag: [number, number] | null = mode === "lanes" && people.length ? [Math.round(p.x + p.w + 44), Math.round(p.y + p.h / 2)] : null;
    const key = JSON.stringify([next, w, h, tag]);
    if (key === drawn.current) return;
    drawn.current = key;
    setLinks(next);
    setSize({ w, h });
    setTagAt(tag);
  };
  const latest = useRef(measure);
  latest.current = measure;
  useLayoutEffect(() => latest.current());
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => {
      const cs = getComputedStyle(box);
      setRoom({ w: box.offsetWidth, card: parseFloat(cs.getPropertyValue("--ui-artrc-card-w")) || 224 });
      latest.current();
    });
    ro.observe(box);
    document.fonts?.ready.then(() => latest.current());
    return () => ro.disconnect();
  }, []);

  /* ----- A request moves: a light along its connector into the router, then on to the agent it goes to ----- */
  const seen = useRef<Map<string, string> | null>(null);
  const [pulses, setPulses] = useState<Pulse[]>([]);
  const [rang, setRang] = useState<Record<string, { n: number; side: Side }>>({});
  // A request on its way to an agent drops into its inbox when the light gets there
  const [landing, setLanding] = useState<string[]>([]);
  const [said, setSaid] = useState("");
  useEffect(() => {
    const now = new Map(list.map((r) => [r.id, `${r.status}:${r.to ?? ""}`]));
    const before = seen.current;
    seen.current = now;
    if (!before) return;
    const add: Pulse[] = [];
    for (const r of list) {
      const was = before.get(r.id);
      const is = now.get(r.id);
      if (was === is) continue;
      const [wasStatus, wasTo] = (was ?? "new:").split(":");
      if (r.status === "routing" && wasStatus !== "routing") add.push({ key: `${r.id}:in:${is}`, link: `in:${r.id}`, to: router.id, side: mode === "columns" ? "left" : "top" });
      if ((r.status === "routed" || r.status === "escalated") && r.to && (wasTo !== r.to || (wasStatus !== "routed" && wasStatus !== "escalated"))) {
        if (!nameOf(r.to)) continue;
        add.push({ key: `${r.id}:out:${is}`, link: `out:${r.to}`, to: `agent:${r.to}`, side: mode === "lanes" ? "top" : "left", req: r.id });
        setSaid(`${r.title} → ${nameOf(r.to)}${has(r.confidence) ? ` (${pct(r.confidence)}%)` : ""}`);
      }
    }
    if (!add.length) return;
    if (reduced()) setRang((x) => Object.fromEntries([...Object.entries(x), ...add.map((p) => [p.to, { n: (x[p.to]?.n ?? 0) + 1, side: p.side }])]));
    else {
      setPulses((x) => [...x, ...add]);
      const going = add.flatMap((p) => (p.req ? [p.req] : []));
      if (going.length && mode === "lanes") setLanding((x) => [...x, ...going]);
    }
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const arrived = (p: Pulse) => {
    setRang((x) => ({ ...x, [p.to]: { n: (x[p.to]?.n ?? 0) + 1, side: p.side } }));
    if (p.req) setLanding((x) => x.filter((id) => id !== p.req));
  };
  const finished = (p: Pulse) => setPulses((x) => x.filter((y) => y.key !== p.key));

  /* ----- Details: a click on a request opens why it went where it went ----- */
  const [openKey, setOpenKey] = useState<string | null>(null);
  const open = openKey === topKey ? top : openKey ? list.find((r) => `req:${r.id}` === openKey) : undefined;
  const panelRef = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpenKey(null);
    if (openKey) nodes.current.get(openKey)?.focus({ preventScroll: true });
  };
  // The top layer lets the details escape the card's scroll container. Use that
  // container as the placement boundary so the pane's header stays visible.
  const place = () => {
    const anchor = openKey ? nodes.current.get(openKey) : undefined;
    const panel = panelRef.current;
    if (!anchor || !panel) return;

    const bounds = detailBoundary?.current?.getBoundingClientRect();
    const gap = 8;
    const left = Math.ceil(Math.max(0, bounds?.left ?? 0) + gap);
    const right = Math.floor(Math.min(window.innerWidth, bounds?.right ?? window.innerWidth) - gap);
    const top = Math.ceil(Math.max(0, bounds?.top ?? 0) + gap);
    const bottom = Math.floor(Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight) - gap);
    const card = anchor.getBoundingClientRect();
    if (right <= left || bottom <= top || card.bottom <= top - gap || card.top >= bottom + gap ||
        (scrollLaneLayout && (card.right <= left - gap || card.left >= right + gap))) {
      setOpenKey(null);
      return;
    }

    const roomRight = right - card.right - gap;
    const roomLeft = card.left - gap - left;
    const beside = Math.max(roomRight, roomLeft) >= 320;
    const toRight = roomRight >= roomLeft;
    const width = Math.min(384, beside ? Math.max(roomRight, roomLeft) : right - left);
    const heightLimit = Math.min(400, bottom - top);
    panel.style.width = `${width}px`;
    panel.style.maxHeight = `${heightLimit}px`;
    const opening = typeof panel.showPopover === "function" && !panel.matches(":popover-open");
    if (opening) panel.showPopover();

    const height = panel.offsetHeight;
    const x = beside ? (toRight ? card.right + gap : card.left - gap - width) : card.left;
    let y = (card.top + card.bottom - height) / 2;
    let side = beside ? (toRight ? "right" : "left") : "down";
    if (!beside) {
      const below = bottom - card.bottom - gap;
      const above = card.top - gap - top;
      const up = below < height && above > below;
      const room = up ? above : below;
      if (room >= Math.min(160, height)) {
        const fittedHeight = Math.min(height, room);
        panel.style.maxHeight = `${Math.min(heightLimit, room)}px`;
        y = up ? card.top - gap - fittedHeight : card.bottom + gap;
        side = up ? "up" : "down";
      }
    }
    panel.style.left = `${Math.round(Math.min(Math.max(x, left), right - width))}px`;
    panel.style.top = `${Math.round(Math.min(Math.max(y, top), bottom - panel.offsetHeight))}px`;
    panel.dataset.side = side;
    if (opening) panel.querySelector<HTMLButtonElement>(".ui-artrc__panel-close")?.focus({ preventScroll: true });
  };
  const placeRef = useRef(place);
  placeRef.current = place;
  useLayoutEffect(() => placeRef.current());
  useEffect(() => {
    if (openKey && !open) setOpenKey(null);
  });
  useEffect(() => {
    if (!openKey) return;
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return;
      placeRef.current();
    };
    const onResize = () => placeRef.current();
    const boundary = detailBoundary?.current;
    const observer = boundary && new ResizeObserver(onResize);
    if (boundary) observer?.observe(boundary);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || nodes.current.get(openKey)?.contains(t)) return;
      setOpenKey(null);
    };
    document.addEventListener("pointerdown", away);
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("pointerdown", away);
    };
  }, [detailBoundary, openKey]);

  /* ----- Keyboard: one tab stop, the arrows walk the cards ----- */
  const inbox = (a: RouterAgent) => list.filter((r) => r.to === a.id && r.status !== "new" && r.status !== "routing" && !landing.includes(r.id));
  const order =
    mode === "lanes"
      ? [...(topKey ? [topKey] : []), router.id, ...crew.flatMap((a) => [`agent:${a.id}`, ...inbox(a).map((r) => `req:${r.id}`)])]
      : [...list.map((r) => `req:${r.id}`), router.id, ...team.map((a) => `agent:${a.id}`)];
  const [focusKey, setFocusKey] = useState(order[0]);
  const current = order.includes(focusKey) ? focusKey : order[0];
  const act = (key: string) => {
    if (key === topKey || key.startsWith("req:")) {
      const r = key === topKey ? top : list.find((x) => `req:${x.id}` === key);
      if (!r) return;
      if (trace) setFocusAgent(null);
      onSelect?.(r);
      setOpenKey((o) => (o === key ? null : key));
    } else if (key.startsWith("agent:")) {
      const id = key.slice(6);
      setFocusAgent((f) => (f === id ? null : id));
    }
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>, key: string) => {
    if (e.target !== e.currentTarget) return;
    const i = order.indexOf(key);
    const go = (j: number) => {
      const next = order[(j + order.length) % order.length];
      setFocusKey(next);
      const node = nodes.current.get(next);
      node?.focus({ preventScroll: scrollLaneLayout });
      if (scrollLaneLayout) node?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    if (e.key === "ArrowRight" || e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(order.length - 1);
    else if (e.key === "Enter" || e.key === " ") act(key);
    else if (e.key === "Escape" && (openKey || focusAgent)) {
      if (openKey) close();
      else setFocusAgent(null);
    } else return;
    e.preventDefault();
  };
  const nodeProps = (key: string, label: string) => ({
    ref: (el: HTMLDivElement | null) => {
      if (el) nodes.current.set(key, el);
      else nodes.current.delete(key);
    },
    tabIndex: key === current ? 0 : -1,
    "aria-label": label,
    onFocus: (e: React.FocusEvent<HTMLDivElement>) => e.target === e.currentTarget && setFocusKey(key),
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => onKey(e, key),
  });

  /* ----- The cards ----- */
  const routing = list.find((r) => r.status === "routing");
  const decided = list.find((r) => r.status === "routed" || r.status === "escalated" || r.status === "done");
  const hubRequest = trace?.request ?? routing ?? decided;
  const hubConfidence = (trace?.assignments.size ?? 0) <= 1 ? hubRequest?.confidence : undefined;
  const hubStatus: RouterStatus = router.status ?? (routing ? "active" : "idle");

  const requestCard = (r: RouterRequest, key = `req:${r.id}`) => {
    const st = REQ[r.status] ?? REQ.new;
    const target = r.to ? team.find((a) => a.id === r.to) : undefined;
    const assigneeNames = key === topKey && traceTargets ? traceTargets : target?.name;
    const parallel = key === topKey && (trace?.assignments.size ?? 0) > 1;
    const confidence = parallel ? undefined : r.confidence;
    const requestLabel = parallel && r.status === "done" ? REQ.routed.label : st.label;
    return (
      <div
        key={r.id}
        className="ui-artrc__node"
        data-kind="request"
        data-status={st.icon}
        data-rest={r.status === "routed" || r.status === "done" ? "" : undefined}
        data-dim={dimReq(r) ? "" : undefined}
        data-open={openKey === key ? "" : undefined}
        role="button"
        aria-expanded={openKey === key}
        aria-haspopup="dialog"
        style={{ "--ui-artrc-c": target ? colorOf.get(target.id) : "var(--ui-artrc-blue)" } as CSSProperties}
        {...nodeProps(key, `${r.title}${r.from ? `，来自 ${r.from}` : ""}：${requestLabel}${assigneeNames ? `，派给 ${assigneeNames}` : ""}${has(confidence) ? `，匹配度 ${pct(confidence)}%` : ""}`)}
        onClick={() => act(key)}
      >
        {rang[key] ? <Floor key={rang[key].n} side={rang[key].side} /> : null}
        <div className="ui-artrc__top">
          <span className="ui-artrc__avatar" aria-hidden="true">
            {r.icon ?? <ChannelIcon channel={r.channel} />}
          </span>
          <span className="ui-artrc__who">
            <span className="ui-artrc__name" dir="auto" title={r.title}>
              {r.title || "未命名"}
            </span>
            {(r.from || r.time) ? (
              <span className="ui-artrc__model" dir="auto" title={[r.from, r.time].filter(Boolean).join(" · ")}>
                {[r.from, r.time].filter(Boolean).join(" · ")}
              </span>
            ) : null}
          </span>
          {/* Only what needs a look gets a tag – a routed request says where it went at its foot */}
          {r.status === "routed" || r.status === "done" ? null : (
            <span className="ui-artrc__status" data-status={r.status === "new" ? "new" : st.icon}>
              {r.status === "new" ? null : <StatusIcon status={st.icon} />}
              {st.label}
            </span>
          )}
        </div>
        <p className="ui-artrc__act" dir="auto" data-live={r.status === "routing" ? "" : undefined} title={r.preview}>
          {r.preview ?? " "}
        </p>
        <div className="ui-artrc__foot">
          {assigneeNames ? (
            <span className="ui-artrc__last" title={`${assigneeNames}${has(confidence) ? ` · ${pct(confidence)}%` : ""}`}>
              <InArrow />
              <b dir="auto">{assigneeNames}</b>
              {has(confidence) ? <span>{pct(confidence)}% 匹配</span> : null}
            </span>
          ) : (
            <span className="ui-artrc__last">
              <span>{r.status === "routing" ? "正在匹配专员…" : "排队中"}</span>
            </span>
          )}
        </div>
      </div>
    );
  };

  const agentCard = (agent: RouterAgent, hub = false, compact = false) => {
    const a = { ...agent, name: named(agent) };
    const status = hub ? hubStatus : (a.status ?? "idle");
    const key = hub ? router.id : `agent:${a.id}`;
    const meter = hub ? hubConfidence : a.load;
    const last = hub ? hubRequest : trace?.assignments.get(a.id) ?? list.find((r) => r.to === a.id);
    const statusLabel = a.statusLabel ?? (hub && status === "active" ? "派单中" : STATUS[status]);
    const queueLabel = has(a.queue) ? `排队 ${Math.max(0, Math.round(a.queue as number))}` : "";
    const num = hub ? (has(meter) ? `${pct(meter)}% 匹配` : "")
      : [a.loadLabel, queueLabel].filter(Boolean).join(" · ") || (has(meter) ? `${pct(meter)}%` : "");
    return (
      <div
        key={key}
        className="ui-artrc__node"
        data-kind={hub ? "router" : "agent"}
        data-status={status}
        data-rest={status === "idle" ? "" : undefined}
        data-dim={!hub && dimAgent(a) ? "" : undefined}
        data-picked={!hub && focusAgent === a.id ? "" : undefined}
        aria-pressed={hub ? undefined : focusAgent === a.id}
        style={{ "--ui-artrc-c": colorOf.get(a.id) } as CSSProperties}
        {...nodeProps(key, `${a.name}${a.model ? `，${a.model}` : ""}：${statusLabel}${a.activity && a.activity !== statusLabel ? `，${a.activity}` : ""}`)}
        onClick={() => act(key)}
      >
        {rang[key] ? <Floor key={rang[key].n} side={rang[key].side} /> : null}
        <div className="ui-artrc__top">
          <span className="ui-artrc__avatar" aria-hidden="true">
            <Mark agent={a} busy={status === "active"} />
          </span>
          <span className="ui-artrc__who">
            <span className="ui-artrc__name" dir="auto" title={a.name}>
              {a.name}
            </span>
            {a.model ? (
              <span className="ui-artrc__model" title={a.model}>
                {a.modelLogo ? (
                  <span className="ui-artrc__model-logo" aria-hidden="true">
                    {a.modelLogo}
                  </span>
                ) : null}
                <span dir="auto">{a.model}</span>
              </span>
            ) : null}
          </span>
          <span className="ui-artrc__status" data-status={status} data-icon={compact ? "" : undefined} title={compact ? statusLabel : undefined}>
            <StatusIcon status={status} />
            {compact ? null : statusLabel}
          </span>
        </div>
        <p className="ui-artrc__act" dir="auto" data-live={status === "active" ? "" : undefined} title={a.activity}>
          {a.activity ?? " "}
        </p>
        <div className="ui-artrc__ctx" data-unmeasured={!has(meter) ? "" : undefined}>
          <span className="ui-artrc__meter" aria-hidden="true">
            <i style={{ width: `${has(meter) ? pct(meter) : 0}%` }} />
          </span>
          <span className="ui-artrc__num">{num}</span>
        </div>
        <div className="ui-artrc__foot">
          <span className="ui-artrc__last" title={last?.title}>
            <InArrow />
            <span dir="auto">{last ? last.title : hub ? "等待派单" : "暂无任务"}</span>
          </span>
        </div>
      </div>
    );
  };

  /** A request in an agent's inbox: a card as in Agent Handoff's lanes – its channel, subject, sender and how sure */
  const mail = (r: RouterRequest) => {
    const key = `req:${r.id}`;
    const tags = (Array.isArray(r.tags) ? r.tags : []).map((t) => (typeof t === "string" ? { label: t } : t)).filter((t) => t && typeof t.label === "string" && t.label.trim()).slice(0, 3);
    const target = r.to ? team.find((a) => a.id === r.to) : undefined;
    return (
      <div
        className="ui-artrc__mail"
        data-status={r.status}
        data-dim={dimReq(r) ? "" : undefined}
        data-open={openKey === key || trace?.request.id === r.id ? "" : undefined}
        role="button"
        aria-current={trace?.request.id === r.id || undefined}
        aria-expanded={openKey === key}
        aria-haspopup="dialog"
        {...nodeProps(key, `${r.title || "未命名"}${r.from ? `，来自 ${r.from}` : ""}${target ? `，已派给 ${target.name}` : ""}${r.status === "escalated" ? "，待人工" : has(r.confidence) ? `，匹配度 ${pct(r.confidence)}%` : ""}`)}
        onClick={() => act(key)}
      >
        <span className="ui-artrc__mail-title" dir="auto" title={r.title}>
          {r.title || "未命名"}
        </span>
        <span className="ui-artrc__mail-meta">
          <span className="ui-artrc__mail-icon" aria-hidden="true">
            {r.icon ?? <ChannelIcon channel={r.channel} />}
          </span>
          <span className="ui-artrc__mail-from" dir="auto" title={[r.from, r.time].filter(Boolean).join(" · ")}>
            {[r.from, r.time].filter(Boolean).join(" · ") || " "}
          </span>
          {r.status === "escalated" ? <b data-warn="">待人工</b> : has(r.confidence) ? <b>{pct(r.confidence)}%</b> : null}
        </span>
        {tags.length ? (
          <span className="ui-artrc__mail-tags">
            {tags.map((t, i) => (
              <span key={i} className="ui-artrc__mail-tag" data-color={t.color ? "" : undefined} style={t.color ? ({ "--ui-artrc-t": t.color } as CSSProperties) : undefined} dir="auto" title={t.label}>
                {t.label}
              </span>
            ))}
          </span>
        ) : null}
      </div>
    );
  };

  const busy = list.filter((r) => r.status === "routing").length;
  const needs = list.filter((r) => r.status === "escalated").length;
  // The last count stays in the tag while it closes
  const waited = useRef(0);
  if (needs > 0) waited.current = needs;
  const routed = list.filter((r) => r.status === "routed" || r.status === "done").length;
  const dots = new Map<string, { at: [number, number]; rest: boolean; dim: boolean; ghost: boolean }>();
  for (const l of links) {
    const k = l.dot.join(",");
    const d = dots.get(k);
    const ghost = l.ghost === "on" || (!!l.ghost && !!d?.ghost);
    if (l.ghost === "off") {
      if (!d) dots.set(k, { at: l.dot, rest: true, dim: true, ghost: false });
      continue;
    }
    dots.set(k, { at: l.dot, rest: d ? d.rest && l.rest : l.rest, dim: d ? d.dim && l.dim : l.dim, ghost });
  }
  const byLink = new Map(links.map((l) => [l.id, l]));

  return (
    <section className={["ui-artrc", className].filter(Boolean).join(" ")} data-wide={wide ? "" : undefined} data-focus={focusAgent ? "" : undefined} aria-label={title || "派单流向"}>
      <style href="ui-agent-router-clean" precedence="default">
        {css}
      </style>
      <header className="ui-artrc__bar">
        <span className="ui-artrc__title" dir="auto" title={title}>
          {title}
        </span>
        <span className="ui-artrc__sum">
          {busy > 0 && <span className="ui-artrc__sum-run">{busy} 派单中</span>}
          {needs > 0 && <span className="ui-artrc__sum-wait">{needs} 待人工</span>}
          <span>{routed} 已派单</span>
        </span>
      </header>

      <div className="ui-artrc__viewport" data-scroll-lanes={scrollLaneLayout ? "" : undefined}>
        <div ref={boxRef} className="ui-artrc__map" data-layout={mode} role="group" aria-label={title || "派单流向"}
          style={scrollLaneLayout ? { minWidth: lanesWidth } : undefined}>
          <svg className="ui-artrc__links" width={size.w} height={size.h} aria-hidden="true">
            {links.map((l) =>
              l.fade ? (
                <mask key={`m:${l.id}`} id={`${uid}-${l.id.replace(/[^\w-]/g, "_")}`} maskUnits="userSpaceOnUse" x={l.fade[0] - 4} y={l.dot[1] - 8} width={l.fade[1] - l.fade[0] + 8} height="16">
                  <linearGradient id={`${uid}-g-${l.id.replace(/[^\w-]/g, "_")}`} gradientUnits="userSpaceOnUse" x1={l.fade[0]} x2={l.fade[1]} y1="0" y2="0">
                    <stop offset="0.25" stopColor="#fff" />
                    <stop offset="1" stopColor="#fff" stopOpacity="0" />
                  </linearGradient>
                  <rect x={l.fade[0] - 4} y={l.dot[1] - 8} width={l.fade[1] - l.fade[0] + 8} height="16" fill={`url(#${uid}-g-${l.id.replace(/[^\w-]/g, "_")})`} />
                </mask>
              ) : null,
            )}
            {links.map((l) =>
              l.ghost ? (
                <path key={l.id} d={l.d} className="ui-artrc__ghost" data-on={l.ghost === "on" ? "" : undefined} />
              ) : (
              <path key={l.id} d={l.d} pathLength={1} className="ui-artrc__link" data-rest={l.rest ? "" : undefined} data-dim={l.dim ? "" : undefined} mask={l.fade ? `url(#${uid}-${l.id.replace(/[^\w-]/g, "_")})` : undefined} />
              ),
            )}
            {pulses.map((p) => {
              const l = byLink.get(p.link);
              return (
                <g key={p.key} mask={l?.fade ? `url(#${uid}-${l.id.replace(/[^\w-]/g, "_")})` : undefined}>
                  <Light hops={[{ d: l?.d, back: false }]} onArrive={() => arrived(p)} onDone={() => finished(p)} />
                </g>
              );
            })}
          </svg>
          <svg className="ui-artrc__links ui-artrc__dots" width={size.w} height={size.h} aria-hidden="true">
            {[...dots.values()].map((d) => (
              <circle key={d.at.join(",")} cx={d.at[0]} cy={d.at[1]} r="3" className="ui-artrc__dot" data-rest={d.rest ? "" : undefined} data-dim={d.dim ? "" : undefined} data-ghost={d.ghost ? "" : undefined} />
            ))}
          </svg>

          {mode === "lanes" ? (
            <>
              {/* The request coming in, on top – the next one takes its place once it is sent on */}
              <div className="ui-artrc__slot">
                {top ? (
                  <div key={top.id} role="group" aria-label={trace ? "所选派单" : "新请求"}>
                    {requestCard(top, topKey)}
                  </div>
                ) : (
                  <p className="ui-artrc__slot-empty">等待新的派单请求</p>
                )}
              </div>
              <div className="ui-artrc__col" data-col="hub">
                {agentCard(router, true)}
              </div>
              {people.length && tagAt ? (
                <span className="ui-artrc__human" data-dim={people.every(dimAgent) ? "" : undefined} style={{ left: tagAt[0], top: tagAt[1] }} title={people.map((a) => a.name).join(", ")}>
                  <span>人工</span>
                  {/* How many wait for a person – the tag widens smoothly to make room, and closes again */}
                  <span className="ui-artrc__human-more" data-on={needs > 0 ? "" : undefined} aria-hidden={needs > 0 ? undefined : true}>
                    <span className="ui-artrc__human-n" aria-label={needs > 0 ? `${needs} 等待中` : undefined}>
                      <span>{needs > 0 ? needs : waited.current}</span>
                    </span>
                  </span>
                </span>
              ) : null}
              <div className="ui-artrc__row" role="list" aria-label="专员" style={{ "--ui-artrc-n": Math.max(1, crew.length) } as CSSProperties}>
                {crew.map((a) => {
                  const got = inbox(a);
                  return (
                    <div key={a.id} className="ui-artrc__lane" role="listitem">
                      {agentCard(a, false, true)}
                      <div className="ui-artrc__inbox" data-dim={dimInbox(a) ? "" : undefined} aria-label={`${a.name} 的派单记录`}>
                        <div className="ui-artrc__inbox-head">
                          <span>派单记录</span>
                          <span className="ui-artrc__inbox-n">{got.length}</span>
                        </div>
                        {got.length ? (
                          <ul className="ui-artrc__inbox-list">
                            {got.map((r) => (
                              <li key={r.id}>{mail(r)}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="ui-artrc__inbox-empty">暂无任务</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="ui-artrc__col" data-col="in" role="list" aria-label="请求">
                {list.length ? list.map((r) => <div key={r.id} role="listitem">{requestCard(r)}</div>) : <p className="ui-artrc__empty">暂无请求</p>}
              </div>
              <div className="ui-artrc__col" data-col="hub">
                {agentCard(router, true)}
              </div>
              <div className="ui-artrc__col" data-col="out" role="list" aria-label="专员">
                {team.map((a) => (
                  <div key={a.id} role="listitem">
                    {agentCard(a)}
                  </div>
                ))}
              </div>
            </>
          )}

          {open ? (
            <Details
              key={open.id}
              ref={panelRef}
              request={open}
              team={team}
              colorOf={colorOf}
              onClose={close}
              onReroute={
                onReroute
                  ? (id) => {
                      onReroute(open, id);
                      setSaid(`${open.title} → ${nameOf(id)}`);
                    }
                  : undefined
              }
            />
          ) : null}
        </div>
      </div>

      <div className="ui-artrc__sr" aria-live="polite">
        {said}
      </div>
    </section>
  );
}

/**
 * A request moving on: Agent Crew's short light along the connector – clear in the middle, fading to nothing at both
 * ends: several centered dashes of falling length, each faint, stack up where they overlap
 */
const LIGHT = 44;
const LAYERS = 8;
function Light({ hops, onArrive, onDone }: { hops: { d?: string; back: boolean }[]; onArrive: () => void; onDone: () => void }) {
  const refs = useRef<(SVGPathElement | null)[][]>([]);
  const done = useRef(onDone);
  done.current = onDone;
  const arrive = useRef(onArrive);
  arrive.current = onArrive;
  useEffect(() => {
    let delay = 0;
    const anims: Animation[] = [];
    hops.forEach((h, i) => {
      const layer = refs.current[i]?.filter(Boolean) as SVGPathElement[] | undefined;
      if (!layer?.length) return;
      const len = layer[0].getTotalLength();
      const ms = Math.max(380, Math.min(HOP * 1.4, HOP * (len / 160)));
      layer.forEach((el, k) => {
        const l = (LIGHT * (LAYERS - k)) / LAYERS;
        el.style.strokeDasharray = `${l} ${len + LIGHT * 2}`;
        const at = (c: number) => -(c - l / 2);
        const a = -LIGHT / 2;
        const b = len + LIGHT / 2;
        anims.push(
          el.animate([{ strokeDashoffset: at(h.back ? b : a), opacity: 1 }, { strokeDashoffset: at(h.back ? a : b), opacity: 1 }], {
            duration: ms,
            delay,
            easing: "cubic-bezier(0.45, 0, 0.3, 1)",
            fill: "both",
          }),
        );
      });
      delay += ms - 80;
    });
    const last = anims[anims.length - 1];
    if (!last) {
      arrive.current();
      done.current();
      return;
    }
    // The card lights up as the light's middle reaches it; the light itself runs on and out
    const t = window.setTimeout(() => arrive.current(), Math.max(0, delay + 80 - 120));
    last.onfinish = () => done.current();
    return () => {
      window.clearTimeout(t);
      anims.forEach((a) => a.cancel());
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <g className="ui-artrc__light">
      {hops.map((h, i) =>
        h.d
          ? Array.from({ length: LAYERS }, (_, k) => (
              <path
                key={`${i}-${k}`}
                ref={(el) => {
                  (refs.current[i] ??= [])[k] = el;
                }}
                d={h.d}
              />
            ))
          : null,
      )}
    </g>
  );
}

/**
 * Gradient Floor from affectUI's motion library, as in Agent Crew: the blurred two-layer floor glows up from the edge
 * the light came in by, its peaks and valleys rising and falling while it spreads across the card and fades out
 */
const FLOOR = 950;
/** The floor is laid out this wide along whichever edge it comes in by – a card's width */
const EDGE = 208;
type Shape = {
  k: number;
  v1: [number, number]; c: [number, number]; l: [number, number]; bottom: number; r: [number, number];
  v4: [number, number]; v3: [number, number]; m2: [number, number]; m1: [number, number]; v2: [number, number];
};
const GF_COLOR: Shape = {
  k: 1, v1: [926.8, 565.8], c: [302.1, 297.3], l: [291.3, 291.3], bottom: 1222.8, r: [3155.8, 361.3],
  v4: [2493.8, 565.8], v3: [2189.3, 565.8], m2: [1898.8, 428.8], m1: [1510.8, 428.8], v2: [1230.8, 565.8],
};
const GF_LIGHT: Shape = {
  k: 0.8427, v1: [781.039, 476.815], c: [254.588, 250.543], l: [245.486, 245.486], bottom: 1030.49, r: [2659.48, 304.477],
  v4: [2101.59, 476.815], v3: [1844.98, 476.815], m2: [1600.17, 361.361], m1: [1273.19, 361.361], v2: [1037.23, 476.815],
};
const shapePath = (p: Shape, t: number) => {
  const d = { l: 110 * Math.sin(t), m: -110 * Math.sin(t + 0.5), r: 110 * Math.sin(t + 1), vL: 80 * Math.sin(t + Math.PI / 2 + 0.25), vR: 80 * Math.sin(t - Math.PI / 2 + 0.75) };
  const y = (pt: [number, number], dy: number) => (pt[1] + dy * p.k).toFixed(1);
  return (
    `M${p.v1[0]} ${y(p.v1, d.vL)}C${p.v1[0]} ${y(p.v1, d.vL)} ${p.c[0]} ${y(p.c, d.l)} ${p.l[0]} ${y(p.l, d.l)}` +
    `V${p.bottom}H${p.r[0]}V${y(p.r, d.r)}L${p.v4[0]} ${y(p.v4, d.vR)}H${p.v3[0]}V${y(p.v3, d.vR)}` +
    `L${p.m2[0]} ${y(p.m2, d.m)}H${p.m1[0]}V${y(p.m1, d.m)}L${p.v2[0]} ${y(p.v2, d.vL)}H${p.v1[0]}V${y(p.v1, d.vL)}Z`
  );
};
let floorIds = 0;
function Floor({ side }: { side: Side }) {
  const id = useRef(`ui-artrc-gf${++floorIds}`).current;
  const color = useRef<SVGPathElement>(null);
  const light = useRef<SVGPathElement>(null);
  useEffect(() => {
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = ((now - start) / 1100) * Math.PI * 2;
      color.current?.setAttribute("d", shapePath(GF_COLOR, t));
      light.current?.setAttribute("d", shapePath(GF_LIGHT, t));
      if (now - start < FLOOR) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <span className="ui-artrc__got" data-side={side} aria-hidden="true">
      <span className="ui-artrc__floor">
        <span className="ui-artrc__floor-turn">
          <span className="ui-artrc__floor-rise">
            <span className="ui-artrc__gf ui-artrc__gf--color">
              <span className="ui-artrc__gf-bleed">
                <svg viewBox="0 0 3447.1 1514.1" preserveAspectRatio="none">
                  <defs>
                    <linearGradient id={`${id}-fill`} x1="1723.8" y1="423.3" x2="1723.8" y2="894.3" gradientUnits="userSpaceOnUse">
                      <stop style={{ stopColor: "var(--ui-artrc-floor-1)" }} />
                      <stop offset="0.302885" style={{ stopColor: "var(--ui-artrc-floor-2)" }} />
                      <stop offset="0.673077" style={{ stopColor: "var(--ui-artrc-floor-3)" }} />
                    </linearGradient>
                  </defs>
                  <path ref={color} d={shapePath(GF_COLOR, 0)} fill={`url(#${id}-fill)`} />
                </svg>
              </span>
            </span>
            <span className="ui-artrc__gf ui-artrc__gf--light">
              <span className="ui-artrc__gf-bleed">
                <svg viewBox="0 0 2904.96 1275.97" preserveAspectRatio="none">
                  <path ref={light} d={shapePath(GF_LIGHT, 0)} fill="#fff" fillOpacity="0.8" />
                </svg>
              </span>
            </span>
          </span>
        </span>
      </span>
    </span>
  );
}

/** A length in the Gradient Floor's 2200 wide design frame, scaled to the card's edge */
const u = (n: number) => `calc(${n} * 100cqw / 2200)`;

/** Why a request went where it went: every agent's score as a bar in its color, the reason – and, allowed, a way to send it elsewhere */
function Details({
  request: r,
  team,
  colorOf,
  onClose,
  onReroute,
  ref,
}: {
  request: RouterRequest;
  team: RouterAgent[];
  colorOf: Map<string, string>;
  onClose: () => void;
  onReroute?: (agentId: string) => void;
  ref: Ref<HTMLDivElement>;
}) {
  const scoreOf = (a: RouterAgent) => r.scores?.[a.id] ?? (a.id === r.to ? r.confidence : undefined);
  const assigned = new Set(r.assignedRoleIds ?? (r.to ? [r.to] : []));
  const ranked = team.filter(a => onReroute || assigned.has(a.id) || has(scoreOf(a)))
    .sort((a, b) => (scoreOf(b) ?? -1) - (scoreOf(a) ?? -1));
  const showScores = ranked.some(a => has(scoreOf(a)));
  return (
    <div
      ref={ref}
      popover="manual"
      role="dialog"
      aria-label={r.title}
      className="ui-artrc__panel"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="ui-artrc__panel-head">
        <span className="ui-artrc__panel-name" dir="auto" title={r.title}>
          {r.title || "未命名"}
        </span>
        <button type="button" className="ui-artrc__panel-close" aria-label="关闭" onClick={onClose}>
          <Close />
        </button>
      </div>
      <div className="ui-artrc__panel-content" role="region" aria-label="派单详情内容" tabIndex={0}>
        {(r.from || r.time) && <p className="ui-artrc__detail-meta">{[r.from, r.time].filter(Boolean).join(" · ")}</p>}
        {r.preview ? (
          <p className="ui-artrc__panel-task" dir="auto">
            {r.preview}
          </p>
        ) : null}
        {ranked.length ? <div className="ui-artrc__scores" role={onReroute ? "group" : "list"} aria-label={showScores ? "模型匹配度" : "接收专员"}>
          {ranked.map((a) => {
            const s = scoreOf(a);
            const received = assigned.has(a.id);
            const row = (
              <>
                <span className="ui-artrc__score-mark" aria-hidden="true">
                  <Mark agent={a} />
                </span>
                <span className="ui-artrc__score-name" dir="auto" title={a.name}>
                  {a.name}
                </span>
                {showScores && <span className="ui-artrc__score-bar" aria-hidden="true">
                  <i style={{ width: `${has(s) ? pct(s) : 0}%` }} />
                </span>}
                <span className="ui-artrc__score-num">{has(s) ? `${pct(s)}%` : received ? "已派给" : "—"}</span>
              </>
            );
            const style = { "--ui-artrc-c": colorOf.get(a.id) } as CSSProperties;
            return onReroute ? (
              <button
                key={a.id}
                type="button"
                className="ui-artrc__score"
                data-to={received ? "" : undefined}
                data-unscored={!showScores ? "" : undefined}
                aria-pressed={a.id === r.to}
                aria-label={`${a.id === r.to ? "已派给" : "派给"} ${a.name}${has(s) ? `，${pct(s)}%` : ""}`}
                style={style}
                onClick={() => a.id !== r.to && onReroute(a.id)}
              >
                {row}
              </button>
            ) : (
              <div key={a.id} role="listitem" className="ui-artrc__score" data-to={received ? "" : undefined}
                data-unscored={!showScores ? "" : undefined} aria-label={[a.name, received && "已派给", has(s) && `${pct(s)}% 匹配`].filter(Boolean).join("，")} style={style}>
                {row}
              </div>
            );
          })}
        </div> : null}
        {(r.reason || r.instruction) && <dl className="ui-artrc__decision">
          {r.reason && <><dt>派单理由</dt><dd dir="auto">{r.reason}</dd></>}
          {r.instruction && r.instruction !== r.reason && <><dt>派单指令</dt><dd dir="auto">{r.instruction}</dd></>}
        </dl>}
      </div>
    </div>
  );
}

const css = /* css */ `
/* Colors and motion as variables – override them on .ui-artrc */
.ui-artrc {
  --ui-artrc-card: var(--aui-surface, #ffffff);
  --ui-artrc-strong: var(--aui-ink, #000000);
  --ui-artrc-ink: var(--aui-ink, rgba(0, 0, 0, 0.88));
  --ui-artrc-text: var(--aui-muted, rgba(0, 0, 0, 0.61));
  --ui-artrc-muted: var(--aui-muted, rgba(0, 0, 0, 0.52));
  --ui-artrc-line: var(--aui-border, rgba(0, 0, 0, 0.06));
  --ui-artrc-fill: var(--aui-subtle, rgba(0, 0, 0, 0.06));
  --ui-artrc-tag: rgba(0, 0, 0, 0.035);
  /* The inboxes' gray, as Agent Handoff's lanes */
  --ui-artrc-lane: var(--aui-subtle, #f4f4f5);
  --ui-artrc-ghost: rgba(0, 0, 0, 0.18);
  --ui-artrc-pink-fg: #c21f78;
  /* The details float clearly over the cards: a hairline, a wide soft shadow and a close one */
  --ui-artrc-pop-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.1), 0 20px 44px -12px rgba(0, 0, 0, 0.28), 0 6px 14px -4px rgba(0, 0, 0, 0.1), 0 1px 2px rgba(0, 0, 0, 0.06);
  --ui-artrc-pink-bg: color-mix(in srgb, var(--aui-pink, #ee3e9e) 10%, transparent);
  --ui-artrc-well: inset 0 1px 3px rgba(0, 0, 0, 0.08), inset 0 0 0 1px rgba(0, 0, 0, 0.04);
  --ui-artrc-blue: rgba(0, 96, 226, 0.78);
  /* The connectors: Agent Tree's soft blue with hollow dots; the handoff light a deeper blue */
  --ui-artrc-link: #83c7fe;
  --ui-artrc-light: var(--aui-blue, #0190fe);
  --ui-artrc-brand-bg: #008ff519;
  --ui-artrc-brand-fg: #006dcbf2;
  --ui-artrc-ok-bg: #00a43319;
  --ui-artrc-ok-fg: #007d2ee0;
  --ui-artrc-warn-bg: #ff9c0029;
  --ui-artrc-warn-fg: var(--aui-warning, #b25e00);
  --ui-artrc-danger-bg: #f52b0018;
  --ui-artrc-danger-fg: #d72400da;
  --ui-artrc-orange: var(--aui-orange, #f28a2e);
  --ui-artrc-red: var(--aui-red, #f04438);
  --ui-artrc-focus: rgba(0, 96, 226, 0.7);
  --ui-artrc-floor-veil: rgba(255, 255, 255, 0.4);
  --ui-artrc-shadow: 0 0 0 0.5px var(--aui-border, rgba(0, 0, 0, 0.06)), 0 1px 1px -1px rgba(0, 0, 0, 0.1), 0 1px 2px 0 rgba(0, 0, 0, 0.05);
  --ui-artrc-card-w: 224px;
  --ui-artrc-indent: 28px;
  --ui-artrc-ease: cubic-bezier(0.32, 0.72, 0.24, 1);
  position: relative;
  box-sizing: border-box;
  width: 100%;
  font-family: var(--aui-font, "Inter", "InterVariable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: 13px;
  line-height: 20px;
  color: var(--ui-artrc-text);
  text-align: left;
  -webkit-font-smoothing: antialiased;
}
.ui-artrc *, .ui-artrc *::before, .ui-artrc *::after { box-sizing: border-box; }
.ui-artrc p { margin: 0; }
.ui-artrc svg { display: block; flex: none; }

.ui-artrc__bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; margin-bottom: 16px; }
.ui-artrc__viewport[data-scroll-lanes] {
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
  padding: 2px 2px 4px;
}
.ui-artrc__title { flex: 1 1 0; min-width: min(160px, 100%); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 500; color: var(--ui-artrc-strong); }
.ui-artrc__sum { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px 10px; margin-left: auto; font-size: 12px; line-height: 16px; color: var(--ui-artrc-muted); font-variant-numeric: tabular-nums; }
.ui-artrc__sum-run { color: var(--ui-artrc-brand-fg); }
.ui-artrc__sum-wait { color: var(--ui-artrc-warn-fg); }

.ui-artrc__links { position: absolute; top: 0; left: 0; overflow: visible; pointer-events: none; }
/* Each connector in its parent agent's color, lightened like Agent Tree's soft blue */
.ui-artrc__link { fill: none; stroke: color-mix(in srgb, var(--ui-artrc-lc, var(--ui-artrc-light)) 50%, var(--ui-artrc-card)); stroke-width: 1.5; stroke-linecap: round; transition: opacity 500ms ease; }
.ui-artrc__link[data-rest] { opacity: 0.55; }
/* The empty slot's line: gray and dashed, fading as a request's blue line draws in over it */
.ui-artrc__ghost { fill: none; stroke: var(--ui-artrc-ghost); stroke-width: 1.5; stroke-dasharray: 3 3; opacity: 0; transition: opacity 400ms ease 200ms; }
.ui-artrc__ghost[data-on] { opacity: 1; transition-delay: 0ms; }
.ui-artrc__dot[data-ghost] { stroke: var(--ui-artrc-ghost); }
.ui-artrc__dots { z-index: 2; }
.ui-artrc__dot { fill: var(--ui-artrc-card); stroke: color-mix(in srgb, var(--ui-artrc-lc, var(--ui-artrc-light)) 50%, var(--ui-artrc-card)); stroke-width: 1.5; }
/* A handoff: a short, deeper blue light with a soft glow, running along the connector */
/* Each of the stacked dashes is faint – together they run from 0% at the ends to full in the middle */
.ui-artrc__light path { fill: none; stroke: var(--ui-artrc-lc, var(--ui-artrc-light)); filter: drop-shadow(0 0 1.5px color-mix(in srgb, var(--ui-artrc-lc, var(--ui-artrc-light)) 30%, transparent)); stroke-width: 1.5; stroke-linecap: butt; stroke-opacity: 0.2; opacity: 0; }


/* ----- One agent: a small white card ----- */
.ui-artrc__node { position: relative; display: grid; gap: 6px; padding: 10px 10px 9px; border-radius: calc(var(--aui-radius-lg, 10px) - 2px); background: var(--aui-surface, var(--ui-artrc-card)); box-shadow: var(--aui-shadow-card, var(--ui-artrc-shadow)); outline: none; transition: box-shadow 200ms ease; }
.ui-artrc__node:focus-visible { outline: 2px solid var(--ui-artrc-focus); outline-offset: 2px; }
.ui-artrc__node { cursor: pointer; }
.ui-artrc__node:hover, .ui-artrc__node[data-open] { box-shadow: 0 0 0 0.5px var(--aui-border-strong, rgba(0, 0, 0, 0.1)), 0 2px 6px -2px rgba(0, 0, 0, 0.12); }
/* A handoff arrives: a soft blue floor of light starts full where the connector enters, spreads across the card and fades */
/* Affectui's Gradient Floor, turned toward the edge the light came in by: it arrives full, rises across the card and fades */
/* Its colors come from the agent it reaches: a light tint at the crest, the color itself, a deeper shade below */
.ui-artrc__got {
  --ui-artrc-floor-1: color-mix(in srgb, color-mix(in srgb, var(--ui-artrc-c) 55%, #fff) 55%, transparent);
  --ui-artrc-floor-2: color-mix(in srgb, var(--ui-artrc-c) 50%, transparent);
  --ui-artrc-floor-3: color-mix(in srgb, color-mix(in srgb, var(--ui-artrc-c) 85%, #000) 45%, transparent);
}
.ui-artrc__got { position: absolute; inset: 0; z-index: 0; overflow: hidden; border-radius: inherit; pointer-events: none; container-type: size; isolation: isolate; }
.ui-artrc__floor { position: absolute; top: 0; left: 0; width: 100cqw; height: 100cqh; container-type: inline-size; animation: ui-artrc-got ${FLOOR}ms cubic-bezier(0.22, 1, 0.36, 1) both; }
.ui-artrc__floor-turn { position: absolute; inset: 0; container-type: inline-size; }
.ui-artrc__got[data-side="top"] .ui-artrc__floor-turn { transform: rotate(180deg); }
.ui-artrc__got[data-side="left"] .ui-artrc__floor-turn { inset: auto; top: 0; left: 0; width: 100cqh; height: 100cqw; transform-origin: 0 0; transform: translateX(100cqw) rotate(90deg); }
/* One size whichever edge it comes in by – the same width along the edge, the same rise – so it looks alike from the top, the side or below */
.ui-artrc__floor-rise { position: absolute; top: 0; bottom: 0; left: 50%; width: ${EDGE}px; margin-left: -${EDGE / 2}px; container-type: inline-size; }
.ui-artrc__gf { position: absolute; pointer-events: none; }
/* A white veil over the floor – the blues come out lighter, as if seen through frosted white */
.ui-artrc__floor::after { content: ""; position: absolute; inset: 0; background: var(--ui-artrc-floor-veil); }
.ui-artrc__gf--color { left: ${u(-290)}; bottom: ${u(-484.5)}; width: ${u(2864.5)}; height: ${u(931.5)}; }
.ui-artrc__gf--light { left: ${u(-65)}; bottom: ${u(-507)}; width: ${u(2414)}; height: ${u(785)}; mix-blend-mode: plus-lighter; }
.ui-artrc__gf-bleed { position: absolute; inset: -31.27% -10.17%; transform-origin: 50% 70%; }
.ui-artrc__gf-bleed svg { position: absolute; inset: 0; display: block; width: 100%; height: 100%; overflow: visible; }
.ui-artrc__gf--color svg { filter: blur(${u(145.65)}); }
.ui-artrc__gf--light svg { filter: blur(${u(122.74)}); }
.ui-artrc__gf--color .ui-artrc__gf-bleed { animation: ui-artrc-gf-color ${FLOOR}ms ease-in-out both; }
.ui-artrc__gf--light .ui-artrc__gf-bleed { animation: ui-artrc-gf-light ${FLOOR}ms ease-in-out both; }
.ui-artrc__node > :not(.ui-artrc__got) { position: relative; z-index: 1; }

.ui-artrc__top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ui-artrc__avatar { display: grid; flex: none; place-items: center; width: 22px; height: 22px; border-radius: 6px; background: var(--ui-artrc-card); box-shadow: var(--ui-artrc-shadow); }
.ui-artrc__avatar > svg { width: 13px; height: 13px; }
.ui-artrc__mark { display: grid; grid-template-columns: repeat(3, 3px); grid-auto-rows: 3px; gap: 1.5px; place-content: center; width: 16px; height: 16px; }
.ui-artrc__mark i { border-radius: 0.75px; background: var(--ui-artrc-c); opacity: 0; }
.ui-artrc__mark i[data-on] { opacity: 1; }
.ui-artrc__mark[data-busy] i { animation: ui-artrc-pixel 1.2s ease-in-out infinite both; }
.ui-artrc__mark[data-busy] i:not([data-on]) { opacity: 0.16; }
.ui-artrc__who { display: grid; flex: 1; min-width: 0; }
.ui-artrc__name { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; font-weight: 500; line-height: 16px; color: var(--ui-artrc-strong); }
.ui-artrc__model { overflow: hidden; font-size: 11px; line-height: 14px; color: var(--ui-artrc-muted); white-space: nowrap; text-overflow: ellipsis; }
.ui-artrc__status { display: inline-flex; flex: none; align-self: start; align-items: center; gap: 4px; height: 18px; padding: 0 6px 0 4px; border-radius: calc(var(--aui-radius-sm, 5px) - 1px); background: var(--ui-artrc-fill); font-size: 11px; font-weight: 500; line-height: 16px; color: var(--ui-artrc-text); white-space: nowrap; }
.ui-artrc__status[data-icon] { width: 18px; padding: 0; justify-content: center; align-self: center; }
.ui-artrc__status[data-status="new"] { padding: 0 6px; background: var(--ui-artrc-pink-bg); color: var(--ui-artrc-pink-fg); }
.ui-artrc__status[data-status="active"] { background: var(--ui-artrc-brand-bg); color: var(--ui-artrc-brand-fg); }
.ui-artrc__status[data-status="waiting"] { background: var(--ui-artrc-warn-bg); color: var(--ui-artrc-warn-fg); }
.ui-artrc__status[data-status="done"] { background: var(--ui-artrc-ok-bg); color: var(--ui-artrc-ok-fg); }
.ui-artrc__status[data-status="failed"] { background: var(--ui-artrc-danger-bg); color: var(--ui-artrc-danger-fg); }
.ui-artrc__status[data-status="paused"] { background: var(--ui-artrc-fill); color: var(--ui-artrc-text); }
.ui-artrc__spin { animation: ui-artrc-spin 900ms linear infinite; }

/* What it does: one line; while it works it shimmers */
.ui-artrc__act { overflow: hidden; font-size: 12px; line-height: 16px; color: var(--ui-artrc-text); white-space: nowrap; text-overflow: ellipsis; }
.ui-artrc__node[data-status="waiting"] .ui-artrc__act { color: var(--ui-artrc-warn-fg); }
.ui-artrc__node[data-status="failed"] .ui-artrc__act { color: var(--ui-artrc-danger-fg); }
.ui-artrc__act[data-live] { background: linear-gradient(90deg, var(--ui-artrc-text) 0 35%, var(--ui-artrc-strong) 50%, var(--ui-artrc-text) 65% 100%) 100% 0 / 260% 100%; -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; animation: ui-artrc-shine 2s linear infinite; }

/* Context: a thin bar in the agent's color – orange from 80%, red from 95% */
.ui-artrc__ctx { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; height: 14px; }
.ui-artrc__ctx[data-unmeasured] .ui-artrc__meter { visibility: hidden; }
.ui-artrc__meter { overflow: hidden; height: 3px; border-radius: 2px; background: var(--ui-artrc-fill); }
.ui-artrc__meter i { display: block; height: 100%; border-radius: inherit; background: var(--ui-artrc-c); transition: width 700ms var(--ui-artrc-ease), background-color 400ms ease; }
.ui-artrc__ctx[data-tone="orange"] .ui-artrc__meter i { background: var(--ui-artrc-orange); }
.ui-artrc__ctx[data-tone="red"] .ui-artrc__meter i { background: var(--ui-artrc-red); }
.ui-artrc__num { font-size: 11px; line-height: 14px; color: var(--ui-artrc-muted); font-variant-numeric: tabular-nums; }
.ui-artrc__ctx[data-tone] .ui-artrc__num { color: var(--ui-artrc-warn-fg); }

.ui-artrc__foot { display: flex; align-items: center; gap: 8px; min-width: 0; height: 18px; padding-top: 2px; }
.ui-artrc__last { display: flex; flex: 1; align-items: center; gap: 4px; min-width: 0; font-size: 11px; line-height: 14px; color: var(--ui-artrc-muted); }
.ui-artrc__last > svg { width: 11px; height: 11px; color: var(--ui-artrc-muted); }
/* A long sender gives way too – it keeps at most 60% of the line, so the message still shows */
.ui-artrc__last b { flex: 0 0 auto; min-width: 0; max-width: 60%; overflow: hidden; font-weight: 500; color: var(--ui-artrc-text); white-space: nowrap; text-overflow: ellipsis; }
.ui-artrc__last span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }

.ui-artrc__panel { position: fixed; inset: auto; margin: 0; border: 0; color: var(--ui-artrc-text); font-family: var(--aui-font, "Inter", "InterVariable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif); -webkit-font-smoothing: antialiased; overflow: hidden; display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: var(--radius-window, 16px); corner-shape: var(--corner-window); background: var(--aui-overlay, var(--ui-artrc-card)); box-shadow: var(--ui-artrc-pop-shadow); font-size: var(--font-size-ui, 13px); line-height: 1.45; animation: ui-artrc-pop 200ms var(--ui-artrc-ease) both; }
.ui-artrc__panel-content { display: grid; align-content: start; gap: 8px; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.ui-artrc__panel-content:focus-visible { outline: 2px solid var(--focus-outline, var(--ui-artrc-focus)); outline-offset: 2px; border-radius: var(--radius-settings-control, 8px); }
.ui-artrc__panel[data-side="up"] { animation-name: ui-artrc-pop-up; }
.ui-artrc__panel[data-side="right"] { animation-name: ui-artrc-pop-right; }
.ui-artrc__panel[data-side="left"] { animation-name: ui-artrc-pop-left; }
.ui-artrc__panel:not(:popover-open) { display: none; }
.ui-artrc__panel *, .ui-artrc__panel *::before, .ui-artrc__panel *::after { box-sizing: border-box; }
.ui-artrc__panel p { margin: 0; }
.ui-artrc__panel-head { display: flex; flex: none; align-items: flex-start; gap: 8px; min-width: 0; }
.ui-artrc__panel-name { display: -webkit-box; flex: 1; min-width: 0; overflow: hidden; font-weight: 500; color: var(--ui-artrc-strong); overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.ui-artrc__panel-close { display: grid; flex: none; place-items: center; width: 20px; height: 20px; margin: -2px -3px -2px 0; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--ui-artrc-muted); cursor: pointer; transition: background-color 140ms ease, color 140ms ease; }
.ui-artrc__panel-close:hover { background: var(--ui-artrc-fill); color: var(--ui-artrc-ink); }
.ui-artrc__panel-close:focus-visible { outline: 2px solid var(--ui-artrc-focus); outline-offset: 2px; }
.ui-artrc__detail-meta { color: var(--ui-artrc-muted); font-size: 11px; }
.ui-artrc__panel-task { color: var(--ui-artrc-text); white-space: pre-wrap; overflow-wrap: anywhere; }




/* ----- The map: requests, the router, the agents ----- */
.ui-artrc__map { position: relative; display: grid; grid-template-columns: var(--ui-artrc-card-w) minmax(40px, 1fr) var(--ui-artrc-card-w) minmax(40px, 1fr) var(--ui-artrc-card-w); align-items: center; }
.ui-artrc__col { position: relative; z-index: 1; display: grid; align-content: center; gap: 10px; min-width: 0; }
.ui-artrc__col[data-col="in"] { grid-column: 1; }
.ui-artrc__col[data-col="hub"] { grid-column: 3; }
.ui-artrc__col[data-col="out"] { grid-column: 5; }
.ui-artrc__empty { padding: 10px; font-size: 12px; line-height: 16px; color: var(--ui-artrc-muted); }
/* ----- Lanes: the request on top, the router under it, the agents side by side, each with its inbox below ----- */
.ui-artrc__map[data-layout="lanes"] { grid-template-columns: minmax(0, 1fr); justify-items: center; align-items: start; row-gap: 32px; }
.ui-artrc__map[data-layout="lanes"] .ui-artrc__col { grid-column: 1; width: var(--ui-artrc-card-w); max-width: 100%; }
.ui-artrc__slot { position: relative; z-index: 1; display: grid; width: var(--ui-artrc-card-w); max-width: 100%; min-height: 0; }
/* An empty slot looks like a well something is placed into: the lanes' gray, a soft shadow inside */
.ui-artrc__slot-empty { display: grid; place-items: center; min-height: 40px; margin: 4px 0; padding: 0 14px; border-radius: 999px; background: var(--ui-artrc-lane); box-shadow: var(--ui-artrc-well); font-size: 12px; line-height: 16px; color: var(--ui-artrc-muted); white-space: nowrap; }
/* The agents side by side, their cards one height so every queue starts on the same line */
.ui-artrc__row { position: relative; z-index: 1; display: grid; grid-template-columns: repeat(var(--ui-artrc-n), minmax(0, 1fr)); grid-template-rows: auto auto; column-gap: 12px; row-gap: 0; width: 100%; max-width: calc(var(--ui-artrc-n) * 248px + (var(--ui-artrc-n) - 1) * 12px); }
.ui-artrc__lane { display: grid; grid-row: span 2; grid-template-rows: subgrid; min-width: 0; border-radius: calc(var(--aui-radius-lg, 10px) + 2px); background: var(--ui-artrc-card); box-shadow: var(--ui-artrc-shadow); }
.ui-artrc__lane > .ui-artrc__node { display: flex; flex-direction: column; min-width: 0; border-radius: calc(var(--aui-radius-lg, 10px) + 2px) calc(var(--aui-radius-lg, 10px) + 2px) 0 0; box-shadow: none; }
.ui-artrc__lane > .ui-artrc__node:hover, .ui-artrc__lane > .ui-artrc__node[data-open] { box-shadow: none; }
.ui-artrc__lane > .ui-artrc__node > :last-child { margin-top: auto; }
/* An agent's inbox: gray like Agent Handoff's lanes, the requests as cards, fading out at the bottom */
.ui-artrc__inbox { height: auto; max-height: 204px; padding: 4px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--ui-artrc-text) 24%, transparent) transparent; border-radius: 0 0 calc(var(--aui-radius-lg, 10px) + 2px) calc(var(--aui-radius-lg, 10px) + 2px); background: var(--ui-artrc-lane); -webkit-mask-image: linear-gradient(180deg, #000 calc(100% - 56px), transparent); mask-image: linear-gradient(180deg, #000 calc(100% - 56px), transparent); transition: opacity 300ms ease; }
.ui-artrc__inbox::-webkit-scrollbar { width: 5px; }
.ui-artrc__inbox::-webkit-scrollbar-thumb { border-radius: 999px; background: color-mix(in srgb, var(--ui-artrc-text) 24%, transparent); }
.ui-artrc__inbox::-webkit-scrollbar-track { background: transparent; }
.ui-artrc__inbox[data-dim] { opacity: 0.4; }
.ui-artrc__inbox-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 28px; padding: 0 5px 0 8px; font-size: 11.5px; font-weight: 500; color: var(--ui-artrc-muted); }
.ui-artrc__inbox-n, .ui-artrc__human-n { display: inline-flex; flex: none; align-items: center; justify-content: center; box-sizing: border-box; min-width: 18px; height: 18px; padding: 0 5px; border-radius: calc(var(--aui-radius-sm, 5px) + 1px); background: var(--ui-artrc-fill); font-size: 11px; font-weight: 500; line-height: 1; color: var(--ui-artrc-text); font-variant-numeric: tabular-nums; }
.ui-artrc__inbox-list { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.ui-artrc__inbox-empty { padding: 18px 0 20px; font-size: 12px; text-align: center; color: var(--ui-artrc-muted); }
.ui-artrc__mail { display: grid; gap: 3px; padding: 8px 10px; border-radius: var(--aui-radius-lg, 10px); background: var(--aui-surface, var(--ui-artrc-card)); box-shadow: 0 0 0 1px var(--ui-artrc-line), 0 1px 2px rgba(0, 0, 0, 0.04); cursor: pointer; animation: ui-artrc-drop 420ms var(--ui-artrc-ease) both; transition: box-shadow 200ms ease, opacity 300ms ease; }
.ui-artrc__mail:hover, .ui-artrc__mail[data-open] { box-shadow: 0 0 0 1px var(--aui-border-strong, rgba(0, 0, 0, 0.12)), 0 4px 14px -6px rgba(0, 0, 0, 0.12); }
.ui-artrc__mail:focus-visible { outline: 2px solid var(--ui-artrc-focus); outline-offset: -2px; }
.ui-artrc__mail[data-dim] { opacity: 0.4; }
.ui-artrc__mail-icon { display: grid; flex: none; place-items: center; width: 12px; color: var(--ui-artrc-muted); }
.ui-artrc__mail-icon > svg { width: 12px; height: 12px; }
.ui-artrc__mail-title { min-width: 0; overflow: hidden; font-size: 12px; font-weight: 450; line-height: 16px; color: var(--ui-artrc-ink); white-space: nowrap; text-overflow: ellipsis; }
.ui-artrc__mail-meta { display: flex; align-items: center; gap: 5px; min-width: 0; font-size: 11px; line-height: 15px; color: var(--ui-artrc-muted); }
.ui-artrc__mail-from { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ui-artrc__mail-meta > b { flex: none; margin-inline-start: auto; font-weight: 500; color: var(--ui-artrc-text); font-variant-numeric: tabular-nums; }
/* Its tags: quiet gray, or tinted with their own color */
.ui-artrc__mail-tags { display: flex; gap: 4px; min-width: 0; margin-top: 3px; overflow: hidden; }
.ui-artrc__mail-tag { flex: 0 1 auto; min-width: 0; height: 18px; padding: 0 6px; overflow: hidden; border-radius: calc(var(--aui-radius-sm, 5px) + 1px); background: var(--ui-artrc-fill); font-size: 10.5px; font-weight: 500; line-height: 18px; color: var(--ui-artrc-text); white-space: nowrap; text-overflow: ellipsis; }
.ui-artrc__mail-tag[data-color] { background: color-mix(in srgb, var(--ui-artrc-t) 12%, transparent); color: var(--ui-artrc-t); }
/* The people off to the right: a tag sitting on the line that fades out */
.ui-artrc__human { position: absolute; z-index: 2; display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: calc(var(--aui-radius-sm, 5px) + 1px); background: color-mix(in srgb, var(--ui-artrc-brand-fg) 11%, var(--ui-artrc-card)); font-size: 11px; font-weight: 500; line-height: 1; color: var(--ui-artrc-brand-fg); white-space: nowrap; transform: translateY(-50%); transition: opacity 300ms ease; }
.ui-artrc__human-more { display: grid; grid-template-columns: 0fr; opacity: 0; transition: grid-template-columns 320ms var(--ui-artrc-ease), opacity 200ms ease; }
.ui-artrc__human-n > span { display: block; padding-inline-start: 5px; }
.ui-artrc__human-more[data-on] { grid-template-columns: 1fr; opacity: 1; transition: grid-template-columns 320ms var(--ui-artrc-ease), opacity 240ms ease 80ms; }
.ui-artrc__human .ui-artrc__human-n { display: block; min-width: 0; height: auto; padding: 0; overflow: hidden; border-radius: 0; background: none; font-size: 11px; font-weight: 600; color: var(--ui-artrc-brand-fg); }
.ui-artrc__human[data-dim] { opacity: 0.4; }
.ui-artrc__mail-meta > b[data-warn] { color: var(--ui-artrc-warn-fg); }
/* The model with its maker's logo before it */
.ui-artrc__model { display: flex; align-items: center; gap: 4px; min-width: 0; }
.ui-artrc__model > span:last-child { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ui-artrc__model-logo { display: grid; flex: none; place-items: center; width: 10px; height: 10px; }
.ui-artrc__model-logo > :is(svg, img) { width: 10px; height: 10px; }
@keyframes ui-artrc-drop { from { opacity: 0; transform: translateY(-6px) scale(0.97); } }

/* Narrow: one column – the requests indented above the router, the agents hanging below it as in Agent Crew */
.ui-artrc:not([data-wide]) .ui-artrc__map { grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: stretch; }
.ui-artrc:not([data-wide]) .ui-artrc__col { grid-column: 1; }
.ui-artrc:not([data-wide]) .ui-artrc__col:not([data-col="hub"]) { padding-left: var(--ui-artrc-indent); }

/* The connectors fade with what they lead to; looking at one agent, the rest step back */
.ui-artrc__link, .ui-artrc__dot { transition: opacity 300ms ease; }
.ui-artrc__link[data-dim], .ui-artrc__dot[data-dim] { opacity: 0.2; }
.ui-artrc__node { transition: box-shadow 200ms ease, opacity 300ms ease; }
.ui-artrc__node[data-dim] { opacity: 0.4; }
/* A request that is through reads a little quieter */
.ui-artrc__node[data-kind="request"][data-rest] .ui-artrc__name { color: var(--ui-artrc-text); }
/* The channel in the request's tile, in the quiet ink */
.ui-artrc__avatar { color: var(--ui-artrc-text); }
.ui-artrc__mark[data-person] i { background: var(--ui-artrc-ink); }

/* Why it went there: every agent's score as a bar in its color */
.ui-artrc__scores { display: grid; gap: 2px; padding: 6px 0; border-block: 0.5px solid var(--ui-artrc-line); }
.ui-artrc__score { display: grid; grid-template-columns: 16px minmax(0, 1fr) 56px 30px; align-items: center; gap: 8px; min-width: 0; height: 26px; margin: 0; padding: 0 6px; border: 0; border-radius: calc(var(--aui-radius-sm, 5px) + 1px); background: none; font: inherit; font-size: 12px; line-height: 16px; color: var(--ui-artrc-text); text-align: left; }
button.ui-artrc__score { cursor: pointer; transition: background-color 140ms ease; }
button.ui-artrc__score:hover { background: var(--ui-artrc-fill); }
button.ui-artrc__score:focus-visible { outline: 2px solid var(--ui-artrc-focus); outline-offset: -2px; }
.ui-artrc__score[data-to] { color: var(--ui-artrc-strong); font-weight: 500; }
.ui-artrc__score[data-unscored] { grid-template-columns: 16px minmax(0, 1fr) auto; }
.ui-artrc__score-mark { display: grid; place-items: center; width: 16px; height: 16px; }
.ui-artrc__score-mark .ui-artrc__mark { transform: scale(0.75); }
.ui-artrc__score-name { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.ui-artrc__score-bar { overflow: hidden; height: 3px; border-radius: 2px; background: var(--ui-artrc-fill); }
.ui-artrc__score-bar i { display: block; height: 100%; border-radius: inherit; background: var(--ui-artrc-c); animation: ui-artrc-grow 520ms var(--ui-artrc-ease) both; }
.ui-artrc__score-num { font-size: 11px; color: var(--ui-artrc-muted); text-align: right; font-variant-numeric: tabular-nums; }
.ui-artrc__decision { display: grid; gap: 4px; margin: 0; }
.ui-artrc__decision dt { margin-top: 4px; color: var(--ui-artrc-strong); font-weight: 500; }
.ui-artrc__decision dd { margin: 0; color: var(--ui-artrc-text); white-space: pre-wrap; overflow-wrap: anywhere; }
@keyframes ui-artrc-grow { from { width: 0; } }

/* The map comes in: cards rise in, the connectors draw themselves – as in Agent Crew */
.ui-artrc__node { animation: ui-artrc-in 380ms var(--ui-artrc-ease) both; }
.ui-artrc__link { stroke-dasharray: 1 1; animation: ui-artrc-draw 520ms var(--ui-artrc-ease) 120ms both; }

.ui-artrc__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

@keyframes ui-artrc-in { from { opacity: 0; transform: translateY(6px) scale(0.98); } }
@keyframes ui-artrc-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
@keyframes ui-artrc-pop { from { opacity: 0; transform: translateY(-4px) scale(0.98); } }
@keyframes ui-artrc-pop-up { from { opacity: 0; transform: translateY(4px) scale(0.98); } }
@keyframes ui-artrc-pop-right { from { opacity: 0; transform: translateX(-4px) scale(0.98); } }
@keyframes ui-artrc-pop-left { from { opacity: 0; transform: translateX(4px) scale(0.98); } }
@keyframes ui-artrc-pixel { 0%, 100% { opacity: 1; } 50% { opacity: 0.2; } }
@keyframes ui-artrc-shine { from { background-position: 100% 0; } to { background-position: 0 0; } }
@keyframes ui-artrc-spin { to { transform: rotate(360deg); } }
/* Arrives at full strength at the edge, rises across the card while it fades */
@keyframes ui-artrc-got { 0%, 30% { opacity: 1; } 100% { opacity: 0; } }
@keyframes ui-artrc-gf-color { 0% { transform: translate(0, 0) scale(1, 1); } 100% { transform: translate(${u(-120)}, ${u(-860)}) scale(1.08, 2); } }
@keyframes ui-artrc-gf-light { 0% { transform: translate(0, 0) scale(1, 1); } 100% { transform: translate(${u(-100)}, ${u(-760)}) scale(1.04, 1.8); } }

/* Touch screens: the close button and the score rows big enough to tap */
@media (hover: none) and (pointer: coarse) {
  .ui-artrc__panel-close { width: 32px; height: 32px; margin: -8px -8px -8px 0; }
  .ui-artrc__score { height: 36px; }
}

@media (prefers-reduced-motion: reduce) {
  .ui-artrc *, .ui-artrc *::before, .ui-artrc *::after { animation: none !important; transition: none !important; }
  .ui-artrc__act[data-live] { background: none; -webkit-text-fill-color: currentColor; }
  .ui-artrc__got { display: none; }
}

/* Dark mode: follows a .dark class or data-theme="dark" on any ancestor, e.g. <html> */
:where(.dark, [data-theme="dark"]) .ui-artrc {
  --ui-artrc-card: var(--aui-surface, #1c1c1e);
  --ui-artrc-strong: var(--aui-ink, #ffffff);
  --ui-artrc-ink: var(--aui-ink, rgba(255, 255, 255, 0.9));
  --ui-artrc-text: var(--aui-muted, rgba(255, 255, 255, 0.62));
  --ui-artrc-muted: var(--aui-muted, rgba(255, 255, 255, 0.56));
  --ui-artrc-line: var(--aui-border, rgba(255, 255, 255, 0.08));
  --ui-artrc-fill: var(--aui-subtle, rgba(255, 255, 255, 0.07));
  --ui-artrc-tag: rgba(255, 255, 255, 0.05);
  --ui-artrc-lane: var(--aui-subtle, #161618);
  --ui-artrc-ghost: rgba(255, 255, 255, 0.2);
  --ui-artrc-pink-fg: var(--aui-pink, #f06db5);
  --ui-artrc-pop-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.12), 0 20px 44px -12px rgba(0, 0, 0, 0.75), 0 6px 14px -4px rgba(0, 0, 0, 0.5), 0 1px 2px rgba(0, 0, 0, 0.4);
  --ui-artrc-pink-bg: color-mix(in srgb, var(--aui-pink, #f06db5) 16%, transparent);
  --ui-artrc-well: inset 0 1px 4px rgba(0, 0, 0, 0.5), inset 0 0 0 1px rgba(255, 255, 255, 0.05);
  --ui-artrc-blue: rgba(77, 141, 255, 0.85);
  --ui-artrc-link: rgba(79, 176, 254, 0.55);
  --ui-artrc-light: #4fb0fe;
  --ui-artrc-brand-bg: rgba(79, 176, 254, 0.14);
  --ui-artrc-brand-fg: #6cbcff;
  --ui-artrc-ok-bg: rgba(70, 200, 120, 0.14);
  --ui-artrc-ok-fg: #6fd398;
  --ui-artrc-warn-bg: rgba(255, 170, 60, 0.16);
  --ui-artrc-warn-fg: #ffb35c;
  --ui-artrc-danger-bg: rgba(255, 90, 70, 0.15);
  --ui-artrc-danger-fg: #ff7a6b;
  --ui-artrc-orange: #f2a15c;
  --ui-artrc-red: #ff6b61;
  --ui-artrc-focus: rgba(77, 141, 255, 0.8);
  --ui-artrc-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.08), 0 1px 2px rgba(0, 0, 0, 0.4);
}
/* On a dark card the white layer would wash the floor out – it only lifts it a little */
:where(.dark, [data-theme="dark"]) .ui-artrc__gf--light { opacity: 0.2; }
:where(.dark, [data-theme="dark"]) .ui-artrc { --ui-artrc-floor-veil: transparent; }
`;
