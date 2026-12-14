// components/ui/agent-activity-log-clean.tsx
// affectUI Pro · https://www.affectui.com/license
"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/*
 * Agent Activity Log – everything an agent did on a run, as a log you read like a story, in a single self-contained file.
 *   · one sentence per entry on a blue rail: the agent's mark and name, what it did, the file or tool as a chip, and when
 *   · when the agent hands work to sub-agents, the rail forks – each sub-agent gets a lane of its own, running side by side
 *     with the main one – and joins back in where its work is merged
 *   · a message comes with its words in a quote; a question waits with Approve and Not now, right in the log
 *   · entries sit under small labels – the phase of the run, or the day
 *   · the entry the agent works on now: a dark blue dot with a soft pulse, a shimmer on its words, a twinkling mark
 * The styles are injected below, so no extra files are needed.
 */

export type ActivityKind = "read" | "edit" | "tool" | "message" | "test" | "ask" | "done" | "error";

export type ActivityAgent = {
  id: string;
  name: string;
  /** The agent's color for its mark. One agent alone is blue */
  color?: string;
  /** A person, not an agent – drawn as the full mark in the ink color */
  person?: boolean;
};

export type ActivityChip = {
  label: string;
  /** A small mark before the label – e.g. a file icon or the logo of the tool */
  icon?: ReactNode;
  /** Opens in a new tab */
  href?: string;
};

export type ActivityEntry = {
  id: string;
  /** What kind of thing happened – read for screen readers; "ask" gets Approve and Not now, "error" a red dot */
  kind: ActivityKind;
  /** Who did it – an id from `agents`. Leave out for the system, e.g. "Deployed" */
  agent?: string;
  /** What happened, in a few words after the name – e.g. "edited" */
  action: string;
  /** The file, tool, thread or PR it happened to */
  chip?: ActivityChip;
  /** A few words after the chip – e.g. "to production" or "+84 −12" */
  after?: string;
  /** The words of a message or question, shown as a quote. @names are picked out */
  quote?: string;
  /** A small badge at the end – e.g. "4 of 12 failed". Red when the entry failed, else green */
  badge?: string;
  /** "running" while the agent still works on it – defaults to "done" */
  status?: "running" | "done" | "failed";
  /** For an "ask": what you answered. Without one, the question shows Approve and Not now */
  answer?: "approved" | "denied";
  /** When it happened – a Date or ms since 1970 */
  at?: Date | number;
  /** The label it sits under – e.g. "Plan" or "Today". Entries in a row with the same group share one label */
  group?: string;
  /**
   * The sub-agent's thread it belongs to – leave out for the main run. A thread forks off the main entry right before
   * its first entry, and runs in a lane of its own until a main entry merges it
   */
  thread?: string;
  /** On a main entry: the threads whose work it merges – their lanes join back in here */
  merges?: string[];
};

export type AgentActivityLogProps = {
  entries: ActivityEntry[];
  agents?: ActivityAgent[];
  /** Answer a question – Approve or Not now. Without it, questions show no buttons */
  onAnswer?: (entry: ActivityEntry, answer: "approved" | "denied") => void;
  /** Shown on top – defaults to "Activity" */
  title?: string;
  /** What the run is for, next to the title – e.g. "Ship the pricing page" */
  task?: string;
  /** Formats a time – defaults to 9:12 AM */
  formatTime?: (at: Date) => string;
  /** Shown when there are no entries */
  empty?: string;
  className?: string;
};

/* ---------- Helpers ---------- */

const KIND_LABEL: Record<ActivityKind, string> = { read: "读取", edit: "编辑", tool: "工具", message: "消息", test: "测试", ask: "问题", done: "已完成", error: "失败" };

/** Where the first lane sits, how far apart the lanes are, and the room between the last lane and the words */
const RAIL = 5;
const LANE = 14;
/** A color from the outside: one the browser can't read falls back to the default blue */
const okColor = (c?: string) => (c && (typeof window === "undefined" || window.CSS?.supports("color", c)) ? c : undefined);
const GAP = 14;
/** Where the dot sits in a row: in the middle of the first line */
const DOT_Y = 12;
/** How far down a fork bends out into its lane – and a join bends back in */
const BEND = 18;
/** How far a fork goes straight down before it bends – and a join after */
const STEM = 9;

const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const clock = (d: Date) => time.format(d);
/** A time from the outside: an invalid Date or NaN counts as not given */
const toDate = (at: Date | number | undefined) => {
  if (at === undefined || at === null) return undefined;
  const d = at instanceof Date ? at : new Date(at);
  return Number.isFinite(d.getTime()) ? d : undefined;
};

type Placed = {
  e: ActivityEntry;
  i: number;
  lane: number;
  /** The entry it follows on the rail: the one before in its thread – or, for a thread's first, the main entry it forks from */
  from?: number;
  /** Threads whose last entry joins back into this one */
  joins: number[];
};

/**
 * Lanes for the rail: the main run on the first, every sub-agent's thread on the first lane that's free from its fork to
 * its merge. A thread forks off the main entry right before its first entry and joins the main entry that merges it
 */
function layout(entries: ActivityEntry[]): Placed[] {
  const placed: Placed[] = entries.map((e, i) => ({ e, i, lane: 0, joins: [] }));
  const threads = new Map<string, number[]>();
  entries.forEach((e, i) => {
    if (!e.thread) return;
    const list = threads.get(e.thread);
    if (list) list.push(i);
    else threads.set(e.thread, [i]);
  });
  const mainBefore = (i: number) => {
    for (let k = i - 1; k >= 0; k--) if (!entries[k].thread) return k;
    return undefined;
  };
  // The main entry that merges a thread – one after its last entry
  const mergedBy = (id: string, last: number) => {
    for (let k = last + 1; k < entries.length; k++) if (!entries[k].thread && entries[k].merges?.includes(id)) return k;
    return undefined;
  };
  // Main entries follow the main entry before them
  let prev: number | undefined;
  entries.forEach((e, i) => {
    if (e.thread) return;
    placed[i].from = prev;
    prev = i;
  });
  // Threads in the order they start: each takes the first lane free over its whole span
  const busy: { lane: number; from: number; to: number }[] = [];
  [...threads].forEach(([id, rows]) => {
    const first = rows[0];
    const last = rows[rows.length - 1];
    const fork = mainBefore(first);
    const join = mergedBy(id, last);
    const from = fork ?? first;
    const to = join ?? Infinity;
    let lane = 1;
    while (busy.some((b) => b.lane === lane && b.from < to && from < b.to)) lane++;
    busy.push({ lane, from, to });
    rows.forEach((r, k) => {
      placed[r].lane = lane;
      placed[r].from = k === 0 ? fork : rows[k - 1];
    });
    if (join !== undefined) placed[join].joins.push(last);
  });
  return placed;
}

/** Narrow cards put the lanes closer together, so the words keep their room */
const LANE_NARROW = 9;
const NARROW = 400;

/** From one dot to the next: straight down a lane, out into a new lane under a fork, or back in above a join */
function wire(x0: number, y0: number, x1: number, y1: number, join: boolean) {
  if (x0 === x1) return `M${x0} ${y0}V${y1}`;
  // A short straight stem under a fork's dot and above a join's, so the bend leaves and lands cleanly
  if (join) {
    const e = Math.max(y0, y1 - STEM);
    const b = Math.max(y0, e - BEND);
    return `M${x0} ${y0}V${b}C${x0} ${b + BEND * 0.5} ${x1} ${e - BEND * 0.55} ${x1} ${e}V${y1}`;
  }
  const t = Math.min(y1, y0 + STEM);
  const b = Math.min(y1, t + BEND);
  return `M${x0} ${y0}V${t}C${x0} ${t + BEND * 0.55} ${x1} ${b - BEND * 0.5} ${x1} ${b}V${y1}`;
}

const WAVE = [0, 120, 240, 120, 240, 360, 240, 360, 480];
/** An agent's own 3×3 pattern, mirrored left to right, from its id – never fewer than five squares */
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

/** An agent's mark: a small pixel pattern of its own, in its color – it twinkles while the agent writes. `full` is a person */
function Mark({ id, color, busy, full }: { id: string; color?: string; busy?: boolean; full?: boolean }) {
  const cells = full ? [1, 1, 1, 1, 1, 1, 1, 1, 1] : pattern(id);
  return (
    <span className="ui-aalc__mark" data-busy={busy || undefined} data-full={full || undefined} style={color ? ({ "--ui-aalc-agent": color } as CSSProperties) : undefined} aria-hidden="true">
      {cells.map((on, i) => (
        <i key={i} data-on={on ? "" : undefined} style={{ animationDelay: `${WAVE[i]}ms` }} />
      ))}
    </span>
  );
}

/** The words of a quote, with @names picked out */
function Quote({ text }: { text: string }) {
  const parts = text.split(/(@[\p{L}\p{N}_.-]+)/u);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("@") && p.length > 1 ? (
          <span key={i} className="ui-aalc__at">
            {p}
          </span>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

/** How long a new piece of rail takes to draw, and how long the spark is, as a share of the piece */
const DRAW = 360;
const SPARK = 0.5;
const SLICES = 10;

/**
 * A spark on a new piece of rail: a short stroke made of slices, full at its head and fading to nothing at its tail,
 * that runs along the piece as it draws and slides off its end
 */
function Spark({ d }: { d: string }) {
  const l = SPARK / SLICES;
  return (
    <g className="ui-aalc__spark">
      {Array.from({ length: SLICES }, (_, i) => (
        <path
          key={i}
          d={d}
          pathLength={1}
          style={{ strokeDasharray: `${l} 3`, strokeOpacity: 1 - i / SLICES, "--a": `${l * (i + 1)}`, "--b": `${l * (i + 1) - 1 - SPARK}` } as CSSProperties}
        />
      ))}
    </g>
  );
}

/* ---------- The log ---------- */

export function AgentActivityLog({ entries, agents = [], onAnswer, title = "Activity", task, formatTime = clock, empty = "Nothing happened yet", className }: AgentActivityLogProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [ys, setYs] = useState<number[]>([]);
  const [lane, setLane] = useState(LANE);
  const xOf = (l: number) => RAIL + l * lane;
  /** Rail pieces seen so far, and the ones that arrived after the first draw – those get a spark */
  const known = useRef(new Set<string>());
  const sparked = useRef(new Set<string>());
  const drawn = useRef(false);
  const count = entries.length;

  const placed = layout(entries);
  const lanes = Math.max(1, ...placed.map((p) => p.lane + 1));
  const running = entries.some((e) => e.status === "running");

  // Where every dot sits – the rows wrap and hold quotes, so they're measured, and again when anything resizes
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => {
      const rows = el.querySelectorAll<HTMLElement>(".ui-aalc__entry");
      const next = [...rows].map((r) => r.offsetTop + DOT_Y);
      setYs((prev) => (prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next));
      setLane(el.clientWidth < NARROW ? LANE_NARROW : LANE);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });

  // A new entry arrives at the bottom: follow it, unless the reader scrolled up to read
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !pinned.current) return;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
  }, [count]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => (pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40);
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [count > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = new Map(agents.map((a) => [a.id, a]));
  const solo = agents.filter((a) => !a.person).length <= 1;

  // The rail's pieces: from each dot to the next one in its lane, out of a fork, back into a join. Only what is measured
  const segs: { key: string; d: string; fresh: boolean }[] = [];
  const add = (key: string, d: string) => {
    // Pieces there when the log first draws stay still – only ones that come later draw in, with a spark running ahead
    if (!known.current.has(key)) {
      known.current.add(key);
      if (drawn.current) sparked.current.add(key);
    }
    segs.push({ key, d, fresh: sparked.current.has(key) });
  };
  placed.forEach((p) => {
    if (ys[p.i] === undefined) return;
    if (p.from !== undefined && ys[p.from] !== undefined) {
      const f = placed[p.from];
      add(`${f.e.id}>${p.e.id}`, wire(xOf(f.lane), ys[f.i], xOf(p.lane), ys[p.i], false));
    }
    p.joins.forEach((j) => {
      const f = placed[j];
      if (ys[f.i] !== undefined) add(`${f.e.id}>>${p.e.id}`, wire(xOf(f.lane), ys[f.i], xOf(p.lane), ys[p.i], true));
    });
  });
  const freshDots = new Set(placed.filter((p) => ys[p.i] !== undefined && p.from !== undefined && sparked.current.has(`${placed[p.from].e.id}>${p.e.id}`)).map((p) => p.e.id));
  if (ys.length > 0) drawn.current = true;

  return (
    <div className={["ui-aalc", className].filter(Boolean).join(" ")}>
      <style href="ui-agent-activity-log-clean" precedence="default">
        {CSS}
      </style>
      <div className="ui-aalc__head">
        <span className="ui-aalc__title">{title}</span>
        {task && <span className="ui-aalc__task">{task}</span>}
        <span className="ui-aalc__sum" aria-live="polite">
          {running ? <span className="ui-aalc__live">执行中</span> : `${count} 条记录`}
        </span>
      </div>

      {count === 0 ? (
        <p className="ui-aalc__empty">{empty}</p>
      ) : (
        <div ref={scroller} className="ui-aalc__scroll" tabIndex={0} role="region" aria-label={`${title}${task ? ` – ${task}` : ""}`}>
          <div ref={list} className="ui-aalc__list" style={{ "--ui-aalc-gutter": `${xOf(lanes - 1) + RAIL + GAP}px` } as CSSProperties}>
            {/* The rail: a blue line through the main run, lanes forking off for sub-agents and joining back in */}
            <svg className="ui-aalc__rail" width={xOf(lanes - 1) + RAIL + 2} height="100%" aria-hidden="true">
              {segs.map((g) => (
                <path key={g.key} className="ui-aalc__wire" data-new={g.fresh || undefined} d={g.d} pathLength={1} />
              ))}
              {segs.map((g) => (g.fresh ? <Spark key={`${g.key}-spark`} d={g.d} /> : null))}
              {placed.map((p) => {
                if (ys[p.i] === undefined) return null;
                const live = p.e.status === "running";
                const failed = p.e.status === "failed" || p.e.kind === "error";
                const head = live || (!running && p.i === count - 1);
                return (
                  <g key={`${p.e.id}-dot`} className="ui-aalc__dot" data-new={freshDots.has(p.e.id) || undefined} data-head={head || undefined} data-failed={failed || undefined}>
                    {live && <circle className="ui-aalc__pulse" cx={xOf(p.lane)} cy={ys[p.i]} r={4} />}
                    <circle cx={xOf(p.lane)} cy={ys[p.i]} r={4} />
                  </g>
                );
              })}
            </svg>

            {placed.map((p, idx) => {
              const e = p.e;
              const prevGroup = idx > 0 ? placed[idx - 1].e.group : undefined;
              const label = e.group && e.group !== prevGroup ? e.group : undefined;
              const agent = e.agent !== undefined ? byId.get(e.agent) ?? { id: e.agent, name: e.agent || "Agent" } : undefined;
              const color = agent && !agent.person && !solo ? okColor(agent.color) : undefined;
              const at = toDate(e.at);
              const live = e.status === "running";
              const failed = e.status === "failed" || e.kind === "error";
              const open = e.kind === "ask" && !e.answer && !live;
              const Chip = e.chip?.href ? "a" : "span";
              return (
                <Fragment key={e.id}>
                  {label && (
                    <h3 className="ui-aalc__group" dir="auto">
                      {label}
                    </h3>
                  )}
                  <div className="ui-aalc__entry" data-status={e.status ?? "done"}>
                    <div className="ui-aalc__body">
                      <p className="ui-aalc__line">
                        <span className="ui-aalc__sr">{KIND_LABEL[e.kind] ?? "Event"}: </span>
                        {agent ? (
                          <span className="ui-aalc__who">
                            <Mark id={agent.id} color={color} busy={live} full={agent.person} />
                            <span className="ui-aalc__name" dir="auto" title={agent.name || undefined}>
                              {agent.name || "Agent"}
                            </span>
                          </span>
                        ) : null}{" "}
                        <span className="ui-aalc__action" data-system={agent ? undefined : ""} dir="auto">
                          {e.action}
                        </span>{" "}
                        {e.chip && (
                          <>
                            <Chip className="ui-aalc__chip" {...(e.chip.href ? { href: e.chip.href, target: "_blank", rel: "noopener noreferrer" } : {})}>
                              {e.chip.icon && <span className="ui-aalc__chip-icon">{e.chip.icon}</span>}
                              <span className="ui-aalc__chip-label" dir="auto" title={e.chip.label}>
                                {e.chip.label}
                              </span>
                            </Chip>{" "}
                          </>
                        )}
                        {e.after && (
                          <>
                            <span className="ui-aalc__after" dir="auto">
                              {e.after}
                            </span>{" "}
                          </>
                        )}
                        {e.badge && (
                          <span className="ui-aalc__badge" data-failed={failed || undefined} dir="auto" title={e.badge}>
                            {e.badge}
                          </span>
                        )}
                      </p>
                      {e.quote !== undefined && e.quote !== "" && (
                        <blockquote className="ui-aalc__quote" dir="auto">
                          <Quote text={e.quote} />
                        </blockquote>
                      )}
                      {e.kind === "ask" && e.answer && <p className="ui-aalc__answer">{e.answer === "approved" ? "You approved" : "You said not now"}</p>}
                      {open && onAnswer && (
                        <div className="ui-aalc__actions">
                          <button type="button" className="ui-aalc__btn" data-primary="" onClick={() => onAnswer(e, "approved")}>
                            Approve
                          </button>
                          <button type="button" className="ui-aalc__btn" onClick={() => onAnswer(e, "denied")}>
                            Not now
                          </button>
                        </div>
                      )}
                    </div>
                    {at && (
                      <time className="ui-aalc__time" dateTime={at.toISOString()}>
                        {formatTime(at)}
                      </time>
                    )}
                  </div>
                </Fragment>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default AgentActivityLog;

/* ---------- Styles ---------- */

const CSS = `
.ui-aalc {
  --ui-aalc-card: #ffffff;
  --ui-aalc-strong: var(--aui-ink, #000000);
  --ui-aalc-ink: var(--aui-ink, rgba(0, 0, 0, 0.88));
  --ui-aalc-text: var(--aui-muted, rgba(0, 0, 0, 0.61));
  --ui-aalc-muted: var(--aui-muted, rgba(0, 0, 0, 0.45));
  --ui-aalc-faint: var(--aui-placeholder, rgba(0, 0, 0, 0.27));
  --ui-aalc-sheet: var(--aui-subtle, rgba(0, 0, 0, 0.04));
  --ui-aalc-chip: var(--aui-subtle, rgba(0, 0, 0, 0.05));
  --ui-aalc-link: #83c7fe;
  --ui-aalc-dot: #83c7fe;
  --ui-aalc-head: var(--aui-info, #0070d6);
  --ui-aalc-agent: rgba(0, 96, 226, 0.78);
  --ui-aalc-mention: var(--aui-info, #0070d6);
  --ui-aalc-green: #1f8a3b;
  --ui-aalc-green-bg: color-mix(in srgb, #2fb24c 11%, transparent);
  --ui-aalc-red: var(--aui-danger, #c4320a);
  --ui-aalc-red-dot: var(--aui-red, #f04438);
  --ui-aalc-red-bg: color-mix(in srgb, var(--aui-red, #f04438) 9%, transparent);
  --ui-aalc-focus: var(--aui-focus, rgba(0, 96, 226, 0.7));
  --ui-aalc-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.06), 0 1px 1px -1px rgba(0, 0, 0, 0.1), 0 1px 2px 0 rgba(0, 0, 0, 0.05);
  --ui-aalc-max: 440px;
  --ui-aalc-ease: cubic-bezier(0.32, 0.72, 0.24, 1);
  position: relative;
  box-sizing: border-box;
  display: grid;
  width: 100%;
  border-radius: calc(var(--aui-radius-lg, 10px) + 2px);
  background: var(--aui-surface, var(--ui-aalc-card));
  box-shadow: var(--aui-shadow-card, var(--ui-aalc-shadow));
  container: ui-aalc / inline-size;
  font-family: var(--aui-font, "Inter", "InterVariable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: 13px;
  font-weight: 400;
  line-height: 24px;
  color: var(--ui-aalc-text);
  text-align: left;
  -webkit-font-smoothing: antialiased;
}
.ui-aalc *, .ui-aalc *::before, .ui-aalc *::after { box-sizing: border-box; }
.ui-aalc svg { display: block; flex: none; }
.ui-aalc__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* ----- On top: the title, what the run is for, and how many events – or that it works ----- */
.ui-aalc__head { display: flex; align-items: baseline; gap: 8px; min-width: 0; padding: 12px 16px 4px; }
.ui-aalc__title { flex: none; max-width: 60%; overflow: hidden; color: var(--ui-aalc-strong); font-weight: 500; white-space: nowrap; text-overflow: ellipsis; }
.ui-aalc__task { flex: 1 1 0; min-width: 0; overflow: hidden; color: var(--ui-aalc-muted); white-space: nowrap; text-overflow: ellipsis; }
.ui-aalc__sum { flex: none; margin-left: auto; color: var(--ui-aalc-muted); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ui-aalc__live {
  background: linear-gradient(90deg, var(--ui-aalc-muted) 0 40%, var(--ui-aalc-faint) 50%, var(--ui-aalc-muted) 60% 100%) 0 0 / 250% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: ui-aalc-shine 1100ms linear infinite;
}
.ui-aalc__empty { margin: 0; padding: 28px 16px 32px; color: var(--ui-aalc-muted); text-align: center; }

/* ----- The log: scrolls when it gets long, follows new entries, and fades out under the title ----- */
.ui-aalc__scroll {
  max-height: var(--ui-aalc-max);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px 16px 14px;
  scrollbar-width: thin;
  -webkit-mask: linear-gradient(transparent, #000 10px, #000 calc(100% - 10px), transparent);
  mask: linear-gradient(transparent, #000 10px, #000 calc(100% - 10px), transparent);
}
/* The fade would cut a ring on the log itself – the card wears it */
.ui-aalc__scroll:focus-visible { outline: none; }
.ui-aalc:has(.ui-aalc__scroll:focus-visible) { outline: 2px solid var(--ui-aalc-focus); outline-offset: 2px; }
.ui-aalc__list { position: relative; }

/* ----- The rail: blue dots, blue lines, lanes forking off for sub-agents and joining back in ----- */
.ui-aalc__rail { position: absolute; top: 0; left: 0; overflow: visible; pointer-events: none; }
.ui-aalc__wire { fill: none; stroke: var(--ui-aalc-link); stroke-width: 1.5; stroke-linecap: round; }
/* A new piece draws itself out, the spark running at its tip */
.ui-aalc__wire[data-new] { stroke-dasharray: 1 1; animation: ui-aalc-draw ${DRAW}ms cubic-bezier(0.45, 0, 0.25, 1) both; }
.ui-aalc__spark { filter: blur(0.4px) drop-shadow(0 0 2.5px var(--ui-aalc-head)); }
.ui-aalc__spark > path {
  fill: none;
  stroke: var(--ui-aalc-head);
  stroke-width: 1.5;
  stroke-linecap: butt;
  stroke-dashoffset: var(--b);
  animation: ui-aalc-spark ${Math.round(DRAW * 1.35)}ms cubic-bezier(0.45, 0, 0.25, 1) both;
}
.ui-aalc__dot { transform-box: fill-box; transform-origin: center; }
/* A new dot lands as the line reaches it */
.ui-aalc__dot[data-new] { animation: ui-aalc-pop 160ms var(--ui-aalc-ease) ${Math.round(DRAW * 0.8)}ms both; }
.ui-aalc__dot circle { fill: var(--ui-aalc-dot); stroke: var(--aui-surface, var(--ui-aalc-card)); stroke-width: 2; transition: fill 200ms ease; }
.ui-aalc__dot[data-head] circle { fill: var(--ui-aalc-head); }
.ui-aalc__dot[data-failed] circle { fill: var(--ui-aalc-red-dot); }
/* The entry the agent works on: a soft ring breathes out of its dot */
.ui-aalc__dot circle.ui-aalc__pulse { fill: var(--ui-aalc-head); stroke: none; transform-box: fill-box; transform-origin: center; animation: ui-aalc-pulse 1400ms ease-out infinite; }

/* ----- One sentence per entry, the time on the right ----- */
.ui-aalc__entry {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: 12px;
  padding: 0 0 12px var(--ui-aalc-gutter);
  transition: padding-left 260ms var(--ui-aalc-ease);
  animation: ui-aalc-in 240ms var(--ui-aalc-ease) both;
}
.ui-aalc__group {
  margin: 6px 0 6px var(--ui-aalc-gutter);
  color: var(--ui-aalc-muted);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 18px;
  transition: margin-left 260ms var(--ui-aalc-ease);
  animation: ui-aalc-in 240ms var(--ui-aalc-ease) both;
}
.ui-aalc__entry + .ui-aalc__group { margin-top: 10px; }
.ui-aalc__body { min-width: 0; }
.ui-aalc__line { margin: 0; overflow-wrap: anywhere; }
.ui-aalc__who { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; vertical-align: top; }
.ui-aalc__name { min-width: 0; overflow: hidden; color: var(--ui-aalc-ink); font-weight: 500; white-space: nowrap; text-overflow: ellipsis; }
.ui-aalc__action, .ui-aalc__after { color: var(--ui-aalc-text); }
.ui-aalc__action[data-system] { color: var(--ui-aalc-ink); font-weight: 500; }
.ui-aalc__time { color: var(--ui-aalc-muted); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
/* The entry the agent works on: a light band sweeps once over the whole row – words, mark, chip and time – while the
   dot keeps pulsing and the mark keeps twinkling */
.ui-aalc__entry[data-status="running"] {
  -webkit-mask: linear-gradient(90deg, #000 0 40%, rgba(0, 0, 0, 0.3) 50%, #000 60% 100%) 0 0 / 250% 100%;
  mask: linear-gradient(90deg, #000 0 40%, rgba(0, 0, 0, 0.3) 50%, #000 60% 100%) 0 0 / 250% 100%;
  animation: ui-aalc-in 240ms var(--ui-aalc-ease) both, ui-aalc-sweep 560ms cubic-bezier(0.4, 0, 0.6, 1) 40ms both;
}

/* The file, tool or thread – a quiet gray chip */
.ui-aalc__chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  height: 22px;
  margin-block: 1px;
  padding: 0 7px 0 6px;
  border-radius: 6px;
  background: var(--ui-aalc-chip);
  color: var(--ui-aalc-ink);
  font-size: 12.5px;
  text-decoration: none;
  vertical-align: top;
}
a.ui-aalc__chip { cursor: pointer; transition: background-color 150ms ease; }
a.ui-aalc__chip:hover { background: color-mix(in srgb, var(--ui-aalc-chip), var(--ui-aalc-strong) 5%); }
a.ui-aalc__chip:focus-visible { outline: 2px solid var(--ui-aalc-focus); outline-offset: 2px; }
.ui-aalc__chip-icon { display: grid; flex: none; place-items: center; width: 13px; height: 13px; color: var(--ui-aalc-text); }
.ui-aalc__chip-icon > svg { width: 13px; height: 13px; }
.ui-aalc__chip-label { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }

.ui-aalc__badge { display: inline-block; max-width: 100%; height: 20px; margin-block: 2px; padding: 0 7px; overflow: hidden; border-radius: 6px; background: var(--ui-aalc-green-bg); color: var(--ui-aalc-green); font-size: 12px; font-weight: 500; line-height: 20px; white-space: nowrap; text-overflow: ellipsis; vertical-align: top; animation: ui-aalc-in 200ms var(--ui-aalc-ease) both; }
.ui-aalc__badge[data-failed] { background: var(--ui-aalc-red-bg); color: var(--ui-aalc-red); }

/* A message or question: its words on a light gray sheet */
.ui-aalc__quote { margin: 6px 0 2px; padding: 8px 12px; border-radius: 8px; background: var(--ui-aalc-sheet); color: var(--ui-aalc-ink); line-height: 20px; overflow-wrap: anywhere; animation: ui-aalc-in 240ms var(--ui-aalc-ease) 40ms both; }
.ui-aalc__at { color: var(--ui-aalc-mention); }

/* A question: Approve and Not now, then what you answered */
.ui-aalc__actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; animation: ui-aalc-in 240ms var(--ui-aalc-ease) 70ms both; }
.ui-aalc__btn { height: 26px; padding: 0 11px; border: 0; border-radius: 7px; background: var(--ui-aalc-chip); color: var(--ui-aalc-ink); font: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer; transition: transform 120ms ease, opacity 150ms ease; }
.ui-aalc__btn[data-primary] { background: var(--ui-aalc-strong); color: var(--aui-surface, var(--ui-aalc-card)); }
.ui-aalc__btn:hover { opacity: 0.85; }
.ui-aalc__btn:active { transform: scale(0.97); }
.ui-aalc__btn:focus-visible { outline: 2px solid var(--ui-aalc-focus); outline-offset: 2px; }
.ui-aalc__answer { margin: 2px 0 0; color: var(--ui-aalc-muted); font-size: 12px; line-height: 20px; animation: ui-aalc-in 200ms var(--ui-aalc-ease) both; }

/* The agent's mark: a 3×3 pixel pattern of its own – it twinkles while the agent writes */
.ui-aalc__mark { display: grid; flex: none; grid-template-columns: repeat(3, 3px); grid-auto-rows: 3px; gap: 1.5px; place-content: center; width: 16px; height: 16px; }
.ui-aalc__mark > i { border-radius: 0.5px; background: var(--ui-aalc-agent); opacity: 0; }
.ui-aalc__mark > i[data-on] { opacity: 1; }
.ui-aalc__mark[data-full] > i { background: var(--ui-aalc-ink); }
.ui-aalc__mark[data-busy] > i[data-on] { animation: ui-aalc-twinkle 1200ms ease-in-out infinite; }

@keyframes ui-aalc-in { from { opacity: 0; filter: blur(4px); transform: translateY(4px); } }
@keyframes ui-aalc-pop { from { opacity: 0; transform: scale(0.3); } }
@keyframes ui-aalc-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
@keyframes ui-aalc-spark { from { stroke-dashoffset: var(--a); } to { stroke-dashoffset: var(--b); } }
@keyframes ui-aalc-pulse { from { opacity: 0.35; transform: scale(1); } to { opacity: 0; transform: scale(2.6); } }
@keyframes ui-aalc-sweep { from { -webkit-mask-position: 100% 0; mask-position: 100% 0; } to { -webkit-mask-position: 0 0; mask-position: 0 0; } }
@keyframes ui-aalc-shine { from { background-position: 100% 0; } to { background-position: 0 0; } }
@keyframes ui-aalc-twinkle { 0%, 100% { opacity: 1; } 50% { opacity: 0.2; } }

/* Narrow: the task steps back, the time moves under the words */
@container ui-aalc (max-width: 420px) {
  .ui-aalc__head { padding-inline: 14px; }
  .ui-aalc__scroll { padding-inline: 14px; }
  .ui-aalc__task { display: none; }
  .ui-aalc__entry { grid-template-columns: minmax(0, 1fr); }
  .ui-aalc__time { line-height: 18px; }
}

@media (prefers-reduced-motion: reduce) {
  .ui-aalc *, .ui-aalc *::before, .ui-aalc *::after { animation: none !important; transition: none !important; }
  .ui-aalc__live { background: none; color: var(--ui-aalc-muted); }
  .ui-aalc__entry[data-status="running"] { -webkit-mask: none; mask: none; }
  .ui-aalc__dot circle.ui-aalc__pulse { display: none; }
}

/* Dark mode: follows a .dark class or data-theme="dark" on any ancestor, e.g. <html> */
:where(.dark, [data-theme="dark"]) .ui-aalc {
  --ui-aalc-card: #1c1c1f;
  --ui-aalc-strong: var(--aui-ink, #ffffff);
  --ui-aalc-ink: var(--aui-ink, rgba(255, 255, 255, 0.9));
  --ui-aalc-text: var(--aui-muted, rgba(255, 255, 255, 0.62));
  --ui-aalc-muted: var(--aui-muted, rgba(255, 255, 255, 0.45));
  --ui-aalc-faint: var(--aui-placeholder, rgba(255, 255, 255, 0.28));
  --ui-aalc-sheet: var(--aui-subtle, rgba(255, 255, 255, 0.05));
  --ui-aalc-chip: var(--aui-subtle, rgba(255, 255, 255, 0.07));
  --ui-aalc-link: var(--aui-blue, #0190fe);
  --ui-aalc-dot: var(--aui-blue, #0190fe);
  --ui-aalc-head: var(--aui-info, #4fb0fe);
  --ui-aalc-agent: rgba(77, 141, 255, 0.85);
  --ui-aalc-mention: var(--aui-info, #4fb0fe);
  --ui-aalc-green: #4ade80;
  --ui-aalc-green-bg: color-mix(in srgb, #4ade80 13%, transparent);
  --ui-aalc-red: var(--aui-danger, #ff8a7a);
  --ui-aalc-red-dot: var(--aui-red, #ff6b5f);
  --ui-aalc-red-bg: color-mix(in srgb, var(--aui-red, #ff6b5f) 14%, transparent);
  --ui-aalc-focus: var(--aui-focus, rgba(77, 141, 255, 0.8));
  --ui-aalc-shadow: 0 0 0 0.5px rgba(255, 255, 255, 0.1), 0 1px 2px 0 rgba(0, 0, 0, 0.4);
}
`;
