import type { LakeEventSource, Resource } from '../../web-agent/shared/contracts';
import type { LakeSSH } from './ssh';
import { SshDutyReader, metricNames, metrics, sshScope } from './ssh-duty';
import type {
  DutyDestination,
  DutyRule,
  LocalDuty,
  LocalDutyCase,
  SshDutyMetric,
  SshDutySample,
} from '../../web-agent/shared/local-duty';
import type { LakeServiceResources } from './service-resources';
import type { LakeSecurity } from './security';
import { HttpError, LakeStore, now } from './store';
import { digest, text } from './tasks';
import { activeSnapshot, confirmedScope, matches, normalizeAlert, overlaps, type Alert } from './duty-scope';

const duties = 'localDuties',
  cases = 'localDutyCases',
  queue = 'localDutyQueue';
const minute = 60_000;
export type Duty = Omit<LocalDuty, 'cases'> & {
  projectId: string;
  roleRevision: number;
  sourceRevision?: number;
  sshPeer?: string;
  resourceRevision: number;
  connectionHash: string;
  executionHash: string;
  rules: DutyRule[];
};
export type DutyGrant = { dutyId: string; revision: number; caseId: string };
export type DutyCase = LocalDutyCase & {
  dutyId: string;
  revision: number;
  fingerprint: string;
  hidden?: true;
};
type Receipt = { id: string; receivedAt: string };
type Work = 'investigate' | 'recover' | 'escalate';
type Notice = 'critical-recovered' | 'critical' | 'due' | 'recovered' | 'failed';
export const dutyNoticeMessageId = (grant: DutyGrant, kind: Notice, sessionId: string) =>
  'duty_notice_' + digest([grant.dutyId, grant.revision, grant.caseId, kind, sessionId]);
type Pending = { work?: Work; notice?: Notice };
type Source = (resourceId: string) => LakeEventSource | null;
type Health = { lastCheckedAt?: string; checkError?: string; nextCheck: number };
type SshState = {
  revision: number;
  sample: SshDutySample;
  tick: number;
  since: Partial<Record<SshDutyMetric, number>>;
  open: Partial<Record<SshDutyMetric, string>>;
};
const issue = (error: unknown) =>
  error instanceof HttpError ? error.message : '专员值守暂不可用，请检查连接与授权';

function destination(input: Record<string, unknown>): DutyDestination {
  const { groupSessionId, groupRevision } = input;
  if (groupSessionId === undefined && groupRevision === undefined) return {};
  if (
    typeof groupSessionId !== 'string' ||
    !groupSessionId.trim() ||
    groupSessionId.length > 128 ||
    typeof groupRevision !== 'number' ||
    !Number.isSafeInteger(groupRevision) ||
    groupRevision < 1
  )
    throw new HttpError(400, '请重新选择通知群聊并核对成员');
  return { groupSessionId, groupRevision };
}

function suspend(store: LakeStore, duty: Duty) {
  return store.put(duties, duty.id, { ...duty, enabled: false, revision: duty.revision + 1 });
}

export function pauseLocalDuties(store: LakeStore, projectId: string, resourceId?: string) {
  for (const d of store.list<Duty>(duties))
    if (d.enabled && d.projectId === projectId && (!resourceId || d.resourceId === resourceId))
      suspend(store, d);
}

export class LocalDuties {
  private readonly health = new Map<string, Health>();
  private readonly retryAt = new Map<string, number>();
  private readonly sshReader: SshDutyReader;
  private readonly sshJobs = new Map<string, AbortController>();
  private readonly cancel = new AbortController();
  private running?: Promise<void>;
  private timer?: ReturnType<typeof setInterval>;
  private source?: Source;
  private wake?: () => void;

  constructor(
    private readonly store: LakeStore,
    private readonly services: LakeServiceResources,
    private readonly security: LakeSecurity,
    private readonly redact: (value: string) => string,
    private readonly executionHash: (projectId: string, roleId: string) => string,
    private readonly authorizeRead: (projectId: string, kind: 'grafana' | 'ssh') => string,
    private readonly group: (
      projectId: string,
      sessionId: string
    ) => { roleIds: string[]; revision?: number } | undefined,
    ssh?: LakeSSH
  ) {
    this.sshReader = new SshDutyReader(store, security, ssh, (projectId) => authorizeRead(projectId, 'ssh'));
  }

  testSsh(projectId: string, input: Record<string, unknown>, signal: AbortSignal) {
    return this.sshReader.test(projectId, input, AbortSignal.any([this.cancel.signal, signal]));
  }

  start(source: Source, wake: () => void) {
    this.source = source;
    this.wake = wake;
    const tick = () => {
      if (!this.running && !this.cancel.signal.aborted && !this.security.readOnly())
        this.running = this.reconcile()
          .catch(() => console.warn('值守核对中断，将自动重试。'))
          .finally(() => {
            this.running = undefined;
          });
    };
    this.timer = setInterval(tick, 10_000);
    this.timer.unref();
    tick();
    if (this.hasPending()) wake();
  }
  async close() {
    clearInterval(this.timer);
    this.cancel.abort();
    await this.running;
  }

  pauseRole(projectId: string, roleId: string) {
    for (const d of this.store.list<Duty>(duties))
      if (d.enabled && d.projectId === projectId && d.roleId === roleId) suspend(this.store, d);
  }

  private resource(projectId: string, resourceId: string) {
    this.store.project(projectId);
    const resource = this.store.require<Resource>('resources', resourceId);
    if (resource.kind !== 'grafana' || resource.projectId !== projectId)
      throw new HttpError(404, '请选择当前项目的 Grafana 资源');
    return resource;
  }

  private checkGrafana(d: Duty) {
    const r = this.resource(d.projectId, d.resourceId);
    if (
      (this.store.get<number>('resourceRevisions', r.id) ?? 1) !== d.resourceRevision ||
      this.services.grafanaRevision(r) !== d.connectionHash
    )
      throw new HttpError(409, 'Grafana 连接已变化，请重新确认值守范围');
    const source = this.store.get<LakeEventSource & { resourceId?: string }>('eventSources', r.id);
    if (
      !source?.enabled ||
      source.resourceId !== r.id ||
      source.projectId !== d.projectId ||
      source.revision !== d.sourceRevision
    )
      throw new HttpError(409, 'Webhook 未启用或已变化，请核对接入配置');
    this.authorizeRead(d.projectId, 'grafana');
    if (this.security.network(d.projectId, String(r.settings?.endpoint), r.id) !== 'allow')
      throw new HttpError(403, '此资源需要人工批准读取，不能自动值守');
  }

  private checkDestination(projectId: string, roleId: string, target: DutyDestination) {
    if (target.groupSessionId === undefined && target.groupRevision === undefined) return;
    const group = target.groupSessionId && this.group(projectId, target.groupSessionId);
    if (!group || (group.revision ?? 1) !== target.groupRevision || !group.roleIds.includes(roleId))
      throw new HttpError(409, '通知群聊或成员已变更，请选择包含值守专员的群聊并重新确认');
  }

  private check(d: Duty, executor = true) {
    this.checkDestination(d.projectId, d.roleId, d);
    if (d.scope.kind === 'ssh') this.sshReader.check(d);
    else this.checkGrafana(d);
    const role = this.store.get<{ projectId: string; revision: number; deletedAt?: string }>(
      'superRoles',
      d.roleId
    );
    if (!role || role.projectId !== d.projectId || role.deletedAt || role.revision !== d.roleRevision)
      throw new HttpError(409, '专员已变化，请重新确认值守职责');
    if (executor && this.executionHash(d.projectId, d.roleId) !== d.executionHash)
      throw new HttpError(409, '专员的执行配置已变更，请重新确认');
  }

  private current(d: Duty) {
    const saved = this.store.require<Duty>(duties, d.id);
    if (!saved.enabled || d.revision !== saved.revision) throw new HttpError(409, '值守已暂停或变更');
    this.check(saved, false);
    return saved;
  }

  authorize(grant: DutyGrant) {
    const d = this.store.require<Duty>(duties, grant.dutyId);
    const item = this.store.require<DutyCase>(cases, grant.caseId);
    if (
      !d.enabled ||
      grant.revision !== d.revision ||
      item.revision !== d.revision ||
      item.dutyId !== d.id ||
      item.takenAt ||
      item.hidden
    )
      throw new HttpError(409, '值守已暂停、变更或被人工接手');
    this.check(d);
    return d;
  }

  // Ordinary Grafana investigations can finish before a reminder is due.
  // Keep those reports quiet until the reviewed destination actually receives the notice.
  reportGroup(grant: DutyGrant) {
    const item = this.store.get<DutyCase>(cases, grant.caseId);
    if (!item?.groupSessionId || !item.notifiedAt) return;
    try {
      const duty = this.authorize(grant);
      if (duty.groupSessionId === item.groupSessionId && duty.groupRevision === item.groupRevision)
        return duty.groupSessionId;
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
    }
  }

  private history(d: Duty, dueOnly = false): DutyCase[] {
    const query =
      "SELECT value FROM records WHERE kind='localDutyCases' AND json_extract(value,'$.dutyId')=? ";
    const live =
      "(json_extract(value,'$.revision')=? AND json_extract(value,'$.resolvedAt') IS NULL AND json_extract(value,'$.takenAt') IS NULL)";
    const pending = this.store.db
      .prepare(
        query +
          'AND ' +
          live +
          (dueOnly ? " AND json_extract(value,'$.dueAt') IS NOT NULL" : '') +
          ' ORDER BY rowid DESC'
      )
      .all(d.id, d.revision);
    // A burst of closed incidents must never hide an older pending decision.
    const history = dueOnly
      ? []
      : this.store.db
          .prepare(
            query +
              'AND NOT ' +
              live +
              " AND json_extract(value,'$.hidden') IS NULL ORDER BY rowid DESC LIMIT 100"
          )
          .all(d.id, d.revision);
    return [...pending, ...history].map((row) => JSON.parse(String(row.value)));
  }

  private view(d: Duty): LocalDuty {
    const { id, revision, enabled, enabledAt, roleId, resourceId, minutes, instruction, scope } = d;
    let blocker: string | undefined;
    if (enabled)
      try {
        this.check(d);
      } catch (error) {
        blocker = issue(error);
      }
    if (enabled && !blocker && this.store.get('localDutyConflicts', id) === revision)
      blocker = '规则归属出现重叠，冲突告警只收件。请核对值守范围';
    const source = scope.kind === 'ssh' ? null : this.source?.(resourceId);
    const snapshot = scope.kind === 'ssh' ? this.store.get<SshState>('sshDutyState', id) : undefined;
    const sshSample = snapshot?.revision === revision ? snapshot.sample : undefined;
    const health = this.health.get(resourceId);
    const items = this.history(d).map(({ dutyId, revision: rev, fingerprint, hidden, ...item }) => {
      if (!enabled || rev !== revision) {
        delete item.dueAt;
        item.inactive = true;
        if (!item.resolvedAt && !item.takenAt) item.note = '历史值守，已停止跟踪';
      }
      return item;
    });
    return {
      id,
      revision,
      enabled,
      enabledAt,
      groupSessionId: d.groupSessionId,
      groupRevision: d.groupRevision,
      roleId,
      resourceId,
      minutes,
      instruction,
      scope,
      blocker,
      cases: items,
      lastReceivedAt: source?.lastReceivedAt,
      receiverReady: source?.localReceiverReady,
      sshSample,
      lastCheckedAt: health?.lastCheckedAt ?? sshSample?.observedAt,
      checkError: health?.checkError,
    };
  }

  list(projectId: string) {
    this.store.project(projectId);
    return this.store
      .list<Duty>(duties)
      .filter(
        (d) =>
          d.projectId === projectId &&
          this.store.get<Resource>('resources', d.resourceId)?.projectId === projectId &&
          !this.store.get('navigationTrash', 'resource:' + d.resourceId)
      )
      .map((d) => this.view(d));
  }

  async rules(
    projectId: string,
    resourceId: string,
    revision: number,
    signal: AbortSignal,
    authorize?: () => void
  ) {
    this.resource(projectId, resourceId);
    const result = await this.services.readGrafana(
      projectId,
      resourceId,
      revision,
      { operation: 'duty-rules' },
      signal,
      authorize
    );
    if (result.operation !== 'duty-rules') throw new HttpError(502, '无法核对告警范围');
    return result.items;
  }

  async update(projectId: string, input: Record<string, unknown>, signal: AbortSignal) {
    this.security.check();
    this.store.project(projectId);
    const { action, expectedRevision } = input;
    if (action !== 'enable') {
      const d = this.store.require<Duty>(duties, text(input.id, 'id', 128));
      if (d.projectId !== projectId) throw new HttpError(404, '找不到值守职责');
      if (d.revision !== expectedRevision || !d.enabled)
        throw new HttpError(409, '值守状态已变化，请刷新后重试');
      if (action === 'pause') {
        this.sshJobs.get(d.id)?.abort();
        return this.view(suspend(this.store, d));
      }
      if (action !== 'observe' && action !== 'takeover') throw new HttpError(400, '无效的值守操作');
      const item = this.store.require<DutyCase>(cases, text(input.caseId, 'caseId', 128));
      if (
        item.dutyId !== d.id ||
        item.revision !== d.revision ||
        item.takenAt ||
        item.resolvedAt ||
        (action === 'observe' && !item.notifiedAt)
      )
        throw new HttpError(409, '本次调查状态已变化');
      if (action === 'takeover') {
        item.takenAt = now();
        delete item.dueAt;
        this.store.delete(queue, item.id);
      } else item.acknowledgedAt = now();
      this.store.put(cases, item.id, item);
      return this.view(d);
    }
    const resourceId = text(input.resourceId, 'resourceId', 128),
      roleId = text(input.roleId, 'roleId', 128);
    const { minutes, resourceRevision, sourceRevision, roleRevision } = input;
    const selected = this.store.require<Resource>('resources', resourceId);
    if (selected.projectId !== projectId) throw new HttpError(404, '请选择当前项目的资源');
    const isSsh = selected.kind === 'ssh';
    if (
      typeof minutes !== 'number' ||
      !Number.isInteger(minutes) ||
      minutes < (isSsh ? 0 : 1) ||
      minutes > 1440
    )
      throw new HttpError(400, isSsh ? '巡检持续时间须为 0 至 1440 分钟' : '复查时间须为 1 至 1440 分钟');
    if (
      typeof resourceRevision !== 'number' ||
      typeof roleRevision !== 'number' ||
      (!isSsh && typeof sourceRevision !== 'number')
    )
      throw new HttpError(409, '请重新核对资源与专员版本');
    const instruction = text(input.instruction, 'instruction', 8000).trim();
    if (
      [...instruction].length > 2000 ||
      instruction !== this.redact(instruction) ||
      /lake_event_[a-f\d]{64}/i.test(instruction)
    )
      throw new HttpError(400, '值守职责最多 2000 字，且不能包含凭据');
    const recipient = destination(input);
    this.checkDestination(projectId, roleId, recipient);
    const id = digest([projectId, resourceId, roleId]);
    const rules = isSsh ? [] : await this.rules(projectId, resourceId, resourceRevision, signal);
    signal.throwIfAborted();
    this.cancel.signal.throwIfAborted();
    const scope = isSsh ? sshScope(input.scope) : confirmedScope(input.scope, rules);
    const target = isSsh
      ? this.sshReader.confirmed(projectId, resourceId, resourceRevision, input.probeId)
      : {
          connectionHash: this.services.grafanaRevision(this.resource(projectId, resourceId)),
          sourceRevision: Number(sourceRevision),
        };
    const previous = this.store.get<Duty>(duties, id);
    if ((previous?.revision ?? 0) !== expectedRevision) throw new HttpError(409, '值守已变化，请刷新后重试');
    const duty: Duty = {
      id,
      projectId,
      resourceId,
      roleId,
      resourceRevision,
      ...target,
      ...recipient,
      roleRevision,
      instruction,
      scope,
      minutes,
      revision: (previous?.revision ?? 0) + 1,
      enabled: true,
      enabledAt: now(),
      executionHash: this.executionHash(projectId, roleId),
      rules: rules.map((r) => ({ ...r, labels: {} })),
    };
    this.check(duty);
    const receiver = isSsh ? null : this.source?.(resourceId);
    if (receiver?.injectionPending)
      throw new HttpError(409, 'Grafana 尚未确认 Webhook 接入，请在值守委托弹窗中点击「重新接入」');
    if (receiver?.localReceiverReady === false)
      throw new HttpError(409, 'Webhook 接收端未就绪，请在值守委托弹窗中点击「重新接入」');
    if (
      this.store
        .list<Duty>(duties)
        .some(
          (d) => d.enabled && d.resourceId === resourceId && d.id !== id && overlaps(scope, d.scope, rules)
        )
    )
      throw new HttpError(
        409,
        isSsh
          ? '这台服务器已由其他专员值守，请先调整原委托。'
          : '与其他专员的值守范围重叠，请先明确主责或缩小范围'
      );
    this.store.put(duties, id, duty);
    if (isSsh) {
      this.sshReader.consume(resourceId);
      this.sshJobs.get(id)?.abort();
    }
    this.health.delete(resourceId);
    this.retryAt.delete(resourceId);
    return this.view(duty);
  }

  // Authenticated receipt and pending work share one commit. No model or I/O
  // runs here. Duplicate sends retain their inbox row but not another task.
  capture(projectId: string, resourceId: string, receipt: Receipt, alerts: unknown[]) {
    const active = this.store
      .list<Duty>(duties)
      .filter(
        (d) => d.projectId === projectId && d.resourceId === resourceId && d.enabled && d.scope.kind !== 'ssh'
      );
    if (!active.length) return false;
    let queued = false;
    for (const data of alerts) {
      const alert = normalizeAlert(data);
      if (alert && this.ingest(active, receipt, alert)) queued = true;
    }
    return queued;
  }

  private ingest(active: Duty[], receipt: Receipt, alert: Alert, snapshot = false) {
    const { fingerprint, startsAt, critical } = alert;
    const first = active[0];
    const id = digest([first.projectId, first.resourceId, fingerprint, startsAt]);
    const prev = this.store.get<DutyCase>(cases, id);
    if (prev?.resolvedAt || prev?.hidden) return false;
    const eligible = active.filter((d) =>
      prev
        ? d.id === prev.dutyId && prev.revision === d.revision
        : startsAt >= d.enabledAt && matches(d.scope, d.rules, alert)
    );
    if (eligible.length !== 1) {
      if (eligible.length > 1)
        for (const duty of eligible) this.store.put('localDutyConflicts', duty.id, duty.revision);
      return false;
    }
    const d = eligible[0];
    const title = d.rules.find((r) => r.uid === alert.uid)?.title || alert.alertname || 'Grafana 告警';
    const safe = (s: string) =>
      this.redact(s)
        .replace(/[\x00-\x1f\x7f]/g, ' ')
        .slice(0, 128);
    const item: DutyCase = prev ?? {
      id,
      dutyId: d.id,
      groupSessionId: d.groupSessionId,
      groupRevision: d.groupRevision,
      revision: d.revision,
      fingerprint,
      startsAt,
      receivedAt: receipt.receivedAt,
      lastSeenAt: receipt.receivedAt,
      deliveryId: receipt.id,
      deliveries: 0,
      critical,
      title: safe(title),
      instance: safe(alert.instance),
      note: snapshot ? '活动告警核对发现' : undefined,
    };
    item.lastSeenAt = receipt.receivedAt;
    if (!snapshot) {
      if (!item.deliveries) item.deliveryId = receipt.id;
      item.deliveries++;
    }
    let pending: Pending | undefined;
    if (alert.resolved) {
      item.resolvedAt = receipt.receivedAt;
      delete item.dueAt;
      if (!prev) item.hidden = true;
      else if (!item.takenAt) {
        const urgent = this.store.get<Pending>(queue, id)?.notice === 'critical';
        pending = {
          work: 'recover',
          notice: urgent ? 'critical-recovered' : item.notifiedAt ? 'recovered' : undefined,
        };
        delete item.note;
      }
    } else if (!prev || (critical && !prev.critical)) {
      item.critical = critical;
      if (critical) {
        delete item.dueAt;
        delete item.acknowledgedAt;
      } else item.dueAt = new Date(Date.parse(startsAt) + d.minutes * minute).toISOString();
      if (!item.takenAt)
        pending = {
          work: item.taskId ? 'escalate' : 'investigate',
          notice: critical ? 'critical' : undefined,
        };
    }
    this.store.put(cases, id, item);
    if (pending) this.store.put(queue, id, pending);
    return !!pending;
  }

  workerFailed(grant: DutyGrant) {
    const item = this.store.get<DutyCase>(cases, grant.caseId);
    if (
      !item ||
      item.dutyId !== grant.dutyId ||
      item.revision !== grant.revision ||
      item.resolvedAt ||
      item.takenAt ||
      item.error
    )
      return;
    item.error = '专员执行中断，请查看任务记录';
    this.store.put(cases, item.id, item);
    if (!item.notifiedAt && !this.store.get(queue, item.id)) {
      this.store.put(queue, item.id, { notice: 'failed' });
      this.wake?.();
    }
  }

  hasPending() {
    return !!this.store.db.prepare('SELECT 1 FROM records WHERE kind=? LIMIT 1').get(queue);
  }

  drain(
    dispatch: (d: Duty, item: DutyCase, kind: Work) => string | undefined,
    committed: (id: string) => void,
    notify: (d: Duty, item: DutyCase, kind: Notice) => void
  ) {
    if (this.security.readOnly()) return false;
    for (const row of this.store.db
      .prepare('SELECT id FROM records WHERE kind=? ORDER BY rowid LIMIT 8')
      .all(queue)) {
      const key = String(row.id);
      const job = this.store.require<Pending>(queue, key);
      const item = this.store.require<DutyCase>(cases, key);
      const d = this.store.require<Duty>(duties, item.dutyId);
      if (!d.enabled || d.revision !== item.revision || item.takenAt) {
        this.store.delete(queue, key);
        continue;
      }
      let taskId: string | undefined;
      try {
        this.store.transaction(() => {
          this.current(d);
          if (job.work && (job.work !== 'recover' || item.taskId)) {
            this.check(d);
            if (Date.parse(item.receivedAt) + 86400000 <= Date.now() && job.work === 'investigate')
              throw new HttpError(409, '待处理告警已超过一天，请手动核对');
            taskId = dispatch(d, item, job.work);
            if (taskId) item.taskId = taskId;
          }
          if (job.notice) {
            notify(d, item, job.notice);
            item.notifiedAt = now();
          }
          this.store.put(cases, key, item);
          this.store.delete(queue, key);
        });
      } catch (error) {
        // A failed dispatch rolls back any partial task. Keep the receipt and
        // deliver an independent failure/critical notice if the grant still exists.
        const failed = this.store.require<DutyCase>(cases, key);
        failed.error = this.redact(issue(error));
        this.store.transaction(() => {
          try {
            this.current(d);
            notify(d, failed, job.notice ?? 'failed');
            failed.notifiedAt = now();
          } catch {
            failed.note = '授权或通知渠道不可用，请核对值守配置';
          }
          this.store.put(cases, key, failed);
          this.store.delete(queue, key);
        });
        continue;
      }
      if (taskId) committed(taskId);
    }
    return this.hasPending();
  }

  // The sampler has its own authorization and never passes data through the
  // Grafana receiver. Pending streaks are reset after a gap, but closing an
  // open investigation always requires a successful below-threshold reading.
  private recordSample(d: Duty, sample: SshDutySample, time: number) {
    if (d.scope.kind !== 'ssh') throw new HttpError(409, '巡检资源已变更');
    const stamp = sample.observedAt;
    const prior = this.store.get<SshState>('sshDutyState', d.id);
    const same = prior?.revision === d.revision ? prior : undefined;
    const elapsed = same ? time - same.tick : Infinity;
    const state: SshState = {
      revision: d.revision,
      sample,
      tick: time,
      since: same && elapsed >= 0 && elapsed < 2 * minute ? same.since : {},
      open: same?.open ?? {},
    };
    for (const metric of metrics) {
      const limit = d.scope.thresholds[metric];
      if (limit === undefined) continue;
      const key = state.open[metric];
      const strict = d.scope.strict?.includes(metric) ?? false;
      const high = strict ? sample[metric] > limit : sample[metric] >= limit;
      if (!high) delete state.since[metric];
      if (key) {
        const item = this.store.require<DutyCase>(cases, key);
        item.sshSample = sample;
        item.lastSeenAt = stamp;
        item.deliveries++;
        if (!high) {
          item.resolvedAt = stamp;
          delete state.open[metric];
          if (!item.takenAt) {
            this.store.put<Pending>(queue, key, {
              work: 'recover',
              notice: item.notifiedAt ? 'recovered' : undefined,
            });
          }
        }
        this.store.put(cases, key, item);
        continue;
      }
      if (!high) continue;
      const since = (state.since[metric] ??= time);
      if (time - since < d.minutes * minute) continue;
      const id = digest(['ssh-duty', d.id, d.revision, metric, since]);
      state.open[metric] = id;
      const title =
        metricNames[metric] +
        '使用率' +
        (d.minutes ? '持续' : '') +
        (strict ? '超过 ' : '达到 ') +
        limit +
        '%';
      this.store.put<DutyCase>(cases, id, {
        id,
        dutyId: d.id,
        groupSessionId: d.groupSessionId,
        groupRevision: d.groupRevision,
        revision: d.revision,
        fingerprint: metric,
        title,
        instance: '',
        startsAt: new Date(since).toISOString(),
        receivedAt: stamp,
        lastSeenAt: stamp,
        deliveryId: 'sample-' + id,
        deliveries: 1,
        critical: false,
        sshMetric: metric,
        sshStrict: strict,
        sshImmediate: d.minutes === 0,
        sshSample: sample,
      });
      this.store.put<Pending>(queue, id, { work: 'investigate', notice: 'due' });
    }
    this.store.put('sshDutyState', d.id, state);
  }

  private async pollSsh(d: Duty, time: number) {
    if (this.sshJobs.has(d.id) || this.cancel.signal.aborted) return;
    const controller = new AbortController();
    this.sshJobs.set(d.id, controller);
    const signal = AbortSignal.any([controller.signal, this.cancel.signal]);
    const verify = () => {
      signal.throwIfAborted();
      this.current(d);
    };
    try {
      const sample = await this.sshReader.sample(d, signal, verify);
      verify();
      this.store.transaction(() => this.recordSample(d, sample, time));
      this.health.set(d.resourceId, { lastCheckedAt: sample.observedAt, nextCheck: time + minute });
      if (this.hasPending()) this.wake?.();
    } catch (error) {
      if (signal.aborted || this.security.readOnly()) return;
      const saved = this.store.get<Duty>(duties, d.id);
      if (!saved?.enabled || saved.revision !== d.revision) return;
      const previous = this.store.get<SshState>('sshDutyState', d.id);
      if (previous?.revision === d.revision && Object.keys(previous.since).length)
        this.store.put('sshDutyState', d.id, { ...previous, since: {} });
      this.health.set(d.resourceId, { nextCheck: time + minute, checkError: this.redact(issue(error)) });
    } finally {
      this.sshJobs.delete(d.id);
    }
  }

  private async pollServers(servers: Duty[], time: number) {
    // Bound concurrency so that a group of unreachable hosts cannot starve Grafana.
    let index = 0;
    const run = async () => {
      while (!this.cancel.signal.aborted && index < servers.length) {
        const duty = servers[index++];
        await this.pollSsh(duty, time);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, servers.length) }, run));
  }

  // A single in-flight snapshot per resource. Waiting does not occupy a
  // worker or model. On restart all persisted deadlines are examined again.
  async reconcile(time = Date.now()) {
    const byResource = new Map<string, Duty[]>();
    const servers: Duty[] = [];
    for (const d of this.store.list<Duty>(duties)) {
      if (!d.enabled) continue;
      try {
        this.check(d, false);
      } catch {
        continue;
      }
      if (d.scope.kind === 'ssh') {
        if ((this.health.get(d.resourceId)?.nextCheck ?? 0) <= time) servers.push(d);
        continue;
      }
      const list = byResource.get(d.resourceId) ?? [];
      list.push(d);
      byResource.set(d.resourceId, list);
    }
    await Promise.all([this.pollServers(servers, time), this.pollGrafana(byResource, time)]);
  }

  private async pollGrafana(byResource: Map<string, Duty[]>, time: number) {
    for (const [resourceId, active] of byResource) {
      if (this.cancel.signal.aborted) return;
      const health = this.health.get(resourceId);
      if ((this.retryAt.get(resourceId) ?? 0) > time) continue;
      const regular = !health || health.nextCheck <= time;
      const due = active.flatMap((d) =>
        this.history(d, true).filter(
          (item) => item.revision === d.revision && item.dueAt && Date.parse(item.dueAt) <= time
        )
      );
      if (!regular && !due.length) continue;
      const first = active[0];
      const verify = () => {
        for (const d of active) this.current(d);
      };
      try {
        const signal = this.cancel.signal;
        const result = await this.services.readGrafana(
          first.projectId,
          resourceId,
          first.resourceRevision,
          { operation: 'alerts' },
          signal,
          verify
        );
        if (result.operation !== 'alerts' || !Array.isArray(result.data))
          throw new HttpError(502, '无法核对活动告警');
        const rows = result.data;
        const groups = regular && active.some((d) => d.scope.kind === 'group');
        const rules = groups
          ? await this.rules(first.projectId, resourceId, first.resourceRevision, signal, verify)
          : undefined;
        signal.throwIfAborted();
        verify();
        const contact = this.source?.(resourceId)?.contactPoint?.name;
        const stamp = now();
        this.store.transaction(() => {
          if (rules)
            for (const d of active) {
              d.rules = rules.map((rule) => ({ ...rule, labels: {} }));
              this.store.put(duties, d.id, d);
            }
          const confirmed = new Set<string>();
          for (const row of rows) {
            const snap = activeSnapshot(row, contact);
            if (!snap) continue;
            const { alert, routed } = snap;
            const id = digest([first.projectId, resourceId, alert.fingerprint, alert.startsAt]);
            if (routed || !contact) confirmed.add(id);
            if (routed && !this.store.get(cases, id))
              this.ingest(active, { id: 'snapshot-' + id, receivedAt: stamp }, alert, true);
          }
          for (const before of due) {
            const item = this.store.require<DutyCase>(cases, before.id);
            if (item.notifiedAt || item.takenAt || item.resolvedAt || item.critical) continue;
            if (!confirmed.has(item.id)) {
              item.note = '未能确认仍在告警，等待恢复通知或下次核对';
              item.dueAt = new Date(time + 5 * minute).toISOString();
            } else {
              const pending = this.store.get<Pending>(queue, item.id);
              this.store.put(queue, item.id, { ...pending, notice: 'due' });
              delete item.dueAt;
              delete item.note;
            }
            this.store.put(cases, item.id, item);
          }
        });
        this.health.set(resourceId, {
          lastCheckedAt: stamp,
          nextCheck: regular ? time + 5 * minute : health.nextCheck,
        });
        this.retryAt.delete(resourceId);
        if (this.hasPending()) this.wake?.();
      } catch (error) {
        if (this.cancel.signal.aborted) return;
        this.health.set(resourceId, {
          ...health,
          nextCheck: time + minute,
          checkError: this.redact(issue(error)),
        });
        this.retryAt.set(resourceId, time + minute);
      }
    }
  }
}
