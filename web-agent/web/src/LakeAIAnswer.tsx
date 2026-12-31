import {useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode} from 'react';
import {AnswerSourceHighlightContext, useObjectReferences} from './AssistantMarkdown';
import {AIAnswer, type AIAnswerLabels, type AnswerSource} from './components/ui/ai-answer-clean';
import {copyChatText} from './copyChatText';
import {Glyph, ResourceIcon} from './Icons';
import {NavigationMenu} from './NavigationDelete';
import {objectMatches, type ObjectCatalog, type ObjectReference} from './objectReferences';
import {prepareReplySpeech, readReplyAloud} from './replySpeech';

type Rating = 'helpful' | 'unhelpful';

const weekday = new Intl.DateTimeFormat('zh-CN', {weekday: 'long'});
const clock = new Intl.DateTimeFormat('zh-CN', {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
const fullTime = new Intl.DateTimeFormat('zh-CN', {dateStyle: 'full', timeStyle: 'short'});

const lakeLabels: AIAnswerLabels = {
  sourcesAriaLabel: '参考来源',
  moreSourcesLabel: '更多',
  readingSources: (formatted) => `已参考 ${formatted} 项来源`,
  writing: '正在输出',
  answer: '回答',
  actionsAriaLabel: '回复操作',
  feedbackAriaLabel: '反馈',
  copied: '已复制',
  copyAnswer: '复制回复',
  regenerate: '重新生成',
  goodAnswer: '有帮助',
  badAnswer: '需要改进',
  thanksFeedback: '感谢反馈',
  whatWentWrong: '哪里需要改进？',
  stop: '停止',
  stopped: '已停止',
  stoppedBeforeAnswering: '已停止输出。',
  related: '相关追问',
  answeredInLead: '耗时 ',
  sourcePrefix: '来源',
};

const lakeFeedbackReasons = ['不准确', '来源不对', '太长', '已过期'];
const kindOrder: Record<'resource' | 'file' | 'task', number> = {resource: 0, file: 1, task: 2};

function readStorage(key: string): string | undefined {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) ?? undefined : undefined;
  } catch {
    return undefined;
  }
}

function readRating(key: string): Rating | undefined {
  const value = readStorage(key);
  return value === 'helpful' || value === 'unhelpful' ? value : undefined;
}

function safeSnippet(reference: ObjectReference): string | undefined {
  if (reference.resource) {
    // Only safe display metadata, never credentials or connection strings.
    const host = reference.resource.ssh?.host ?? reference.resource.settings?.host;
    const port = reference.resource.ssh?.port ?? reference.resource.settings?.port;
    if (typeof host === 'string' && host.trim()) {
      return typeof port === 'number' || typeof port === 'string' ? `${host}:${port}` : host;
    }
    return reference.description;
  }
  if (reference.file) {
    return reference.file.target ? `${reference.file.target} · ${reference.file.path}` : reference.file.path;
  }
  if (reference.task) {
    return reference.task.task || reference.description;
  }
  return undefined;
}

/** Extracts inspectable resource, file, and task sources referenced in prose (excluding fenced code). */
export function extractAnswerSources(
  text: string,
  catalog: ObjectCatalog,
  open?: (reference: ObjectReference) => void,
): AnswerSource[] {
  if (!text.trim() || !catalog.aliases.size) return [];
  const prose = text.replace(/```[\s\S]*?```/g, '\n').replace(/~~~[\s\S]*?~~~/g, '\n');
  const seen = new Set<string>();
  const matched: ObjectReference[] = [];

  for (const line of prose.split('\n')) {
    if (!line.trim()) continue;
    for (const hit of objectMatches(line, catalog)) {
      const ref = hit.reference;
      if (ref.kind !== 'resource' && ref.kind !== 'file' && ref.kind !== 'task') continue;
      if (seen.has(ref.key)) continue;
      seen.add(ref.key);
      matched.push(ref);
    }
  }

  matched.sort((a, b) => kindOrder[a.kind as 'resource' | 'file' | 'task'] - kindOrder[b.kind as 'resource' | 'file' | 'task']);

  return matched.slice(0, 8).map((ref) => ({
    id: ref.key,
    name: ref.kind === 'resource' ? (ref.description.split(' · ')[0] || '资源') : ref.kind === 'file' ? '会话文件' : '任务',
    title: ref.resource?.name ?? ref.label,
    snippet: safeSnippet(ref),
    icon: ref.resource
      ? <ResourceIcon kind={ref.resource.jumpServer ? 'jumpserver' : ref.resource.kind} size={11}/>
      : <Glyph name={ref.icon} size={11}/>,
    onSelect: open ? () => open(ref) : undefined,
  }));
}

export function LakeAIAnswer({
  sessionId,
  id,
  text,
  createdAt,
  streaming = false,
  animate = false,
  smoothHeight = true,
  showActions = true,
  showSources = false,
  afterAnswer,
  children,
}: {
  sessionId?: string;
  id?: string;
  text: string;
  createdAt?: string;
  streaming?: boolean;
  animate?: boolean;
  smoothHeight?: boolean;
  showActions?: boolean;
  showSources?: boolean;
  afterAnswer?: ReactNode;
  children: ReactNode;
}) {
  const {catalog, open} = useObjectReferences();
  const liveSeenRef = useRef(streaming);
  if (streaming) liveSeenRef.current = true;
  const sources = useMemo(
    () => (showSources ? extractAnswerSources(text, catalog, open) : []),
    [showSources, text, catalog, open],
  );

  const voteKey = sessionId && id ? `lake.reply-rating:${JSON.stringify([sessionId, id])}` : undefined;
  const reasonKey = sessionId && id ? `lake.reply-rating-reason:${JSON.stringify([sessionId, id])}` : undefined;
  const savedRating = voteKey ? readRating(voteKey) : undefined;
  const savedReason = reasonKey ? readStorage(reasonKey) : undefined;

  const [hoveredRefId, setHoveredRefId] = useState<string | null>(null);
  const [litFromSource, setLitFromSource] = useState<ReadonlySet<string>>(() => new Set());
  const [notice, setNotice] = useState<'copy-failed' | 'speech-unavailable' | 'speech-failed'>();
  const [speaking, setSpeaking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const proseContainerRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const stopSpeech = useRef<(() => void) | undefined>(undefined);
  const menuId = useId();

  useEffect(prepareReplySpeech, []);
  useEffect(() => () => stopSpeech.current?.(), [voteKey]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 2200);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleHoverSources = useCallback((ids: readonly string[]) => {
    setLitFromSource((prev) => {
      if (prev.size === ids.length && ids.every((item) => prev.has(item))) return prev;
      return new Set(ids);
    });
  }, []);

  const plainBody = useCallback(() => {
    const el = proseContainerRef.current?.querySelector<HTMLElement>('.assistant-prose');
    return el?.innerText?.trim() || text;
  }, [text]);

  const getCopyText = useCallback(() => {
    const body = plainBody();
    if (!sources.length) return body;
    return `${body}\n\n来源：\n${sources.map((s, idx) => `[${idx + 1}] ${s.title}${s.snippet ? ` (${s.snippet})` : ''}`).join('\n')}`;
  }, [plainBody, sources]);

  const copyValue = useCallback(async (value: string) => {
    try {
      await copyChatText(value);
    } catch {
      setNotice('copy-failed');
    }
  }, []);

  const handleFeedback = useCallback((value: 'up' | 'down' | null, reason?: string) => {
    if (!voteKey) return;
    const mapped: Rating | undefined = value === 'up' ? 'helpful' : value === 'down' ? 'unhelpful' : undefined;
    try {
      if (mapped) window.localStorage.setItem(voteKey, mapped);
      else window.localStorage.removeItem(voteKey);
      if (reasonKey) {
        if (mapped === 'unhelpful' && reason) window.localStorage.setItem(reasonKey, reason);
        else window.localStorage.removeItem(reasonKey);
      }
    } catch {
      /* In-memory feedback remains active when storage is unavailable. */
    }
  }, [voteKey, reasonKey]);

  const toggleSpeech = useCallback(() => {
    if (speaking) {
      stopSpeech.current?.();
      return;
    }
    setNotice(undefined);
    setSpeaking(true);
    try {
      stopSpeech.current = readReplyAloud(plainBody(), () => setSpeaking(false), () => setNotice('speech-failed'));
    } catch {
      setSpeaking(false);
      setNotice('speech-unavailable');
    }
  }, [speaking, plainBody]);

  const date = createdAt ? new Date(createdAt) : null;
  const dated = !!date && Number.isFinite(date.getTime());
  const exactTime = dated ? fullTime.format(date) : '';
  const timeStatus = dated ? `${weekday.format(date)}${clock.format(date)}` : '';

  const errorNotice = notice === 'copy-failed'
    ? '复制失败'
    : notice === 'speech-unavailable'
      ? '没有可用的本地朗读语音'
      : notice === 'speech-failed'
        ? '朗读中断'
        : undefined;

  const extraActions = (
    <>
      <button
        type="button"
        className="ui-ansc__action"
        aria-label={speaking ? '停止朗读' : '朗读回复'}
        title={speaking ? '停止朗读' : '朗读回复'}
        aria-pressed={speaking}
        onClick={toggleSpeech}
      >
        <Glyph name={speaking ? 'stop' : 'volume'} size={14}/>
      </button>
      <button
        ref={moreButtonRef}
        type="button"
        className="ui-ansc__action"
        aria-label="更多回复操作"
        title="更多"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        onClick={() => setMenuOpen((open) => !open)}
      >
        <Glyph name="more" size={14}/>
      </button>
      {menuOpen && (
        <NavigationMenu
          id={menuId}
          title="回复操作"
          anchor={moreButtonRef}
          placement="above"
          width={174}
          onClose={() => setMenuOpen(false)}
          actions={[
            {label: '复制 Markdown', icon: 'copy', run: () => void copyValue(text)},
            ...(dated ? [{label: '复制回复时间', icon: 'clock' as const, run: () => void copyValue(exactTime)}] : []),
          ]}
        />
      )}
    </>
  );

  const highlightCtx = useMemo(() => ({litIds: litFromSource, onHover: setHoveredRefId}), [litFromSource]);

  return (
    <AIAnswer
      className="lake-ai-answer"
      sources={sources}
      answer={text}
      streaming={streaming}
      animate={animate || liveSeenRef.current}
      smoothHeight={smoothHeight && streaming}
      hideLabel
      hideFooter={!showActions || !text.trim()}
      highlightedSourceId={hoveredRefId}
      onHoverSources={handleHoverSources}
      voteKey={voteKey}
      initialVote={savedRating === 'helpful' ? 'up' : savedRating === 'unhelpful' ? 'down' : null}
      initialReason={savedReason ?? null}
      onFeedback={handleFeedback}
      feedbackReasons={lakeFeedbackReasons}
      getCopyText={getCopyText}
      onCopy={(copiedText) => copyValue(copiedText)}
      extraActions={extraActions}
      statusText={errorNotice ?? timeStatus}
      statusContent={!errorNotice && dated ? <time dateTime={date.toISOString()} title={exactTime}>{timeStatus}</time> : undefined}
      actionsActive={menuOpen || speaking || !!notice}
      labels={lakeLabels}
      inlineStyles={false}
      afterAnswer={afterAnswer}
      renderAnswer={() => (
        <AnswerSourceHighlightContext.Provider value={highlightCtx}>
          <div ref={proseContainerRef} className="lake-ai-answer-prose">
            {children}
          </div>
        </AnswerSourceHighlightContext.Provider>
      )}
    />
  );
}
