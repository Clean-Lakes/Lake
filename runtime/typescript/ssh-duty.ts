import type { Resource } from '../../web-agent/shared/contracts';
import type { SshDutyMetric, SshDutySample, SshDutyScope } from '../../web-agent/shared/local-duty';
import type { LakeSSH } from './ssh';
import type { LakeSecurity } from './security';
import { HttpError, id, LakeStore } from './store';
import { text } from './tasks';

export const metricNames = { cpu: 'CPU', memory: '内存', disk: '根分区' } as const;
export const metrics = Object.keys(metricNames) as SshDutyMetric[];

export function sshScope(input: unknown): SshDutyScope {
  const value = input as Partial<SshDutyScope> | null;
  const thresholds = value?.thresholds;
  if (
    value?.kind !== 'ssh' ||
    !thresholds ||
    typeof thresholds !== 'object' ||
    Array.isArray(thresholds) ||
    Object.keys(value).some((k) => k !== 'kind' && k !== 'thresholds' && k !== 'strict') ||
    !Object.keys(thresholds).length ||
    Object.entries(thresholds).some(
      ([k, n]) => !Object.hasOwn(metricNames, k) || !Number.isInteger(n) || n < 1 || n > 100
    )
  )
    throw new HttpError(400, '请选择 CPU、内存或根分区，阈值为 1 至 100 的整数');
  const strict = value.strict;
  if (
    strict !== undefined &&
    (!Array.isArray(strict) ||
      strict.length > metrics.length ||
      new Set(strict).size !== strict.length ||
      strict.some((k) => !metrics.includes(k) || !Object.hasOwn(thresholds, k) || thresholds[k] === 100))
  )
    throw new HttpError(400, '请核对巡检比较条件，使用率不能超过 100%');
  return { kind: 'ssh', thresholds, ...(strict?.length ? { strict } : {}) };
}

type Target = {
  projectId: string;
  resourceId: string;
  resourceRevision: number;
  connectionHash: string;
  sshPeer?: string;
};
type Probe = Target & { sshPeer: string; probeId: string; expiresAt: number };

// A trial is scoped to the current runtime, host and credential revision. The UI
// receives an opaque reference, never a peer identity or a reusable credential.
export class SshDutyReader {
  private readonly probes = new Map<string, Probe>();
  private readonly busy = new Set<string>();

  constructor(
    private readonly store: LakeStore,
    private readonly security: LakeSecurity,
    private readonly ssh: LakeSSH | undefined,
    private readonly authorize: (projectId: string) => string
  ) {}

  private access(projectId: string, resourceId: string, revision: number) {
    const r = this.store.require<Resource>('resources', resourceId);
    if (
      r.projectId !== projectId ||
      r.kind !== 'ssh' ||
      this.store.get('navigationTrash', 'resource:' + r.id)
    )
      throw new HttpError(404, '请选择当前项目的 SSH 服务器');
    if (!this.ssh || r.jumpServer) throw new HttpError(409, '巡检仅支持直接连接的 Linux SSH 服务器');
    if ((this.store.get<number>('resourceRevisions', r.id) ?? 1) !== revision)
      throw new HttpError(409, 'SSH 资源已变化，请重新测试巡检');
    const session = this.authorize(projectId);
    if (this.security.host(projectId, resourceId) !== 'allow')
      throw new HttpError(403, '此服务器需要人工批准主机检查，无法自动巡检');
    return { r, session, ssh: this.ssh };
  }

  check(target: Target) {
    const { projectId, resourceId, resourceRevision, connectionHash, sshPeer } = target;
    const { r, ssh } = this.access(projectId, resourceId, resourceRevision);
    if (!sshPeer) throw new HttpError(409, '请重新测试巡检并确认服务器');
    ssh.revalidate(r, connectionHash, sshPeer);
  }

  async test(projectId: string, input: Record<string, unknown>, signal: AbortSignal) {
    const resourceId = text(input.resourceId, 'resourceId', 128);
    if (
      typeof input.revision !== 'number' ||
      Object.keys(input).some((k) => k !== 'resourceId' && k !== 'revision')
    )
      throw new HttpError(400, '请重新选择服务器');
    const resourceRevision = input.revision;
    const { ssh, r } = this.access(projectId, resourceId, resourceRevision);
    const target = { projectId, resourceId, resourceRevision, connectionHash: ssh.revision(r) };
    this.probes.delete(resourceId);
    const { peer, cpu, memory, disk, observedAt } = await this.read(target, signal);
    const probe = { ...target, sshPeer: peer, probeId: id(), expiresAt: Date.now() + 10 * 60_000 };
    this.check(probe);
    for (const [key, value] of this.probes) if (value.expiresAt <= Date.now()) this.probes.delete(key);
    this.probes.set(resourceId, probe);
    return { sample: { cpu, memory, disk, observedAt }, probeId: probe.probeId };
  }

  confirmed(projectId: string, resourceId: string, revision: number, probeId: unknown) {
    const p = this.probes.get(resourceId);
    if (
      !p ||
      p.probeId !== probeId ||
      p.projectId !== projectId ||
      p.resourceRevision !== revision ||
      p.expiresAt <= Date.now()
    )
      throw new HttpError(409, '请先在当前服务器上重新测试巡检');
    this.check(p);
    return { connectionHash: p.connectionHash, sshPeer: p.sshPeer };
  }

  consume(resourceId: string) {
    this.probes.delete(resourceId);
  }

  async sample(target: Target, signal: AbortSignal, verify: () => void): Promise<SshDutySample> {
    if (!target.sshPeer) throw new HttpError(409, '巡检缺少已确认的服务器身份');
    const { cpu, memory, disk, observedAt } = await this.read(target, signal, verify);
    return { cpu, memory, disk, observedAt };
  }

  private async read(target: Target, signal: AbortSignal, verify?: () => void) {
    const { projectId, resourceId, resourceRevision, connectionHash, sshPeer } = target;
    const { r, ssh, session } = this.access(projectId, resourceId, resourceRevision);
    if (this.busy.has(resourceId)) throw new HttpError(409, '服务器正在巡检，请稍后再试');
    const guard = () => {
      signal.throwIfAborted();
      verify?.();
      const current = this.access(projectId, resourceId, resourceRevision);
      if (current.session !== session) throw new HttpError(409, '巡检会话已变化');
      ssh.revalidate(current.r, connectionHash, sshPeer);
    };
    guard();
    this.busy.add(resourceId);
    try {
      const result = await ssh.sampleDuty(session, r, signal, guard, sshPeer);
      guard();
      return result;
    } finally {
      this.busy.delete(resourceId);
    }
  }
}
