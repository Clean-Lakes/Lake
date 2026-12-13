export type SshDutyMetric = 'cpu' | 'memory' | 'disk';
export type SshDutySample = Record<SshDutyMetric, number> & { observedAt: string };
export type SshDutyScope = {
  kind: 'ssh';
  thresholds: Partial<Record<SshDutyMetric, number>>;
  /** “超过” excludes equality. Existing and “达到” thresholds are inclusive. */
  strict?: SshDutyMetric[];
};

/** Confirmed by a human in a project. Never supplied by an alert. */
export type DutyScope =
  | SshDutyScope
  | { kind: 'all' }
  | { kind: 'group'; group: string }
  | { kind: 'rules'; uids: string[] }
  | { kind: 'label'; key: string; value: string };
export type DutyRule = { uid: string; group: string; title: string; labels: Record<string, string> };
/** Human-selected delivery destination, pinned to the reviewed group membership. */
export type DutyDestination = { groupSessionId?: string; groupRevision?: number };
export type LocalDutyCase = DutyDestination & {
  id: string;
  title: string;
  instance: string;
  startsAt: string;
  receivedAt: string;
  lastSeenAt: string;
  inactive?: boolean;
  deliveries: number;
  critical: boolean;
  taskId?: string;
  resolvedAt?: string;
  notifiedAt?: string;
  dueAt?: string;
  takenAt?: string;
  acknowledgedAt?: string;
  error?: string;
  note?: string;
  deliveryId: string;
  sshMetric?: SshDutyMetric;
  sshStrict?: boolean;
  sshImmediate?: boolean;
  sshSample?: SshDutySample;
};
export type LocalDuty = DutyDestination & {
  id: string;
  resourceId: string;
  roleId: string;
  instruction: string;
  scope: DutyScope;
  minutes: number;
  revision: number;
  enabled: boolean;
  enabledAt: string;
  blocker?: string;
  lastCheckedAt?: string;
  checkError?: string;
  lastReceivedAt?: string;
  receiverReady?: boolean;
  sshSample?: SshDutySample;
  cases: LocalDutyCase[];
};
export type DutyChange =
  | (DutyDestination & {
      action: 'enable';
      roleId: string;
      resourceId: string;
      expectedRevision: number;
      resourceRevision: number;
      sourceRevision?: number;
      probeId?: string;
      roleRevision: number;
      scope: DutyScope;
      instruction: string;
      minutes: number;
    })
  | { action: 'pause'; id: string; expectedRevision: number }
  | { action: 'observe' | 'takeover'; id: string; expectedRevision: number; caseId: string };
