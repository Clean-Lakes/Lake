import type {DutyRule, DutyScope, LocalDuty, LocalDutyCase} from '../../shared/local-duty';
import type {LakeEventSource} from '../../shared/contracts';

export function dutyMatches(rule: DutyRule, scope: DutyScope) {
  switch (scope.kind) {
    case 'all': return true;
    case 'group': return !!scope.group && scope.group === rule.group;
    case 'rules': return scope.uids.includes(rule.uid);
    case 'label': return !!scope.key && !!scope.value && rule.labels[scope.key] === scope.value;
  }
}

export function dutyScopeName(scope: DutyScope) {
  switch (scope.kind) {
    case 'all': return '全部告警';
    case 'group': return scope.group;
    case 'rules': return scope.uids.length + ' 条指定规则';
    case 'label': return scope.key + ' = ' + scope.value;
  }
}

export function dutyStatus(duty: LocalDuty) {
  if (!duty.enabled) return '已暂停';
  if (duty.blocker) return '待核对';
  if (duty.receiverReady === false) return duty.checkError ? '监听中断' : '推送受限';
  if (duty.checkError) return '核对失败';
  const received = !!duty.lastReceivedAt && Date.parse(duty.lastReceivedAt) >= Date.parse(duty.enabledAt);
  if (duty.receiverReady === undefined && !(received && duty.cases.some(item => !item.inactive && item.deliveries > 0))) return '回调待验证';
  if (!received) return '等待首次投递';
  return '值守中';
}

export function receiverWarning(source: LakeEventSource | null) {
  if (!source) return '尚未配置 Webhook';
  if (!source.enabled) return 'Webhook 接收已停用';
  if (source.injectionPending) return 'Webhook 接入尚未确认';
  if (source.localReceiverReady === false) return '本机接收端未就绪';
  return '';
}

// A failed status read (undefined) is different from an unconfigured resource (null).
export function receiverAction(source: LakeEventSource | null | undefined) {
  if (source === undefined) return;
  if (source === null) return {kind:'inject', label:'接入 Webhook', hint:'将在 Grafana 创建 Lake 接入点'} as const;
  if (!source.enabled) return {kind:'enable', id:source.id, revision:source.revision, label:'开启接收', hint:'恢复本机接收，不修改 Grafana'} as const;
  if (source.injectionPending || source.localReceiverReady === false)
    return {kind:'inject', label:'重新接入', hint:'将验证回调并更新 Grafana 接入点'} as const;
}

export function dutyPending(item: LocalDutyCase) {
  return !item.inactive && !!item.notifiedAt && !item.takenAt && !item.acknowledgedAt && !item.resolvedAt;
}

export function dutyCaseStatus(item: LocalDutyCase) {
  if (item.resolvedAt) return '已恢复';
  if (item.takenAt) return '已接手';
  if (item.inactive) return '已停止跟踪';
  if (dutyPending(item)) return '待确认';
  if (item.error) return '需核对';
  return item.acknowledgedAt ? '继续观察' : '跟踪中';
}

// A draft can only suggest a hand-off. A confirmed, versioned request is always required.
export function dutySuggestion(text: string) {
  return /值守|盯住|盯着|持续监控|持续关注|长期关注|自动排查|自动跟踪|以后.{0,25}告警/u.test(text);
}
export function dutyMinutes(text: string) {
  const matches = Array.from(text.matchAll(/(\d+)\s*分钟(?:后)?(?:还没恢复|仍异常|再|就|后|提醒|通知|叫我)/gu));
  const minutes = Number(matches[0]?.[1]);
  return matches.length === 1 && minutes > 0 && minutes <= 1440 ? minutes : 15;
}
