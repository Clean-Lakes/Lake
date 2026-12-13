/** Confirmed by a human in a project. Never supplied by an alert. */
export type DutyScope =
  | { kind: 'all' }
  | { kind: 'group'; group: string }
  | { kind: 'rules'; uids: string[] }
  | { kind: 'label'; key: string; value: string };
export type DutyRule = { uid: string; group: string; title: string; labels: Record<string, string> };
export type LocalDutyCase = {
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
};
export type LocalDuty = {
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
  cases: LocalDutyCase[];
};
export type DutyChange =
  | {
      action: 'enable';
      roleId: string;
      resourceId: string;
      expectedRevision: number;
      resourceRevision: number;
      sourceRevision: number;
      roleRevision: number;
      scope: DutyScope;
      instruction: string;
      minutes: number;
    }
  | { action: 'pause'; id: string; expectedRevision: number }
  | { action: 'observe' | 'takeover'; id: string; expectedRevision: number; caseId: string };
