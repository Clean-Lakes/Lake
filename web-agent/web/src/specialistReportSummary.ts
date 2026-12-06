export type SpecialistSummaryView = 'concise' | 'detailed';
export type SpecialistDualSummary = {concise: string; detailed: string; hasConclusion: boolean};

type ReportBlock = {
  kind: 'heading' | 'code' | 'table' | 'list' | 'paragraph';
  text: string;
};

const CONCLUSION_RE = /^(?:#{1,4}\s*)?(?:\*\*)?(?:最终结论|综合结论|核心结论|总结|结论|判定|处理建议|建议|小结)(?:\*\*)?[：:]/u;

function isTableSeparator(line: string): boolean {
  return /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/.test(line.trim());
}

function splitReportBlocks(markdown: string): ReportBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReportBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = /^(`{3,}|~{3,})/.exec(line.trimStart());
    if (fence) {
      const marker = fence[1]!;
      const start = i;
      i += 1;
      while (i < lines.length && !lines[i]!.trimStart().startsWith(marker)) {
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({kind: 'code', text: lines.slice(start, i).join('\n').trim()});
      continue;
    }

    if (/^#{1,6}\s+\S/.test(line.trimStart())) {
      blocks.push({kind: 'heading', text: line.trim()});
      i += 1;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const start = i;
      i += 2;
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) {
        i += 1;
      }
      blocks.push({kind: 'table', text: lines.slice(start, i).join('\n').trim()});
      continue;
    }

    if (/^\s*(?:[-*+]|\d+[.)])\s+\S/.test(line)) {
      const start = i;
      i += 1;
      while (
        i < lines.length &&
        lines[i]!.trim() &&
        (/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[i]!) || /^\s{2,}\S/.test(lines[i]!))
      ) {
        i += 1;
      }
      blocks.push({kind: 'list', text: lines.slice(start, i).join('\n').trim()});
      continue;
    }

    const start = i;
    i += 1;
    while (
      i < lines.length &&
      lines[i]!.trim() &&
      !/^(`{3,}|~{3,})/.test(lines[i]!.trimStart()) &&
      !/^#{1,6}\s+\S/.test(lines[i]!.trimStart()) &&
      !(lines[i]!.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) &&
      !/^\s*(?:[-*+]|\d+[.)])\s+\S/.test(lines[i]!)
    ) {
      i += 1;
    }
    blocks.push({kind: 'paragraph', text: lines.slice(start, i).join('\n').trim()});
  }

  return blocks;
}

function trimSentences(text: string, maxSentences = 2, maxChars = 180): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  const ends = [...clean.matchAll(/[。！？.!?]+[”’」』】）)]*(?=\s|$)/gu)];
  for (let idx = 0; idx < ends.length; idx += 1) {
    const endOffset = ends[idx]!.index! + ends[idx]![0].length;
    if (idx + 1 >= maxSentences || endOffset >= maxChars * 0.72) {
      if (endOffset <= maxChars + 40) {
        return clean.slice(0, endOffset).trim();
      }
      break;
    }
  }
  return clean;
}

function compactBullets(listText: string, limit = 3): string[] {
  const items: string[] = [];
  for (const raw of listText.split('\n')) {
    const trimmed = raw.trim();
    if (/^(?:[-*+]|\d+[.)])\s+\S/.test(trimmed)) {
      const normalized = trimmed.replace(/^(?:\d+[.)])\s+/, '- ');
      items.push(normalized.length > 140 ? trimSentences(normalized, 1, 130) : normalized);
      if (items.length >= limit) break;
    }
  }
  return items;
}

/** Extracts a factual concise view alongside the full detailed report when the report is long/structured. */
export function buildSpecialistDualSummary(
  markdown: string,
  options?: {streaming?: boolean},
): SpecialistDualSummary | undefined {
  const trimmed = markdown.trim();
  if (trimmed.length < 160) return undefined;

  const blocks = splitReportBlocks(trimmed);
  if (blocks.length < 2) return undefined;
  const hasStructuredBlock = blocks.some((b) => b.kind === 'table' || b.kind === 'code') || blocks.length >= 3;
  if (!hasStructuredBlock && trimmed.length < 220) return undefined;

  const paragraphs = blocks.filter((b) => b.kind === 'paragraph');
  const lists = blocks.filter((b) => b.kind === 'list');
  const conclusion = [...blocks].reverse().find((b) => CONCLUSION_RE.test(b.text));
  const opening = paragraphs.find((b) => b !== conclusion);

  const selected: string[] = [];

  if (options?.streaming) {
    if (opening) {
      const lead = trimSentences(opening.text, 2, 180);
      if (lead) selected.push(lead);
    }
    if (conclusion && conclusion.text !== selected[0]) {
      selected.push(conclusion.text);
    }
    if (!selected.length && lists.length) {
      const bullets = compactBullets(lists[0]!.text, 2);
      if (bullets.length) selected.push(bullets.join('\n'));
    }
  } else if (conclusion) {
    if (opening && opening.text !== conclusion.text) {
      const lead = trimSentences(opening.text, 2, 180);
      if (lead && lead !== conclusion.text) selected.push(lead);
    }
    selected.push(conclusion.text);
    if (selected.length === 1 && lists.length) {
      const bullets = lists.flatMap((l) => compactBullets(l.text, 2)).slice(0, 2);
      if (bullets.length) selected.push(bullets.join('\n'));
    }
  } else {
    if (opening) {
      selected.push(trimSentences(opening.text, 2, 180));
    }
    if (lists.length) {
      const bullets = lists.flatMap((l) => compactBullets(l.text, 3)).slice(0, 3);
      if (bullets.length) selected.push(bullets.join('\n'));
    } else {
      const secondary = paragraphs.find((p) => p !== opening);
      if (secondary) selected.push(trimSentences(secondary.text, 1, 140));
    }
  }

  const concise = selected.filter(Boolean).join('\n\n').trim();
  if (!concise) return undefined;
  if (concise.length > trimmed.length * 0.78) return undefined;
  if (trimmed.length - concise.length < 50) return undefined;

  return {concise, detailed: markdown, hasConclusion: !!conclusion};
}
