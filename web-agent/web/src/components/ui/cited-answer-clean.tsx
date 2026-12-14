// components/ui/cited-answer-clean.tsx
"use client";

import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";

import { splitRevealTokens, type RevealToken } from "../../answerRevealTokens";

/*
 * Cited Answer (Clean) – an AI answer whose sentences and sources are wired to each other, in one self-contained file.
 * Clean style: no tray – one white card with hairline shadows, gray tab chips and quiet gray type (or frameless inline prose).
 * The answer is a list of text segments (usually one sentence each) that name the sources they rely on. Small
 * numbered markers sit at the end of each cited sentence; the sources wait below the answer as one row of tab chips
 * (whatever doesn't fit goes into "+N").
 *   · point at a marker: its source chip lights up and the sentence gets a soft highlight
 *   · point at a chip: every sentence that cites it lights up and the rest of the answer fades back
 *   · click a marker or chip: a preview unfolds in place – title, domain, date and the quoted passage with the
 *     words that back the answer marked – with Open source and Copy quote. Only one is open at a time
 *   · the last row always says what you are pointing at
 */

export type CitedSegment = {
  /** Optional inline speaker or label rendered before the segment body */
  lead?: string;
  /** A sentence or part of one. Spaces at the start or end are kept outside the highlight */
  text: string;
  /** Ids of the sources this text relies on – one marker each, in this order */
  cite?: string[];
  /** Starts a new paragraph */
  paragraph?: boolean;
};

export type CitedSource = {
  id: string;
  /** Headline of the page or document */
  title: string;
  url?: string;
  /** Short name on the chip, e.g. "Latency Notes" */
  site: string;
  /** Ready-to-show date or elapsed metadata, e.g. "用时 8 秒" */
  date?: string;
  /** The passage the answer relies on */
  quote?: string;
  /** Words or phrases of the quote to mark. Without it, words the quote shares with the citing sentences are marked */
  highlight?: string[];
  /** A favicon or logo, shown at 16px – a letter on a soft color when left out */
  icon?: ReactNode;
  /** Optional rich content rendered cleanly inside the source preview card below the quote */
  extra?: ReactNode;
};

export type CitedAnswerLabels = {
  answerAria: string;
  sourcesAria: string;
  sourceCount: (count: number) => string;
  pagesRead: (count: number) => string;
  backedSummary: (cited: number, total: number) => string;
  citedIn: (site: string, count: number) => string;
  notCited: (site: string) => string;
  quoteFrom: (site: string) => string;
  quoteCopied: string;
  copyQuote: string;
  copied: string;
  openSource: string;
  closeSource: string;
  showMore: (count: number) => string;
  readingSources: (count: number) => string;
  writingAnswer: string;
};

export type CitedSourceControls = {
  previewId: string;
  openSourceId: string | null;
  toggleSource: (id: string, trigger: HTMLButtonElement) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
};

export type CitedAnswerProps = {
  /** Render custom source controls before the answer, in place of the source chips. */
  renderSourceHeader?: (controls: CitedSourceControls) => ReactNode;
  segments: CitedSegment[];
  /** Optional custom rendered body (e.g. rich Markdown) rendered inside `.ui-cac__text` while keeping source chips and preview fold */
  body?: ReactNode;
  sources: CitedSource[];
  /** Pages the model read while searching – shown in the head next to the source count */
  pagesRead?: number;
  /** Id of the source whose preview is open at first */
  defaultOpen?: string;
  /** Called by Open source. With it the link doesn't navigate on its own – open the page yourself */
  onOpenSource?: (source: CitedSource) => void;
  /** Called when the open preview changes (null = closed) */
  onPreviewChange?: (id: string | null) => void;
  /** Ref to the expanding preview region. */
  previewRef?: Ref<HTMLDivElement>;
  /** A button in the last row of the card, e.g. { label: "Follow up", onClick } */
  action?: { label: string; onClick: () => void };
  /** Omit outer card frame when rendering inline inside Lake's frameless chat thread */
  frameless?: boolean;
  /** Hide the compact source-count header when outer identity row already announces it */
  hideHead?: boolean;
  /** When false, omit the inline <style> tag and rely on cited-answer-clean.css */
  inlineStyles?: boolean;
  /** Play ai-answer style reading -> blurred word-by-word writing -> citation pop-in reveal */
  animate?: boolean;
  /** Base token rate (tokens per second) when animate is enabled */
  speed?: number;
  /** Notified when animated reveal starts or settles */
  onRevealChange?: (revealing: boolean) => void;
  /** Optional inline controls placed cleanly on the same bottom row after source chips */
  chipsTrailing?: ReactNode;
  labels?: Partial<CitedAnswerLabels>;
  className?: string;
};

const defaultLabels: CitedAnswerLabels = {
  answerAria: "Answer with sources",
  sourcesAria: "Sources",
  sourceCount: (count) => `${fmt.format(count)} ${count === 1 ? "source" : "sources"}`,
  pagesRead: (count) => `${fmt.format(count)} ${count === 1 ? "page" : "pages"} read`,
  backedSummary: (cited, total) =>
    `${fmt.format(cited)} of ${fmt.format(total)} ${total === 1 ? "sentence" : "sentences"} backed by a source`,
  citedIn: (site, count) => `${site} · cited in ${fmt.format(count)} ${count === 1 ? "sentence" : "sentences"}`,
  notCited: (site) => `${site} · read, not cited`,
  quoteFrom: (site) => `Quote from ${site}`,
  quoteCopied: "Quote copied",
  copyQuote: "Copy quote",
  copied: "Copied",
  openSource: "Open source",
  closeSource: "Close source",
  showMore: (count) => `Show ${count} more ${count === 1 ? "source" : "sources"}`,
  readingSources: (count) => `Reading ${fmt.format(count)} ${count === 1 ? "source" : "sources"}`,
  writingAnswer: "Writing",
};

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const nowMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const READ_STAGE_MS = 200;
const CHIP_STAGGER_MS = 90;
const SETTLE_GRACE_MS = 450;

/* ---------- Helpers ---------- */

const TONES = ["blue", "violet", "green", "amber", "gray"] as const;
const tone = (name: string) =>
  TONES[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7) % TONES.length];
const domain = (url?: string) => {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
const fmt = new Intl.NumberFormat("en");
/** First whole letter or digit – never half an emoji */
const letter = (...names: string[]) => {
  for (const n of names) {
    const m = n.match(/[\p{L}\p{N}]/u);
    if (m) return m[0].toUpperCase();
  }
  return "";
};
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const STOP = new Set([
  "about", "after", "again", "their", "there", "these", "those", "which", "while", "would", "could", "should",
  "every", "other", "being", "still", "where", "until", "since", "under", "first", "people", "thing", "things",
]);

/** The quote with the phrases (or, without them, the tokens shared with the answer) wrapped in <mark> */
function marked(quote: string, phrases: string[] | undefined, answer: string) {
  let pattern: RegExp | null = null;
  if (phrases?.length) {
    const list = phrases.filter((p) => p.trim()).map(escapeRegex);
    if (list.length) pattern = new RegExp(`(${list.join("|")})`, "gi");
  } else {
    const words = [
      ...new Set(
        (answer.toLowerCase().match(/[a-z0-9.%/-]+/g) ?? []).filter(
          (w) => (w.length >= 5 || /\d/.test(w)) && !STOP.has(w),
        ),
      ),
    ];
    if (words.length) pattern = new RegExp(`(${words.map(escapeRegex).join("|")})`, "gi");
  }
  if (!pattern) return quote;
  return quote.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

function Swap({ id, tone: t, children }: { id: string; tone?: string; children: ReactNode }) {
  type Line = { id: string; tone?: string; node: ReactNode };
  const last = useRef<Line>({ id, tone: t, node: children });
  const [shownId, setShownId] = useState(id);
  const [out, setOut] = useState<Line | null>(null);
  if (shownId !== id) {
    setShownId(id);
    setOut(last.current);
  }
  last.current = { id, tone: t, node: children };
  useEffect(() => {
    if (!out) return;
    const timer = window.setTimeout(() => setOut(null), 260);
    return () => window.clearTimeout(timer);
  }, [out]);
  return (
    <span className="ui-cac__swap">
      {out && (
        <span key={`out-${out.id}`} className="ui-cac__swap-item" data-out="" data-tone={out.tone} aria-hidden="true">
          {out.node}
        </span>
      )}
      <span key={id} className="ui-cac__swap-item" data-tone={t}>
        {children}
      </span>
    </span>
  );
}

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" className="ui-cac__icon" aria-hidden="true">
    <path d={d} />
  </svg>
);
const icons = {
  close: "M4.75 4.75l6.5 6.5m0-6.5-6.5 6.5",
  out: "M6.5 4.5h5v5M11.25 4.75 4.5 11.5",
  copy: "M6.75 5.5h5c.69 0 1.25.56 1.25 1.25v5c0 .69-.56 1.25-1.25 1.25h-5c-.69 0-1.25-.56-1.25-1.25v-5c0-.69.56-1.25 1.25-1.25ZM10.5 3.5A1.25 1.25 0 0 0 9.25 3h-5C3.56 3 3 3.56 3 4.25v5c0 .54.34 1 .82 1.17",
  done: "M3.75 8.4 6.6 11.2 12.25 5",
  arrow: "M3.5 8h9M8.75 4.25 12.5 8l-3.75 3.75",
};

function SparkleMark() {
  return (
    <svg viewBox="0 0 16 16" className="ui-cac__sparkle" aria-hidden="true">
      <path className="ui-cac__sparkle-big" d="M6.5 2.2c.2 0 .36.14.4.33.53 2.6 1.4 3.48 4 4.02a.4.4 0 0 1 0 .79c-2.6.53-3.47 1.4-4 4a.4.4 0 0 1-.8 0c-.53-2.6-1.4-3.47-4-4a.4.4 0 0 1 0-.79c2.6-.54 3.47-1.42 4-4.02a.4.4 0 0 1 .4-.33Z" />
      <path className="ui-cac__sparkle-small" d="M12 9.6c.12 0 .22.08.25.2.28 1.3.72 1.75 2.03 2.03a.25.25 0 0 1 0 .49c-1.31.28-1.75.72-2.03 2.03a.25.25 0 0 1-.5 0c-.28-1.31-.72-1.75-2.03-2.03a.25.25 0 0 1 0-.49c1.31-.28 1.75-.73 2.03-2.03a.25.25 0 0 1 .25-.2Z" />
    </svg>
  );
}

function SourceGlyph({ source }: { source: CitedSource }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="ui-cac__glyph" data-tone={tone(source.site)} aria-hidden="true" onErrorCapture={() => setFailed(true)}>
      {source.icon && !failed ? source.icon : letter(source.site, source.title)}
    </span>
  );
}

type Mark = { id: string; n: number; label: string };
type SegmentApi = { setHot: (hot: Hot) => void; toggle: (id: string, trigger?: HTMLButtonElement) => void };

type SegTokenPlan = {
  lead: string;
  trail: string;
  tokens: RevealToken[];
  tokenStart: number;
  tokenEnd: number;
};

type RevealPhase = "reading" | "writing" | "done";

const Segment = memo(function Segment({
  seg,
  index,
  marks,
  state,
  lit,
  openHere,
  previewId,
  api,
  revealTokens,
  shownCount,
  showCaret,
  hideMarks,
}: {
  seg: CitedSegment;
  index: number;
  marks: Mark[];
  state?: "hl" | "dim";
  lit?: string;
  openHere: string | null;
  previewId: string;
  api: { current: SegmentApi };
  revealTokens?: SegTokenPlan;
  shownCount?: number;
  showCaret?: boolean;
  hideMarks?: boolean;
}) {
  const [, lead, body, trail] = seg.text.match(/^(\s*)([\s\S]*?)(\s*)$/) ?? ["", "", seg.text, ""];
  const word = marks.length ? Math.max(0, body.search(/\S+$/)) : body.length;
  const cut = body.length - word > 24 ? body.length : word;
  const marker = (m: Mark) => (
    <button
      key={m.id}
      type="button"
      className="ui-cac__marker"
      data-source={m.id}
      data-lit={lit === m.id ? "" : undefined}
      aria-expanded={openHere === m.id}
      aria-controls={previewId}
      aria-label={`${m.n}: ${m.label}`}
      onPointerEnter={(e) => e.pointerType === "mouse" && api.current.setHot({ source: m.id, segment: index })}
      onPointerLeave={(e) => e.pointerType === "mouse" && api.current.setHot(null)}
      onFocus={() => api.current.setHot({ source: m.id, segment: index })}
      onBlur={() => api.current.setHot(null)}
      onClick={(event) => api.current.toggle(m.id, event.currentTarget)}
    >
      {fmt.format(m.n)}
    </button>
  );

  if (revealTokens && shownCount !== undefined) {
    const visibleCount = Math.max(0, Math.min(revealTokens.tokens.length, shownCount - revealTokens.tokenStart));
    const doneSeg = shownCount >= revealTokens.tokenEnd;
    const caretOnEmpty = showCaret && visibleCount === 0;
    const activeMarks = hideMarks || !doneSeg ? [] : marks;
    return (
      <span>
        {revealTokens.lead}
        <span className="ui-cac__seg" data-hl={state === "hl" ? "" : undefined} data-dim={state === "dim" ? "" : undefined}>
          {seg.lead && (visibleCount > 0 || caretOnEmpty) && <strong className="ui-cac__lead ui-cac__w">{seg.lead}</strong>}
          {caretOnEmpty && <span className="ui-cac__caret" aria-hidden="true" />}
          {revealTokens.tokens.slice(0, visibleCount).map((tok, ti) => {
            const isTail = showCaret && ti === visibleCount - 1 && !doneSeg;
            return (
              <span key={tok.start} className="ui-cac__w">
                {tok.text}
                {isTail && <span className="ui-cac__caret" aria-hidden="true" />}
              </span>
            );
          })}
          {activeMarks.map(marker)}
          {showCaret && doneSeg && marks.length > 0 && shownCount === revealTokens.tokenEnd && (
            <span className="ui-cac__caret" aria-hidden="true" />
          )}
        </span>
        {doneSeg ? revealTokens.trail : ""}
      </span>
    );
  }

  return (
    <span>
      {lead}
      <span className="ui-cac__seg" data-hl={state === "hl" ? "" : undefined} data-dim={state === "dim" ? "" : undefined}>
        {seg.lead && <strong className="ui-cac__lead">{seg.lead}</strong>}
        {body.slice(0, cut)}
        <span className="ui-cac__keep">
          {body.slice(cut)}
          {marks.slice(0, 1).map(marker)}
        </span>
        {marks.slice(1).map(marker)}
      </span>
      {trail}
    </span>
  );
});

type Hot = { source: string; segment?: number } | null;

const CHIP_GAP = 4;

export function CitedAnswer({
  segments,
  body,
  sources,
  pagesRead,
  defaultOpen,
  onOpenSource,
  onPreviewChange,
  previewRef,
  action,
  frameless = false,
  hideHead = false,
  inlineStyles = true,
  animate = false,
  speed = 48,
  onRevealChange,
  chipsTrailing,
  renderSourceHeader,
  labels: labelsProp,
  className,
}: CitedAnswerProps) {
  const labels: CitedAnswerLabels = { ...defaultLabels, ...labelsProp };
  const uid = useId();
  const canAnimate = typeof window !== "undefined" && animate && !reducedMotion();
  const tokenPlan = useMemo(() => {
    if (!canAnimate) return { plans: [], totalTokens: 0 };
    let cursor = 0;
    const plans: SegTokenPlan[] = segments.map((seg) => {
      const [, lead, body, trail] = seg.text.match(/^(\s*)([\s\S]*?)(\s*)$/) ?? ["", "", seg.text, ""];
      const tokens = splitRevealTokens(body);
      const tokenStart = cursor;
      cursor += tokens.length;
      return { lead, trail, tokens, tokenStart, tokenEnd: cursor };
    });
    return { plans, totalTokens: cursor };
  }, [canAnimate, segments]);

  const [revealPhase, setRevealPhase] = useState<RevealPhase>(() =>
    canAnimate ? (sources.length > 0 ? "reading" : "writing") : "done",
  );
  const [shownTokens, setShownTokens] = useState<number>(() => (canAnimate ? 0 : tokenPlan.totalTokens));
  const [settledClean, setSettledClean] = useState<boolean>(() => !canAnimate);
  const progressRef = useRef(0);
  const onRevealChangeRef = useRef(onRevealChange);
  onRevealChangeRef.current = onRevealChange;
  const lastReportedRevealing = useRef<boolean | null>(null);

  useEffect(() => {
    if (!canAnimate) {
      progressRef.current = tokenPlan.totalTokens;
      setRevealPhase("done");
      setShownTokens(tokenPlan.totalTokens);
      setSettledClean(true);
      if (lastReportedRevealing.current !== false) {
        lastReportedRevealing.current = false;
        onRevealChangeRef.current?.(false);
      }
      return;
    }

    progressRef.current = 0;
    setShownTokens(0);
    setSettledClean(false);
    const startPhase: RevealPhase = sources.length > 0 ? "reading" : "writing";
    setRevealPhase(startPhase);
    if (lastReportedRevealing.current !== true) {
      lastReportedRevealing.current = true;
      onRevealChangeRef.current?.(true);
    }

    if (startPhase === "reading") {
      const t = window.setTimeout(() => setRevealPhase("writing"), READ_STAGE_MS);
      return () => window.clearTimeout(t);
    }
  }, [canAnimate, sources.length, tokenPlan.totalTokens]);

  useEffect(() => {
    if (!canAnimate || revealPhase !== "writing") return;
    const total = tokenPlan.totalTokens;
    if (total <= 0) {
      setRevealPhase("done");
      setSettledClean(true);
      if (lastReportedRevealing.current !== false) {
        lastReportedRevealing.current = false;
        onRevealChangeRef.current?.(false);
      }
      return;
    }
    const baseRate = Number.isFinite(speed) && speed > 0 ? speed : 48;
    const rate = Math.max(baseRate, total / 1.8);
    let raf = 0;
    let last = nowMs();
    const tick = (now: number) => {
      progressRef.current = Math.min(total, progressRef.current + ((now - last) / 1000) * rate);
      last = now;
      const countShown = Math.floor(progressRef.current);
      setShownTokens(countShown);
      if (progressRef.current >= total) {
        setRevealPhase("done");
        if (lastReportedRevealing.current !== false) {
          lastReportedRevealing.current = false;
          onRevealChangeRef.current?.(false);
        }
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [canAnimate, revealPhase, speed, tokenPlan.totalTokens]);

  useEffect(() => {
    if (!canAnimate || revealPhase !== "done" || settledClean) return;
    const t = window.setTimeout(() => setSettledClean(true), SETTLE_GRACE_MS);
    return () => window.clearTimeout(t);
  }, [canAnimate, revealPhase, settledClean]);

  const [hot, setHot] = useState<Hot>(null);
  const [open, setOpen] = useState<string | null>(
    defaultOpen && sources.some((s) => s.id === defaultOpen) ? defaultOpen : null,
  );
  const lastOpen = useRef<string | null>(open);
  if (open) lastOpen.current = open;
  const [copied, setCopied] = useState<{ id: number; source: string } | null>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const sourceOpener = useRef<HTMLButtonElement | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(sources.length);
  const [allChips, setAllChips] = useState(false);
  const chipLabels = JSON.stringify(sources.map(source => source.site));

  const at = useMemo(() => new Map(sources.map((s, i) => [s.id, i])), [sources]);
  const number = (id: string) => (at.get(id) ?? -1) + 1;
  const byId = (id: string | null | undefined) => (id != null && at.has(id) ? sources[at.get(id)!] : null);
  const known = (id: string) => at.has(id);
  const marksOf = useMemo(
    () =>
      segments.map((seg) =>
        [...new Set(seg.cite ?? [])]
          .filter((id) => at.has(id))
          .map((id) => {
            const s = sources[at.get(id)!];
            return { id, n: at.get(id)! + 1, label: `${s.site} – ${s.title}` };
          }),
      ),
    [segments, sources, at],
  );

  useLayoutEffect(() => {
    const row = chipsRef.current;
    const ruler = measureRef.current;
    if (!row || !ruler) return;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const widths = [...ruler.querySelectorAll<HTMLElement>("[data-chip]")].map((el) => el.offsetWidth);
      const more = ruler.querySelector<HTMLElement>("[data-more]")?.offsetWidth ?? 36;
      const width = row.clientWidth;
      if (width <= 0) return;
      const total = widths.reduce((a, w) => a + w, 0) + CHIP_GAP * Math.max(0, widths.length - 1);
      if (total <= width + 0.5) return setFit(widths.length);
      let used = 0;
      let k = 0;
      for (; k < widths.length; k++) {
        const next = used + (k ? CHIP_GAP : 0) + widths[k];
        if (next + CHIP_GAP + more > width) break;
        used = next;
      }
      setFit(Math.max(1, k));
    };
    if (typeof ResizeObserver === "undefined") {
      measure();
      return;
    }
    // Measure chips after layout, once their labels or available width change.
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    if (document.fonts?.status === "loading") document.fonts.ready.then(measure).catch(() => {});
    return () => { disposed = true; ro.disconnect(); };
  }, [chipLabels]);
  const visible = allChips ? sources.length : Math.min(fit, sources.length);
  const hidden = sources.length - visible;

  const paragraphs: { seg: CitedSegment; index: number }[][] = [];
  segments.forEach((seg, index) => {
    if (seg.paragraph || paragraphs.length === 0) paragraphs.push([]);
    paragraphs[paragraphs.length - 1].push({ seg, index });
  });
  const sentences = segments.filter((s) => s.text.trim()).length;
  const cited = segments.filter((s) => s.text.trim() && s.cite?.some(known)).length;
  const citing = (id: string) => segments.filter((s) => s.cite?.includes(id));

  const toggle = (id: string, trigger?: HTMLButtonElement) => {
    if (!known(id)) return;
    if (renderSourceHeader) sourceOpener.current = trigger ?? null;
    const next = open === id ? null : id;
    setOpen(next);
    onPreviewChange?.(next);
  };
  const api = useRef<SegmentApi>({ setHot, toggle });
  api.current = { setHot, toggle };
  const close = () => {
    if (!open) return;
    const was = open;
    setOpen(null);
    onPreviewChange?.(null);
    if (sourceOpener.current?.isConnected) {
      sourceOpener.current.focus({ preventScroll: true });
      return;
    }
    const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(was) : was;
    chipsRef.current?.querySelector<HTMLElement>(`[data-source="${escaped}"]`)?.focus({ preventScroll: true });
  };

  const copyQuote = (s: CitedSource) => {
    const text = `[${s.site}] ${s.quote ?? s.title}${s.url ? ` (${s.url})` : ""}`;
    if (typeof navigator !== "undefined") navigator.clipboard?.writeText(text).catch(() => {});
    setCopied({ id: Date.now(), source: s.id });
  };
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && open && e.currentTarget.contains(e.target as Node)) {
      e.stopPropagation();
      close();
    }
  };
  const onChipKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const row = e.currentTarget.closest("[data-cited-source-controls]");
    const items = [...(row?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const i = items.indexOf(e.currentTarget);
    const last = items.length - 1;
    const to =
      e.key === "ArrowRight" ? Math.min(last, i + 1)
      : e.key === "ArrowLeft" ? Math.max(0, i - 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (to === null || i < 0) return;
    e.preventDefault();
    items[to]?.focus();
  };

  const focusSource = hot?.source ?? null;
  const segState = (seg: CitedSegment, index: number): "hl" | "dim" | undefined => {
    if (hot) {
      if (hot.segment !== undefined) return hot.segment === index ? "hl" : undefined;
      return seg.cite?.includes(hot.source) ? "hl" : "dim";
    }
    if (open && seg.cite?.includes(open)) return "hl";
    return undefined;
  };

  const hotSource = byId(focusSource);
  const openSource = byId(open);
  let caption: ReactNode = labels.backedSummary(cited, sentences);
  let captionKey = "rest";
  let captionTone: string | undefined;
  if (copied) {
    caption = labels.quoteCopied;
    captionKey = `copied-${copied.id}`;
    captionTone = "ok";
  } else if (hotSource && hot?.segment !== undefined) {
    caption = (
      <>
        <b>{hotSource.site}</b> <span className="ui-cac__dot">·</span> {hotSource.title}
      </>
    );
    captionKey = `mark-${hot.segment}-${hotSource.id}`;
  } else if (hotSource) {
    const n = citing(hotSource.id).length;
    caption = n ? labels.citedIn(hotSource.site, n) : labels.notCited(hotSource.site);
    captionKey = `src-${hotSource.id}`;
  } else if (openSource) {
    caption = labels.quoteFrom(openSource.site);
    captionKey = `open-${openSource.id}`;
  }

  const shown = byId(open ?? lastOpen.current);
  const previewId = `${uid}-preview`;
  const meta = [
    labels.sourceCount(sources.length),
    Number.isFinite(pagesRead) ? labels.pagesRead(pagesRead!) : null,
  ].filter(Boolean) as string[];

  return (
    <div
      className={["ui-cac", className].filter(Boolean).join(" ")}
      role="group"
      aria-label={labels.answerAria}
      data-frameless={frameless ? "" : undefined}
      data-animate={animate ? "" : undefined}
      data-revealing={revealPhase !== "done" ? revealPhase : undefined}
      data-hot={hot ? (hot.segment !== undefined ? "mark" : "source") : undefined}
      onKeyDown={onKeyDown}
    >
      {inlineStyles && (
        <style href="ui-cited-answer-clean" precedence="default">
          {css}
        </style>
      )}

      <div className="ui-cac__body">
        {!hideHead && (
          <div className="ui-cac__head">
            <span className="ui-cac__stack" aria-hidden="true">
              {sources.slice(0, 3).map((s) => (
                <SourceGlyph key={s.id} source={s} />
              ))}
            </span>
            <span className="ui-cac__meta">
              {meta.map((m, i) => (
                <span key={m}>
                  {i > 0 && <span className="ui-cac__dot"> · </span>}
                  {m}
                </span>
              ))}
            </span>
          </div>
        )}

        {renderSourceHeader?.({ previewId, openSourceId: open, toggleSource: toggle, onKeyDown: onChipKey })}

        {revealPhase !== "done" && (
          <div className="ui-cac__phase-label" role="status">
            <SparkleMark />
            <span
              key={revealPhase}
              className="ui-cac__phase-text ui-cac__shimmer"
              data-text={revealPhase === "reading" ? labels.readingSources(sources.length) : labels.writingAnswer}
            >
              {revealPhase === "reading" ? labels.readingSources(sources.length) : labels.writingAnswer}
            </span>
          </div>
        )}

        <div className="ui-cac__text" aria-busy={revealPhase !== "done" || undefined} onPointerLeave={() => setHot(null)}>
          {body !== undefined ? (
            body
          ) : (
            <>
              {revealPhase === "reading" && (
                <p className="ui-cac__p">
                  <span className="ui-cac__caret" aria-hidden="true" />
                </p>
              )}
              {revealPhase !== "reading" && paragraphs.map((para, p) => {
                if (!settledClean) {
                  const firstPlan = tokenPlan.plans[para[0]!.index];
                  if (firstPlan && firstPlan.tokenStart >= shownTokens && !(revealPhase === "writing" && p === 0 && shownTokens === 0)) {
                    return null;
                  }
                }
                return (
                  <p key={p} className="ui-cac__p" dir="auto">
                    {para.map(({ seg, index }) => {
                      const plan = tokenPlan.plans[index];
                      if (!settledClean && plan && plan.tokenStart >= shownTokens && !(revealPhase === "writing" && index === 0 && shownTokens === 0)) {
                        return null;
                      }
                      const marks = marksOf[index];
                      const lit =
                        hot && (hot.segment === index || (hot.segment === undefined && marks.some((m) => m.id === hot.source)))
                          ? hot.source
                          : undefined;
                      const segHasCaret = revealPhase === "writing" && !!plan && (
                        (shownTokens === 0 && index === 0) ||
                        (shownTokens > plan.tokenStart && shownTokens <= plan.tokenEnd)
                      );
                      return (
                        <Segment
                          key={index}
                          seg={seg}
                          index={index}
                          marks={marks}
                          state={segState(seg, index)}
                          lit={lit}
                          openHere={open && marks.some((m) => m.id === open) ? open : null}
                          previewId={previewId}
                          api={api}
                          revealTokens={settledClean ? undefined : plan}
                          shownCount={settledClean ? undefined : shownTokens}
                          showCaret={segHasCaret}
                          hideMarks={revealPhase === "writing" && !!plan && shownTokens < plan.tokenEnd}
                        />
                      );
                    })}
                  </p>
                );
              })}
            </>
          )}
        </div>

        {!renderSourceHeader && sources.length > 0 && (
          <>
            <div className="ui-cac__chips-row">
              <div
                className="ui-cac__chips"
                data-all={allChips ? "" : undefined}
                ref={chipsRef}
                data-cited-source-controls=""
                role="list"
                aria-label={labels.sourcesAria}
                onPointerLeave={() => setHot(null)}
              >
                {sources.slice(0, visible).map((s, i) => {
                  const lit = focusSource === s.id;
                  return (
                    <span
                      role="listitem"
                      key={s.id}
                      className="ui-cac__chip-item"
                      style={animate ? { animationDelay: `${60 + i * CHIP_STAGGER_MS}ms` } : undefined}
                    >
                      <button
                        type="button"
                        className="ui-cac__chip"
                        data-source={s.id}
                        data-lit={lit ? "" : undefined}
                        data-dim={focusSource && !lit ? "" : undefined}
                        aria-expanded={open === s.id}
                        aria-controls={previewId}
                        aria-label={`${i + 1}: ${s.site} – ${s.title}`}
                        onPointerEnter={(e) => e.pointerType === "mouse" && setHot({ source: s.id })}
                        onFocus={() => setHot({ source: s.id })}
                        onBlur={() => setHot(null)}
                        onKeyDown={onChipKey}
                        onClick={() => toggle(s.id)}
                      >
                        <SourceGlyph source={s} />
                        <span className="ui-cac__chip-name" dir="auto" title={s.site}>
                          {s.site}
                        </span>
                        <span className="ui-cac__chip-num">{fmt.format(i + 1)}</span>
                      </button>
                    </span>
                  );
                })}
                {hidden > 0 && (
                  <span
                    role="listitem"
                    className="ui-cac__chip-item"
                    style={animate ? { animationDelay: `${60 + visible * CHIP_STAGGER_MS}ms` } : undefined}
                  >
                    <button
                      type="button"
                      className="ui-cac__more"
                      aria-label={labels.showMore(hidden)}
                      onKeyDown={onChipKey}
                      onClick={() => setAllChips(true)}
                    >
                      +{hidden}
                    </button>
                  </span>
                )}
              </div>
              {chipsTrailing && <div className="ui-cac__chips-trailing">{chipsTrailing}</div>}
            </div>
            <div className="ui-cac__ruler" ref={measureRef} aria-hidden="true">
              {sources.map((s, i) => (
                <span key={s.id} className="ui-cac__chip" data-chip="">
                  <SourceGlyph source={s} />
                  <span className="ui-cac__chip-name">{s.site}</span>
                  <span className="ui-cac__chip-num">{i + 1}</span>
                </span>
              ))}
              <span className="ui-cac__more" data-more="">
                +{sources.length}
              </span>
            </div>
          </>
        )}

        <div
          ref={previewRef}
          id={previewId}
          className="ui-cac__fold"
          data-open={open ? "" : undefined}
          inert={!open}
          role="region"
          aria-label={shown ? `${number(shown.id)}: ${shown.site}` : labels.sourcesAria}
        >
          <div className="ui-cac__clip">
            {shown && (
              <div className="ui-cac__preview" key={shown.id}>
                <div className="ui-cac__pv-head">
                  <SourceGlyph source={shown} />
                  <span className="ui-cac__pv-meta">
                    <span className="ui-cac__pv-domain" title={shown.url || shown.site}>
                      {domain(shown.url) || shown.site}
                    </span>
                    {shown.date && (
                      <span className="ui-cac__pv-date">
                        <span className="ui-cac__dot"> · </span>
                        {shown.date}
                      </span>
                    )}
                  </span>
                  <span className="ui-cac__pv-num">{fmt.format(number(shown.id))}</span>
                  <button type="button" className="ui-cac__close" aria-label={labels.closeSource} onClick={close}>
                    <Icon d={icons.close} />
                  </button>
                </div>
                {shown.title && shown.title !== shown.site && (
                  <div className="ui-cac__pv-title" dir="auto" title={shown.title}>
                    {shown.title}
                  </div>
                )}
                {shown.quote && (
                  <blockquote className="ui-cac__quote" dir="auto">
                    {marked(
                      shown.quote,
                      shown.highlight,
                      citing(shown.id)
                        .map((s) => s.text)
                        .join(" "),
                    )}
                  </blockquote>
                )}
                {shown.extra && <div className="ui-cac__pv-extra">{shown.extra}</div>}
                {(shown.url || onOpenSource || shown.quote) && (
                  <div className="ui-cac__pv-actions">
                    {shown.url ? (
                      <a
                        className="ui-cac__btn ui-cac__btn--main"
                        href={shown.url}
                        target="_blank"
                        rel="noreferrer noopener"
                        onClick={(e) => {
                          if (!onOpenSource) return;
                          e.preventDefault();
                          onOpenSource(shown);
                        }}
                      >
                        <Icon d={icons.out} />
                        {labels.openSource}
                      </a>
                    ) : (
                      onOpenSource && (
                        <button type="button" className="ui-cac__btn ui-cac__btn--main" onClick={() => onOpenSource(shown)}>
                          <Icon d={icons.out} />
                          {labels.openSource}
                        </button>
                      )
                    )}
                    {shown.quote && (
                      <button
                        type="button"
                        className="ui-cac__btn"
                        data-done={copied?.source === shown.id ? "" : undefined}
                        aria-label={labels.copyQuote}
                        onClick={() => copyQuote(shown)}
                      >
                        <span className="ui-cac__btn-icon" key={copied?.source === shown.id ? "done" : "idle"}>
                          <Icon d={copied?.source === shown.id ? icons.done : icons.copy} />
                        </span>
                        <span className="ui-cac__btn-text">{copied?.source === shown.id ? labels.copied : labels.copyQuote}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="ui-cac__foot">
        <span className="ui-cac__caption" aria-live="polite">
          <Swap id={captionKey} tone={captionTone}>
            {caption}
          </Swap>
        </span>
        {action && (
          <button type="button" className="ui-cac__action" title={action.label} onClick={action.onClick}>
            <span className="ui-cac__action-label">{action.label}</span>
            <Icon d={icons.arrow} />
          </button>
        )}
      </div>
    </div>
  );
}

const css = /* css */ `
.ui-cac {
  --ui-cac-card: var(--aui-surface, #ffffff);
  --ui-cac-ink: var(--aui-ink, rgba(0, 0, 0, 0.88));
  --ui-cac-strong: var(--aui-ink, #000000);
  --ui-cac-text: var(--aui-muted, rgba(0, 0, 0, 0.61));
  --ui-cac-muted: var(--aui-muted, rgba(0, 0, 0, 0.45));
  --ui-cac-faint: var(--aui-placeholder, rgba(0, 0, 0, 0.27));
  --ui-cac-icon: var(--aui-muted, rgba(0, 0, 0, 0.447));
  --ui-cac-line: var(--aui-border, rgba(0, 0, 0, 0.06));
  --ui-cac-fill: var(--aui-subtle, rgba(0, 0, 0, 0.06));
  --ui-cac-fill-strong: rgba(0, 0, 0, 0.1);
  --ui-cac-wash: var(--aui-subtle, rgba(0, 0, 0, 0.03));
  --ui-cac-hl: rgba(0, 96, 226, 0.07);
  --ui-cac-mark: rgba(0, 96, 226, 0.1);
  --ui-cac-ok: var(--aui-success, #1e8a4f);
  --ui-cac-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.06), 0 1px 1px -1px rgba(0, 0, 0, 0.1), 0 1px 2px 0 rgba(0, 0, 0, 0.05);
  --ui-cac-focus: var(--aui-focus, rgba(0, 96, 226, 0.7));
  --ui-cac-ease: var(--aui-ease, cubic-bezier(0.22, 1, 0.36, 1));
  position: relative;
  box-sizing: border-box;
  width: 100%;
  max-width: 460px;
  min-width: 0;
  container-type: inline-size;
  border-radius: var(--aui-radius-lg, 10px);
  background: var(--ui-cac-card);
  box-shadow: var(--aui-shadow-card, var(--ui-cac-shadow));
  font-family: var(--aui-font, "Inter", "InterVariable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
  color: var(--ui-cac-ink);
  text-align: left;
  -webkit-font-smoothing: antialiased;
}
.ui-cac *, .ui-cac *::before, .ui-cac *::after { box-sizing: border-box; }
:where(.ui-cac) button { margin: 0; padding: 0; border: 0; background: none; font: inherit; color: inherit; text-align: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.ui-cac :is(button, a):focus-visible { outline: 2px solid var(--ui-cac-focus); outline-offset: 2px; }
.ui-cac svg { display: block; flex: none; }
.ui-cac b { font-weight: 500; color: var(--ui-cac-ink); }
.ui-cac__dot { color: var(--ui-cac-faint); }
.ui-cac__icon { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.1; stroke-linecap: round; stroke-linejoin: round; }
`;
