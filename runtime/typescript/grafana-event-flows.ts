import type {GrafanaEventFlow, GrafanaFlowRunPage, LakeEventSource, Resource} from '../../web-agent/shared/contracts';
import type {LakeSecurity} from './security';
import type {LakeServiceResources} from './service-resources';
import {HttpError, LakeStore} from './store';
import {digest, text} from './tasks';

const flows = 'grafanaEventFlows';
const incidents = 'grafanaFlowIncidents';
const pending = 'grafanaFlowPending';
export type Flow = Omit<GrafanaEventFlow, 'blocker' | 'lastRun'> & {
  id: string; projectId: string; roleRevision: number; resourceRevision: number;
  connectionHash: string; sourceRevision?: number; executionHash?: string;
};
export type FlowGrant = {flowId: string; revision: number};
export type GrafanaIncident = FlowGrant & {
  id: string; deliveryId: string; receivedAt: string; startsAt: string; fingerprint: string;
  resolvedBy?: string; taskId?: string; error?: string;
};

function ruleId(alert: Record<string, unknown>) {
  // Grafana's notification URL identifies the rule even when two folders use the
  // same alertname. Parse the path locally; never follow a webhook-supplied URL.
  if (typeof alert.generatorURL !== 'string') return;
  try {
    const url = new URL(alert.generatorURL);
    if (!['https:', 'http:'].includes(url.protocol)) return;
    return /\/alerting\/(?:grafana\/)?([a-zA-Z0-9_-]{1,128})\/(?:view|edit)\/?$/.exec(url.pathname)?.[1];
  } catch { return; }
}

function failure(error: unknown) {
  return error instanceof HttpError ? error.message : '事件流派单失败，请检查专员和资源配置';
}

/** Restoring an archived resource or project must never restore unattended execution. */
export function pauseGrafanaFlows(store: LakeStore, projectId: string, resourceId?: string) {
  for (const flow of store.list<Flow>(flows)) {
    if (flow.enabled && flow.projectId === projectId && (!resourceId || flow.resourceId === resourceId))
      store.put(flows, flow.id, {...flow, enabled:false, paused:true, revision:flow.revision + 1});
  }
}

export class GrafanaEventFlows {
  constructor(
    private readonly store: LakeStore,
    private readonly services: LakeServiceResources,
    private readonly security: LakeSecurity,
    private readonly redact: (value: string) => string,
    private readonly executionHash: (projectId: string, roleId: string) => string,
  ) {}

  private resource(projectId: string, resourceId: string) {
    this.store.project(projectId);
    const resource = this.store.require<Resource>('resources', resourceId);
    if (resource.kind !== 'grafana' || resource.projectId !== projectId)
      throw new HttpError(404, '当前项目中没有此 Grafana 资源');
    return resource;
  }

  private checkRole(projectId: string, roleId: string, revision: unknown) {
    const role = this.store.get<{projectId: string; revision: number; deletedAt?: string}>('superRoles', roleId);
    if (!role || role.projectId !== projectId || role.deletedAt || role.revision !== revision)
      throw new HttpError(409, '专员已变更或删除，请重新选择专员');
    return role.revision;
  }

  private check(flow: Flow) {
    const resource = this.resource(flow.projectId, flow.resourceId);
    if ((this.store.get<number>('resourceRevisions', resource.id) ?? 1) !== flow.resourceRevision ||
        this.services.grafanaRevision(resource) !== flow.connectionHash)
      throw new HttpError(409, 'Grafana 连接已变更，请重新核对告警规则');
    const source = this.store.get<LakeEventSource & {resourceId?: string}>('eventSources', resource.id);
    if (!source?.enabled || source.resourceId !== resource.id || source.projectId !== flow.projectId ||
        source.revision !== flow.sourceRevision)
      throw new HttpError(409, 'Webhook 已变更或停用，请核对接入配置后重新启用');
    this.checkRole(flow.projectId, flow.roleId, flow.roleRevision);
    if (this.executionHash(flow.projectId, flow.roleId) !== flow.executionHash)
      throw new HttpError(409, '专员的执行配置已变更，请重新核对后启用');
    if (this.security.network(flow.projectId, String(resource.settings?.endpoint), resource.id) !== 'allow')
      throw new HttpError(403, '当前项目需要人工确认 Grafana 读取，无法自动派单');
    return flow;
  }

  authorize(grant: FlowGrant) {
    const flow = this.store.require<Flow>(flows, grant.flowId);
    if (!flow.enabled || flow.revision !== grant.revision)
      throw new HttpError(409, '事件流已暂停或修改，原派单已失效');
    return this.check(flow);
  }

  private view(flow: Flow): GrafanaEventFlow {
    const {resourceId, ruleUid, ruleTitle, roleId, revision, instructions, enabled} = flow;
    const result: GrafanaEventFlow = {resourceId, ruleUid, ruleTitle, roleId, revision, instructions, enabled};
    if (flow.name) result.name = flow.name;
    // Older paused records kept their webhook revision but had no explicit state.
    if (!enabled && (flow.paused || flow.sourceRevision !== undefined)) result.paused = true;
    if (enabled) {
      try { this.check(flow); } catch (error) { result.blocker = failure(error); }
    }
    const latest = this.store.get<string>('grafanaFlowLatest', flow.id);
    const run = latest && this.store.get<GrafanaIncident>(incidents, latest);
    if (run) result.lastRun = {receivedAt:run.receivedAt, taskId:run.taskId, resolved:!!run.resolvedBy, error:run.error};
    return result;
  }

  list(projectId: string) {
    this.store.project(projectId);
    const resources = new Set(this.store.catalog().resources
      .filter(item => item.projectId === projectId && item.kind === 'grafana').map(item => item.id));
    return this.store.list<Flow>(flows).filter(flow => flow.projectId === projectId && resources.has(flow.resourceId))
      .map(flow => this.view(flow));
  }

  runs(projectId: string, query: URLSearchParams): GrafanaFlowRunPage {
    const resourceId = text(query.get('resourceId'), 'resourceId', 128);
    const ruleUid = text(query.get('ruleUid'), 'ruleUid', 128);
    this.resource(projectId, resourceId);
    const flowId = digest([projectId, resourceId, ruleUid]);
    this.store.require<Flow>(flows, flowId);
    const limit = Number(query.get('limit') ?? 20);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50)
      throw new HttpError(400, '每页须为 1 至 50 条触发记录');

    // The first delivery owns the row. A resolution received first is only a
    // deduplication marker, and later updates must not reorder previous runs.
    const scope = `kind='grafanaFlowIncidents' AND json_extract(value,'$.flowId')=?
      AND json_extract(value,'$.resolvedBy') IS NOT json_extract(value,'$.deliveryId')`;
    const cursor = query.get('cursor');
    let before = Number.MAX_SAFE_INTEGER;
    if (cursor !== null) {
      const point = this.store.db.prepare(`SELECT rowid FROM records WHERE ${scope} AND id=?`).get(flowId, cursor);
      if (typeof point?.rowid !== 'number') throw new HttpError(400, '无效的触发记录分页位置');
      before = point.rowid;
    }
    const rows = this.store.db.prepare(`
      SELECT value, (SELECT received_at FROM event_deliveries
        WHERE source_id=? AND id=json_extract(records.value,'$.resolvedBy')) AS recovered
      FROM records WHERE ${scope} AND rowid<? ORDER BY rowid DESC LIMIT ?
    `).all(resourceId, flowId, before, limit + 1);
    const runs = rows.slice(0, limit).map(row => {
      const run = JSON.parse(String(row.value)) as GrafanaIncident;
      return {
        id:run.id, receivedAt:run.receivedAt, startsAt:run.startsAt, fingerprint:this.redact(run.fingerprint),
        taskId:run.taskId, resolved:!!run.resolvedBy, error:run.error && this.redact(run.error),
        resolvedAt:typeof row.recovered === 'string' ? row.recovered : undefined,
      };
    });
    return {runs, nextCursor:rows.length > limit ? runs.at(-1)!.id : undefined};
  }

  async update(projectId: string, input: Record<string, unknown>, signal: AbortSignal) {
    this.security.check();
    const resourceId = text(input.resourceId, 'resourceId', 128);
    const ruleUid = text(input.ruleUid, 'ruleUid', 128);
    const id = digest([projectId, resourceId, ruleUid]);
    const {action, expectedRevision, resourceRevision} = input;
    const current = () => {
      this.security.check();
      this.resource(projectId, resourceId);
      const previous = this.store.get<Flow>(flows, id);
      if ((previous?.revision ?? 0) !== expectedRevision)
        throw new HttpError(409, '事件流已被修改，请刷新后重试');
      return previous;
    };
    const prior = current();
    // Revocation must work when the Grafana server or the specialist is offline.
    if (action === 'pause' && prior) {
      return this.view(this.store.put<Flow>(flows, id, {...prior, enabled:false, paused:true, revision:prior.revision + 1}));
    }
    if (action !== 'save' && action !== 'enable' || typeof resourceRevision !== 'number' ||
        !Number.isSafeInteger(resourceRevision) || !/^[a-zA-Z0-9_-]{1,128}$/.test(ruleUid))
      throw new HttpError(400, '事件流配置无效');
    const roleId = text(input.roleId, 'roleId', 128);
    const roleRevision = this.checkRole(projectId, roleId, input.roleRevision);
    const name = input.name === undefined ? prior?.name : input.name === '' ? undefined : text(input.name, '事件流名称', 320).trim();
    if (name && (name.length > 80 || /[\r\n]|lake_event_[0-9a-f]{64}/i.test(name) || this.redact(name) !== name))
      throw new HttpError(400, '事件流名称限 80 字，请使用单行文字并移除凭据');
    const instruction = text(input.instruction, '要做的事', 8192).trim();
    if (instruction.length > 2000 || this.redact(instruction) !== instruction || /lake_event_[0-9a-f]{64}/i.test(instruction))
      throw new HttpError(400, '任务内容限 2000 字，请移除凭据');
    const rules = await this.services.readGrafana(projectId, resourceId, resourceRevision, {operation:'event-rules'}, signal);
    signal.throwIfAborted();
    const rule = rules.operation === 'event-rules' && rules.items.find(item => item.uid === ruleUid);
    if (!rule) throw new HttpError(409, 'Grafana 中找不到该告警规则，请刷新后重试');
    const previous = current();
    this.checkRole(projectId, roleId, roleRevision);
    const enabled = action === 'enable';
    if (previous?.enabled && !enabled) throw new HttpError(409, '请先暂停已启用的事件流，再保存草稿');
    const next: Flow = {
      id, projectId, resourceId, ruleUid, ruleTitle:rule.title, roleId, roleRevision, name,
      instructions:{...previous?.instructions, [roleId]:instruction},
      revision:(previous?.revision ?? 0) + 1, enabled, resourceRevision,
      connectionHash:this.services.grafanaRevision(this.resource(projectId, resourceId)),
      sourceRevision:enabled && typeof input.sourceRevision === 'number' ? input.sourceRevision : undefined,
    };
    if (enabled) {
      next.executionHash = this.executionHash(projectId, roleId);
      this.check(next);
    }
    return this.view(this.store.put(flows, id, next));
  }

  /** Called inside the authenticated receiver transaction. Only an enabled
   * binding at receipt time may create work, never an old inbox replay. */
  capture(projectId: string, resourceId: string, receipt: {id: string; receivedAt: string}, alerts: unknown[]) {
    const active = new Map(this.store.list<Flow>(flows).filter(flow => flow.projectId === projectId && flow.resourceId === resourceId && flow.enabled)
      .map(flow => [flow.ruleUid, flow]));
    if (!active.size) return false;
    let queued = false;
    for (const item of alerts) {
      const alert = item as Record<string, unknown>;
      const flow = active.get(ruleId(alert) ?? '');
      if (!flow || (alert.status !== 'firing' && alert.status !== 'resolved') ||
          typeof alert.fingerprint !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(alert.fingerprint) ||
          typeof alert.startsAt !== 'string' || !Number.isFinite(Date.parse(alert.startsAt))) continue;
      const startsAt = new Date(alert.startsAt).toISOString();
      const key = digest([flow.id, alert.fingerprint, startsAt]);
      const previous = this.store.get<GrafanaIncident>(incidents, key);
      const resolved = alert.status === 'resolved';
      if (previous && (!resolved || previous.resolvedBy)) continue;
      const incident: GrafanaIncident = previous ?? {
        id:key, flowId:flow.id, revision:flow.revision, deliveryId:receipt.id,
        receivedAt:receipt.receivedAt, fingerprint:alert.fingerprint, startsAt,
      };
      if (resolved) incident.resolvedBy = receipt.id;
      this.store.put(incidents, key, incident);
      // A resolution received first closes the occurrence without starting work.
      if (resolved && !previous) continue;
      if (!resolved) this.store.put('grafanaFlowLatest', flow.id, key);
      this.store.put(pending, key, key);
      queued = true;
    }
    return queued;
  }

  hasPending() {
    return !!this.store.db.prepare("SELECT 1 FROM records WHERE kind=? LIMIT 1").get(pending);
  }

  /** Consume a small batch per scheduler tick. The Task, Worker, occurrence
   * receipt and removal from the queue share one SQLite commit. */
  drain(dispatch: (flow: Flow, incident: GrafanaIncident) => string | undefined, committed: (taskId: string) => void) {
    const rows = this.store.db.prepare("SELECT id FROM records WHERE kind=? ORDER BY rowid LIMIT 8").all(pending);
    if (!rows.length || this.security.readOnly()) return false;
    for (const row of rows) {
      const key = String(row.id);
      const incident = this.store.require<GrafanaIncident>(incidents, key);
      try {
        this.store.transaction(() => {
          const flow = this.authorize(incident);
          if (Date.parse(incident.receivedAt) + 86400000 <= Date.now()) throw new HttpError(409, '告警任务已过期');
          if (incident.taskId || !incident.resolvedBy) incident.taskId = dispatch(flow, incident);
          this.store.put(incidents, key, incident);
          this.store.delete(pending, key);
        });
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        this.store.transaction(() => {
          this.store.put(incidents, key, {...this.store.require<GrafanaIncident>(incidents, key), error:failure(error)});
          this.store.delete(pending, key);
        });
        continue;
      }
      if (incident.taskId) committed(incident.taskId);
    }
    return rows.length === 8;
  }
}
