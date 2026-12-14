import type { DutyRule, DutyScope } from '../../web-agent/shared/local-duty';
import { HttpError } from './store';

const identifier = /^[a-zA-Z0-9_-]{1,128}$/;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export function confirmedScope(input: unknown, rules: DutyRule[]): DutyScope {
  if (!record(input)) throw new HttpError(400, '请确认值守范围');
  const { kind, key, value, group, uids } = input;
  if (kind === 'all') return { kind };
  if (kind === 'group' && typeof group === 'string' && group.trim() && rules.some((rule) => rule.group === group))
    return { kind, group };
  if (
    kind === 'rules' &&
    Array.isArray(uids) &&
    uids.length &&
    uids.length <= 500 &&
    uids.every((uid) => typeof uid === 'string' && rules.some((rule) => rule.uid === uid))
  )
    return { kind, uids: [...new Set<string>(uids)] };
  if (
    kind === 'label' &&
    typeof key === 'string' &&
    /^[a-zA-Z_][a-zA-Z_0-9]{0,127}$/.test(key) &&
    typeof value === 'string' &&
    value.trim() &&
    value.length <= 256
  )
    return { kind, key, value };
  throw new HttpError(409, '值守范围无效或规则已变更，请重新核对');
}

// Different label keys can be present on the same alert. Disallow ambiguous
// ownership even when today's sample happens not to contain such a combination.
export function overlaps(a: DutyScope, b: DutyScope, rules: DutyRule[]) {
  if (a.kind === 'ssh' || b.kind === 'ssh') return true; // One sampler and owner per server.
  if (a.kind === 'all' || b.kind === 'all') return true;
  if (a.kind === 'label' || b.kind === 'label')
    return !(a.kind === 'label' && b.kind === 'label' && a.key === b.key && a.value !== b.value);
  if (a.kind === 'group' && b.kind === 'group') return a.group === b.group;
  if (a.kind === 'rules' && b.kind === 'rules') return a.uids.some((uid) => b.uids.includes(uid));
  return rules.some((rule) =>
    [a, b].every((scope) => (scope.kind === 'rules' ? scope.uids.includes(rule.uid) : scope.group === rule.group))
  );
}

function ruleUid(value: unknown) {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' || url.protocol === 'http:')
      return /\/alerting\/(?:grafana\/)?([a-zA-Z0-9_-]{1,128})\/(?:view|edit)\/?$/.exec(url.pathname)?.[1];
  } catch {
    /* URLs in alerts are identifiers only and are never fetched. */
  }
}

export function normalizeAlert(value: unknown) {
  if (!record(value)) return;
  const { fingerprint, startsAt, generatorURL } = value;
  if (
    typeof fingerprint !== 'string' ||
    !identifier.test(fingerprint) ||
    typeof startsAt !== 'string' ||
    !Number.isFinite(Date.parse(startsAt)) ||
    Date.parse(startsAt) > Date.now() + 60000
  )
    return;
  const labels = record(value.labels) ? value.labels : {};
  const alertname = typeof labels.alertname === 'string' ? labels.alertname : '';
  if (['LakeWebhookConnectivity', 'TestAlert'].includes(alertname)) return;
  const uid = ruleUid(generatorURL);
  return {
    fingerprint,
    startsAt: new Date(startsAt).toISOString(),
    uid,
    labels,
    alertname,
    instance: typeof labels.instance === 'string' ? labels.instance : '',
    resolved: value.status === 'resolved',
    critical: typeof labels.severity === 'string' && /^(critical|p0|p1)$/i.test(labels.severity),
  };
}
export type Alert = NonNullable<ReturnType<typeof normalizeAlert>>;

export function matches(scope: DutyScope, rules: DutyRule[], alert: Alert) {
  switch (scope.kind) {
    case 'ssh':
      return false; // SSH observations never come from a Webhook.
    case 'all':
      return true;
    case 'rules':
      return !!alert.uid && scope.uids.includes(alert.uid);
    case 'group':
      return rules.some((rule) => rule.uid === alert.uid && rule.group === scope.group);
    case 'label':
      return Object.hasOwn(alert.labels, scope.key) && alert.labels[scope.key] === scope.value;
  }
}

// Polling a resource is broader than receiving a notification. A snapshot
// without proof of routing must never create new work or bypass muting.
export function activeSnapshot(row: unknown, receiverName?: string) {
  if (!record(row) || !record(row.status) || row.status.state !== 'active') return;
  if (
    ['silencedBy', 'inhibitedBy', 'mutedBy'].some((k) => {
      const list = (row.status as Record<string, unknown>)[k];
      return list !== undefined && (!Array.isArray(list) || list.length > 0);
    })
  )
    return;
  const alert = normalizeAlert(row);
  if (!alert) return;
  const routed =
    !!receiverName &&
    Array.isArray(row.receivers) &&
    row.receivers.some((r) => record(r) && r.name === receiverName);
  return { alert, routed };
}
