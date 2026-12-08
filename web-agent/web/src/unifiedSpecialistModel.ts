import type {AICard, Message, SpecialistReplyAuthor, SuperTask} from '../../shared/contracts';
import type {CodexActivityItem} from '../../shared/codex-activity';
import type {SpecialistSteps} from '../../shared/specialist-steps';
import {specialistReportMarkdown} from './assistantProse';
import type {CitedSegment, CitedSource} from './components/ui/cited-answer-clean';
import {planMarkdown} from './PlanMode';
import {buildSpecialistDualSummary} from './specialistReportSummary';
import {specialistInterimText} from './SpecialistReplyCursor';

export type UnifiedSpecialistSourceInput = {
  id: string;
  workerId: string;
  name: string;
  roleId?: string;
  avatarId?: SpecialistReplyAuthor['avatarId'];
  execution?: SpecialistReplyAuthor['execution'];
  taskTitle?: string;
  durationMs?: number;
  text: string;
  createdAt?: string;
  message?: Message;
  steps?: SpecialistSteps;
  activity?: readonly CodexActivityItem[];
};

export type UnifiedLiveSpecialistInput = {
  id: string;
  workerId: string;
  name: string;
  roleId?: string;
  avatarId?: string;
  execution?: SpecialistReplyAuthor['execution'];
  taskTitle: string;
  status: 'thinking' | 'running' | 'waiting' | 'done' | 'reported' | 'incomplete' | 'failed';
  statusLabel: string;
  doneSteps: number;
  totalSteps: number;
  activeStepId?: string;
  steps?: SpecialistSteps;
  activity: readonly CodexActivityItem[];
  nativeCalls: readonly AICard[];
  concluding?: boolean;
  findingText?: string;
  findingSeverity?: 'normal' | 'warning' | 'critical';
  elapsedMs?: number;
  updatedAt?: string;
  settled: boolean;
};

export type UnifiedLifecycleStage = 'thinking' | 'executing' | 'synthesizing' | 'settled';
export type JointSummaryProgress = 'awaiting' | 'summarizing';

const pausedReportNotice = /^这次检查还没完成[，,]?\s*已暂停[。.]?$/u;

/** Report delivery and completion of the assigned work are independent. */
export function unifiedSpecialistOutcome(
  task: Pick<SuperTask,'state'|'reportedOutcome'> | undefined,
  report: Pick<Message,'text'> | undefined,
  failure?: string,
): Pick<UnifiedLiveSpecialistInput,'status'|'statusLabel'> | undefined {
  if (failure || task?.state === 'failed') return {status:'failed', statusLabel:failure || '执行未完成'};
  if (task?.state === 'cancelled') return {status:'incomplete', statusLabel:'已停止'};
  const lead = report?.text.trim().split(/\r?\n\s*\r?\n/, 1)[0];
  if (task?.state === 'paused' || (lead && pausedReportNotice.test(lead))) {
    return {status:'incomplete', statusLabel:'已暂停'};
  }
  if (task?.state === 'blocked') return {status:'incomplete', statusLabel:'暂无法继续'};
  if (task?.reportedOutcome === 'partial') return {status:'incomplete', statusLabel:'部分完成'};
  if (task?.state === 'completed') return {status:'done', statusLabel:'已完成'};
  if (report) return {status:'reported', statusLabel:'报告已收到'};
}

export type UnifiedLiveFinding = {
  id: string;
  workerId: string;
  name: string;
  severity: 'normal' | 'warning' | 'critical';
  badge: string;
  text: string;
};

export type UnifiedCitedReportModel = {
  sources: CitedSource[];
  conciseSegments: CitedSegment[];
  detailedSegments: CitedSegment[];
  markdown: string;
  hasDualView: boolean;
  anyPaused: boolean;
  totalDurationMs?: number;
  copyText: {concise: string; detailed: string};
};

function executionLabel(execution?: SpecialistReplyAuthor['execution']): string | undefined {
  if (!execution) return undefined;
  if (execution.kind === 'acp') {
    if (execution.agent === 'claude-code') return 'Claude Code';
    if (execution.agent === 'codex') return 'Codex';
    return execution.agent;
  }
  return undefined;
}

function cleanPlainMarkdown(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, '\n')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function trimLeadSentences(text: string, maxSentences = 2, maxChars = 190): string {
  const clean = cleanPlainMarkdown(text);
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const ends = [...clean.matchAll(/[。！？.!?]+[”’」』】）)]*(?=\s|$)/gu)];
  for (let i = 0; i < ends.length; i += 1) {
    const endOffset = ends[i]!.index! + ends[i]![0].length;
    if (i + 1 >= maxSentences || endOffset >= maxChars * 0.72) {
      if (endOffset <= maxChars + 40) return clean.slice(0, endOffset).trim();
      break;
    }
  }
  return `${clean.slice(0, maxChars).trimEnd()}…`;
}

function extractHighlights(text: string): string[] {
  const tokens = text.match(/\b\d+(?:\.\d+)?(?:\s*(?:GiB|MiB|KiB|GB|MB|KB|ms|s|%)|(?:\s*[-–]\s*\d+(?:\.\d+)?%?)?)|\b[a-z][a-z0-9_/-]{3,}\b/giu) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokens) {
    const clean = token.trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
    if (out.length >= 6) break;
  }
  return out;
}

function matchSourcesForSentence(
  sentence: string,
  sources: readonly {id: string; name: string; title: string; tokens: Set<string>}[],
): string[] {
  const matched: string[] = [];
  const lower = sentence.toLowerCase();
  for (const src of sources) {
    if (src.name && sentence.includes(src.name)) {
      matched.push(src.id);
      continue;
    }
    let hits = 0;
    for (const token of src.tokens) {
      if (token.length >= 3 && lower.includes(token)) hits += 1;
    }
    if (hits >= 1) matched.push(src.id);
  }
  return matched.length ? matched : sources.map((s) => s.id);
}

function formatConciseTakeaway(concise: string, stripConclusionPrefix = false): {paused: boolean; text: string} {
  const blocks = concise
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (!blocks.length) return {paused: false, text: ''};
  const paused = pausedReportNotice.test(blocks[0]!) && blocks.length > 1;
  const rest = paused ? blocks.slice(1) : blocks;
  const nonTable = stripConclusionPrefix ? rest.filter((b) => !b.startsWith('|')) : rest;
  const selected = nonTable.length ? nonTable : rest;
  let body = selected.join(' ').trim();
  if (stripConclusionPrefix) {
    body = body.replace(/(?:^|\s+)(?:最终结论|综合结论|核心结论|总结|结论|小结)[：:]\s*/gu, (m) => (/^\s/.test(m) ? ' ' : ''));
  }
  return {paused, text: body};
}

function stripPausedLead(markdown: string): string {
  const blocks = markdown
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length >= 2 && pausedReportNotice.test(blocks[0]!)) {
    return blocks.slice(1).join('\n\n').trim();
  }
  return markdown.trim();
}

function stripConclusionLeadBlock(markdown: string): string {
  const blocks = markdown
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length >= 2) {
    const plainFirst = blocks[0]!.replace(/\*\*(.+?)\*\*/g, '$1').trim();
    if (/^(?:最终结论|综合结论|核心结论|总结|结论|小结)[：:]/u.test(plainFirst)) {
      return blocks.slice(1).join('\n\n').trim();
    }
  }
  return markdown.trim();
}

/** Combines multiple settled specialist reports (or a Pilot joint summary) into one CitedAnswer model. */
export function buildUnifiedCitedReport(
  inputs: readonly UnifiedSpecialistSourceInput[],
  options?: {jointSummaryText?: string; formatText?: (text: string) => string},
): UnifiedCitedReportModel {
  const fmt = options?.formatText ?? ((value: string) => value);
  const cleanedInputs = inputs.map((item) => {
    const rawClean = specialistReportMarkdown(planMarkdown(item.text || '')).trim();
    const clean = fmt(rawClean);
    const dual = clean ? buildSpecialistDualSummary(clean) : undefined;
    const concise = dual ? cleanPlainMarkdown(dual.concise) : trimLeadSentences(clean, 2, 190);
    const plain = cleanPlainMarkdown(clean);
    const bodyMd = stripPausedLead(clean);
    const hasRichDetails = /\n{2,}/.test(bodyMd) || /^(?:\s*[-*+] |\s*\d+\. |\| |#{1,6} )/m.test(bodyMd);
    const backend = executionLabel(item.execution);
    const metaParts = [backend].filter(Boolean);
    const title = fmt(item.taskTitle?.trim() || '') || (backend ? `${backend} 专项核查` : '专项核查结论');
    const highlights = extractHighlights(plain);
    const quote = plain.length > 900 ? `${plain.slice(0, 900).trimEnd()}…` : plain;
    const tokens = new Set(
      [...(plain.toLowerCase().match(/[a-z0-9_./-]{3,}|\d+(?:\.\d+)?%?/g) ?? [])],
    );

    return {
      item,
      clean,
      bodyMd,
      hasRichDetails,
      concise: concise || plain || '已完成核查并交付结论。',
      detailed: plain || concise || '已完成核查并交付结论。',
      source: {
        id: item.id,
        site: item.name,
        title,
        date: metaParts.length ? metaParts.join(' · ') : undefined,
        quote: quote || undefined,
        highlight: highlights.length ? highlights : undefined,
      } satisfies CitedSource,
      tokens,
    };
  });

  const sources: CitedSource[] = cleanedInputs.map((entry) => entry.source);
  const matcherEntries = cleanedInputs.map((entry) => ({
    id: entry.source.id,
    name: entry.source.site,
    title: entry.source.title,
    tokens: entry.tokens,
  }));

  const joint = options?.jointSummaryText?.trim()
    ? fmt(cleanPlainMarkdown(specialistReportMarkdown(planMarkdown(options.jointSummaryText))))
    : '';

  const conciseSegments: CitedSegment[] = [];
  const detailedSegments: CitedSegment[] = [];
  const merged = cleanedInputs.length > 1;
  let anyPaused = false;

  for (const entry of cleanedInputs) {
    if (formatConciseTakeaway(entry.concise, false).paused) anyPaused = true;
  }

  if (joint) {
    const paras = joint.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    for (let pIdx = 0; pIdx < paras.length; pIdx += 1) {
      const sentences = paras[pIdx]!
        .split(/(?<=[。！？.!?])\s*/u)
        .map((s) => s.trim())
        .filter(Boolean);
      for (let sIdx = 0; sIdx < sentences.length; sIdx += 1) {
        const sentence = sentences[sIdx]!;
        const prefix = sIdx === 0 ? '' : ' ';
        conciseSegments.push({
          text: `${prefix}${sentence}`,
          cite: matchSourcesForSentence(sentence, matcherEntries),
          paragraph: sIdx === 0 && pIdx > 0,
        });
      }
    }
    if (cleanedInputs.length) {
      for (let pIdx = 0; pIdx < paras.length; pIdx += 1) {
        detailedSegments.push({
          text: paras[pIdx]!,
          cite: matchSourcesForSentence(paras[pIdx]!, matcherEntries),
          paragraph: pIdx > 0,
        });
      }
      for (const [idx, entry] of cleanedInputs.entries()) {
        const titleSuffix = entry.source.title && entry.source.title !== entry.source.site
          ? `（${entry.source.title}）`
          : '';
        detailedSegments.push({
          lead: `${idx + 1}. ${entry.source.site}${titleSuffix}：`,
          text: `\n${entry.detailed}`,
          cite: [entry.source.id],
          paragraph: true,
        });
      }
    }
  } else {
    for (const [idx, entry] of cleanedInputs.entries()) {
      const {paused, text: takeaway} = formatConciseTakeaway(entry.concise, merged);
      conciseSegments.push({
        lead: !merged && paused ? '（已暂停）' : undefined,
        text: `${merged && idx > 0 ? ' ' : ''}${takeaway}`,
        cite: [entry.source.id],
        paragraph: false,
      });
      const titleSuffix = entry.source.title && entry.source.title !== entry.source.site
        ? `（${entry.source.title}）`
        : '';
      detailedSegments.push({
        lead: `${idx + 1}. ${entry.source.site}${titleSuffix}：`,
        text: `\n${entry.detailed}`,
        cite: [entry.source.id],
        paragraph: idx > 0,
      });
    }
  }

  const durations = inputs
    .map((i) => i.durationMs)
    .filter((ms): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0);
  const totalDurationMs = durations.length ? Math.max(...durations) : undefined;

  const conciseCopy = conciseSegments.map((s) => `${s.paragraph ? '\n\n' : ''}${s.lead ?? ''}${s.text}`).join('').trim();
  const detailedCopy = detailedSegments.map((s) => `${s.paragraph ? '\n\n' : ''}${s.lead ?? ''}${s.text}`).join('').trim();

  let markdown = '';
  if (options?.jointSummaryText?.trim()) {
    markdown = fmt(specialistReportMarkdown(planMarkdown(options.jointSummaryText))).trim();
  } else {
    const leadSummary = conciseCopy;
    if (!cleanedInputs.some((entry) => entry.hasRichDetails)) {
      markdown = leadSummary;
    } else {
      const sections = cleanedInputs.map((entry, idx) => {
        const detailBody = stripConclusionLeadBlock(entry.bodyMd);
        return `#### ${idx + 1}. ${entry.source.site}\n\n${detailBody || entry.bodyMd}`;
      });
      markdown = [leadSummary, '### 核查结果', ...sections].filter(Boolean).join('\n\n');
    }
  }

  return {
    sources,
    conciseSegments,
    detailedSegments,
    markdown,
    hasDualView: detailedCopy.length > conciseCopy.length + 24 || !!joint,
    anyPaused,
    totalDurationMs,
    copyText: {concise: conciseCopy, detailed: markdown || detailedCopy},
  };
}

/** Extracts a single factual live finding from an active specialist row without inventing facts. */
export function deriveLiveSpecialistFinding(input: UnifiedLiveSpecialistInput): UnifiedLiveFinding | undefined {
  if (input.status === 'waiting') {
    return {
      id: input.workerId,
      workerId: input.workerId,
      name: input.name,
      severity: 'warning',
      badge: '待确认',
      text: input.statusLabel || '等待确认后继续执行',
    };
  }
  if (input.status === 'failed') {
    return {
      id: input.workerId,
      workerId: input.workerId,
      name: input.name,
      severity: 'critical',
      badge: '未完成',
      text: input.statusLabel || '执行未完成',
    };
  }

  const rawText = input.findingText?.trim();
  if (rawText) {
    const clean = cleanPlainMarkdown(specialistInterimText(rawText));
    const lead = trimLeadSentences(clean, 1, 120);
    if (lead) {
      const warnRe = /警告|告警|异常|瓶颈|阻塞|锁等待|超时|不足|failed|error/i;
      const severity: UnifiedLiveFinding['severity'] = input.findingSeverity
        ?? (warnRe.test(lead) ? 'warning' : 'normal');
      const badge = severity === 'critical' ? '定位' : severity === 'warning' ? '提示' : input.settled ? '已完成' : '进展';
      return {
        id: input.workerId,
        workerId: input.workerId,
        name: input.name,
        severity,
        badge,
        text: lead,
      };
    }
  }

  const lastDoneOp = [...input.activity].reverse().find((item) => item.kind !== 'text' && item.kind !== 'task' && item.status === 'completed');
  if (input.settled && !lastDoneOp) {
    return {
      id: input.workerId,
      workerId: input.workerId,
      name: input.name,
      severity: 'normal',
      badge: '已完成',
      text: input.taskTitle || '已完成核查',
    };
  }

  return undefined;
}

/** Determines the shared 4-stage lifecycle phase for a unified multi-specialist turn. */
export function computeUnifiedLifecycleStage(
  items: readonly UnifiedLiveSpecialistInput[],
  options?: {hasJointConclusion?: boolean; jointSummaryProgress?: JointSummaryProgress},
): UnifiedLifecycleStage {
  if (options?.hasJointConclusion) return 'settled';
  if (!items.length) return 'thinking';
  if (options?.jointSummaryProgress === 'summarizing') return 'synthesizing';
  const allSettled = items.every((item) => item.settled || item.status === 'failed');
  if (allSettled) {
    return options?.jointSummaryProgress === 'awaiting' ? 'synthesizing' : 'settled';
  }
  const allReadyToSynthesize = items.every(
    (item) => item.settled || item.concluding || item.status === 'done' || item.status === 'failed',
  );
  if (allReadyToSynthesize) {
    return 'synthesizing';
  }
  const hasAnyExecutionSignal = items.some(
    (item) =>
      item.status !== 'thinking'
      || item.totalSteps > 0
      || item.activity.some((act) => act.kind !== 'text' && act.kind !== 'task')
      || item.nativeCalls.length > 0
      || !!item.findingText?.trim(),
  );
  return hasAnyExecutionSignal ? 'executing' : 'thinking';
}
