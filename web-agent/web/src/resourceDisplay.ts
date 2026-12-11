import type {Message, Resource} from '../../shared/contracts';

export type ResourceNicknameResolver = {
  aliases: ReadonlyMap<string, Resource | null>;
  pattern: RegExp | null;
  fallbackResource?: Resource;
};

export type ResourceNicknamePart =
  | {kind: 'text'; text: string}
  | {kind: 'resource'; resource: Resource; alias: string};

const NON_HOST_HYPHEN_TOKENS = new Set([
  'read-only',
  'claude-code',
  'utf-8',
  'x86-64',
  'arm-64',
  'in-progress',
  'open-source',
  'docker-compose',
  'free-m',
]);

const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function addAlias(aliases: Map<string, Resource | null>, raw: unknown, resource: Resource, minLen = 3) {
  if (typeof raw !== 'string') return;
  const trimmed = raw.trim();
  if (trimmed.length < minLen) return;
  const key = trimmed.toLowerCase();
  const prev = aliases.get(key);
  if (prev === undefined) {
    aliases.set(key, resource);
  } else if (prev !== null && prev.id !== resource.id) {
    aliases.set(key, null);
  }
}

function boundaryOk(text: string, start: number, end: number): boolean {
  const before = text[start - 1] ?? '';
  const after = text[end] ?? '';
  if (/[a-zA-Z0-9_.\-/\\]/.test(before)) return false;
  if (/[a-zA-Z0-9_.\-/\\]/.test(after)) return false;
  return true;
}

/** Builds an unambiguous lookup from hostnames / resource IDs / observed bindings to Lake display names. */
export function buildResourceNicknameResolver(options: {
  resources?: readonly Resource[];
  messages?: readonly Message[];
  targetResourceIds?: readonly string[];
  dispatchText?: string;
}): ResourceNicknameResolver {
  const resources = options.resources ?? [];
  const aliases = new Map<string, Resource | null>();

  for (const resource of resources) {
    addAlias(aliases, resource.id, resource, 6);
    if (resource.id.length >= 8) {
      addAlias(aliases, resource.id.slice(0, 8), resource, 8);
    }
    addAlias(aliases, resource.ssh?.host, resource, 3);
    addAlias(aliases, resource.settings?.host, resource, 3);
    addAlias(aliases, resource.settings?.hostname, resource, 3);
    addAlias(aliases, resource.settings?.hostName, resource, 3);
    addAlias(aliases, resource.settings?.alias, resource, 2);
    addAlias(aliases, resource.jumpServer?.assetId, resource, 6);
  }

  // Learn observed hostnames bound to a unique resource ID in session messages (e.g. "jdy-4c8g-host（资源 37ba131d...").
  const observedTexts: string[] = [];
  if (options.dispatchText) observedTexts.push(options.dispatchText);
  for (const msg of options.messages ?? []) {
    if (msg.text) observedTexts.push(msg.text);
  }
  const bindingRe = /\b([a-z0-9][a-z0-9._-]{2,63})\s*[（(]\s*资源\s*([a-z0-9]{6,64})/gi;
  for (const text of observedTexts) {
    for (const m of text.matchAll(bindingRe)) {
      const host = m[1]!;
      const idPrefix = m[2]!.toLowerCase();
      const matched = resources.filter((r) => r.id.toLowerCase().startsWith(idPrefix));
      if (matched.length === 1) {
        addAlias(aliases, host, matched[0]!, 3);
      }
    }
    for (const resource of resources) {
      if (!resource.name) continue;
      const escName = escapePattern(resource.name);
      const nameAfterHostRe = new RegExp(`\\b([a-z0-9][a-z0-9._-]{2,63})\\s*[（(]\\s*${escName}\\s*[）)]`, 'gi');
      for (const m of text.matchAll(nameAfterHostRe)) {
        addAlias(aliases, m[1]!, resource, 3);
      }
      const hostAfterNameRe = new RegExp(`${escName}\\s*[（(]\\s*([a-z0-9][a-z0-9._-]{2,63})\\s*[）)]`, 'gi');
      for (const m of text.matchAll(hostAfterNameRe)) {
        addAlias(aliases, m[1]!, resource, 3);
      }
    }
  }

  // Also allow matching canonical resource.name so splitResourceNicknameParts can style chips consistently.
  for (const resource of resources) {
    addAlias(aliases, resource.name, resource, 2);
  }

  let fallbackResource: Resource | undefined;
  const targetIds = [...new Set((options.targetResourceIds ?? []).filter(Boolean))];
  if (targetIds.length === 1) {
    fallbackResource = resources.find((r) => r.id === targetIds[0]);
  }
  if (!fallbackResource && options.dispatchText) {
    const mentioned = resources.filter((r) => r.name && options.dispatchText!.includes(r.name));
    if (mentioned.length === 1) fallbackResource = mentioned[0];
  }
  if (!fallbackResource) {
    const remote = resources.filter((r) => r.kind !== 'local');
    if (remote.length === 1) fallbackResource = remote[0];
  }

  const keys = [...aliases.entries()]
    .filter(([, value]) => value !== null)
    .map(([key]) => key)
    .sort((a, b) => b.length - a.length);
  const pattern = keys.length ? new RegExp(keys.map(escapePattern).join('|'), 'gi') : null;

  return {aliases, pattern, fallbackResource};
}

const HYPHEN_HOST_WITH_CONTEXT_RE =
  /(?:(定位|确认|检查|核对|查找|排查|读取|采集|目标|主机|服务器)\s+([a-z][a-z0-9]*(?:-[a-z0-9]+)+)(?=\s*(?:对应|的|所在|当前)?\s*(?:资源|主机|服务器|节点|与|上|中|配置|连接|[（(,，。]|$))|\b([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\s*(?=(?:对应|的|所在|当前)?\s*(?:资源|主机|服务器|节点)))/gi;

function isLikelyHostToken(token: string): boolean {
  const lower = token.toLowerCase();
  if (NON_HOST_HYPHEN_TOKENS.has(lower) || lower.startsWith('gpt-') || lower.startsWith('claude-')) {
    return false;
  }
  return /\d/.test(lower) || lower.split('-').length >= 3 || /(?:host|node|srv|server|db|web|prod|staging|dev)$/.test(lower);
}

function resourceMentionBounds(text: string, start: number, end: number) {
  // Include Markdown backticks only when the reference is the entire code span.
  let opening = start;
  while (text[opening - 1] === '`') opening--;
  const ticks = text.slice(opening, start);
  if (ticks && text[opening - 1] !== '\\' && text.startsWith(ticks, end) && text[end + ticks.length] !== '`') {
    start = opening;
    end += ticks.length;
  }
  // A parenthesis can be dropped with a duplicate only if it contains just the alias.
  let left = start;
  let right = end;
  while (text[left - 1] === ' ' || text[left - 1] === '\t') left--;
  while (text[right] === ' ' || text[right] === '\t') right++;
  const open = text[left - 1];
  const close = text[right];
  if ((open === '(' && close === ')') || (open === '（' && close === '）')) {
    return {start: left - 1, end: right + 1};
  }
  return {start, end};
}

/** Splits text into literal segments and matched Resource nickname segments without guessing ambiguous resources. */
export function splitResourceNicknameParts(text: string, resolver: ResourceNicknameResolver): ResourceNicknamePart[] {
  if (!text) return [];
  const hits: {start: number; end: number; resource: Resource}[] = [];

  if (resolver.pattern) {
    for (const match of text.matchAll(resolver.pattern)) {
      const start = match.index!;
      const end = start + match[0].length;
      if (!boundaryOk(text, start, end)) continue;
      const resource = resolver.aliases.get(match[0].toLowerCase());
      if (resource) hits.push({start, end, resource});
    }
  }

  if (resolver.fallbackResource) {
    for (const match of text.matchAll(HYPHEN_HOST_WITH_CONTEXT_RE)) {
      const token = match[2] ?? match[3];
      if (!token || !isLikelyHostToken(token) || resolver.aliases.get(token.toLowerCase()) === null) continue;
      const tokenOffset = match[2]
        ? match.index! + (match[1]?.length ?? 0) + match[0].slice(match[1]?.length ?? 0).indexOf(token)
        : match.index!;
      const tokenEnd = tokenOffset + token.length;
      if (!boundaryOk(text, tokenOffset, tokenEnd)) continue;
      if (hits.some((h) => h.start < tokenEnd && tokenOffset < h.end)) continue;
      hits.push({start: tokenOffset, end: tokenEnd, resource: resolver.fallbackResource});
    }
  }

  if (!hits.length) return [{kind: 'text', text}];
  hits.sort((a, b) => a.start - b.start || b.end - a.end);

  const parts: ResourceNicknamePart[] = [];
  let cursor = 0;
  let previousResourceId: string | undefined;
  for (const hit of hits) {
    if (hit.start < cursor) continue;
    const mention = resourceMentionBounds(text, hit.start, hit.end);
    const hasSeparateBounds = mention.start >= cursor;
    const end = hasSeparateBounds ? mention.end : hit.end;
    const duplicate = hasSeparateBounds && previousResourceId === hit.resource.id &&
      /^[ \t\u00a0\u3000/·:：-]*$/u.test(text.slice(cursor, mention.start));
    if (!duplicate) {
      if (hit.start > cursor) parts.push({kind: 'text', text: text.slice(cursor, hit.start)});
      parts.push({kind: 'resource', resource: hit.resource, alias: text.slice(hit.start, hit.end)});
      if (end > hit.end) parts.push({kind: 'text', text: text.slice(hit.end, end)});
    }
    cursor = end;
    previousResourceId = hit.resource.id;
  }
  if (cursor < text.length) {
    parts.push({kind: 'text', text: text.slice(cursor)});
  }
  return parts;
}

/** Replaces unambiguous raw hostnames / asset IDs in plain strings with their Lake resource display names. */
export function resolveResourceNicknamesText(text: string, resolver: ResourceNicknameResolver): string {
  if (!text) return text;
  const parts = splitResourceNicknameParts(text, resolver);
  if (parts.length === 1 && parts[0]!.kind === 'text') return text;
  return parts.map((part) => {
    if (part.kind === 'text') return part.text;
    const {name, id} = part.resource;
    // A shared display name would hide the identity of both exact aliases in Markdown.
    return resolver.aliases.get(name.trim().toLowerCase())?.id === id ? name : part.alias;
  }).join('');
}
