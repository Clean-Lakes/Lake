import type {DutyDestination, DutyRule, DutyScope, LocalDuty, LocalDutyCase, SshDutyMetric, SshDutySample, SshDutyScope} from '../../shared/local-duty';
import type {ChatGroup, LakeEventSource, Resource} from '../../shared/contracts';

export function canNotifyDutyGroup(group:ChatGroup,roleId:string) {
  return group.members.some(member=>member.roleId===roleId&&!member.unavailable);
}

// Historical cases keep their own destination, even if the current duty has been rebound.
export function boundDutyGroup(groups:ChatGroup[],roleId:string,binding:DutyDestination) {
  return groups.find(group=>group.sessionId===binding.groupSessionId&&(group.revision??1)===binding.groupRevision&&
    canNotifyDutyGroup(group,roleId));
}

export function supportsDuty(resource: Resource) {
  return resource.kind==='grafana'||(resource.kind==='ssh'&&!resource.jumpServer);
}

function dutyResourceHost(resource:Resource) {
  if (resource.kind==='ssh') return resource.ssh?.host??'';
  const endpoint=resource.settings?.endpoint;
  if (resource.kind==='grafana'&&typeof endpoint==='string') {
    // Only the host and port belong in the picker, never credentials, paths or query strings.
    try { return new URL(endpoint).host; } catch { return ''; }
  }
  return '';
}

export function dutyResourceOptions(resources:Resource[],query:string) {
  const normalize=(text:string)=>text.normalize('NFKC').toLowerCase();
  const words=normalize(query).split(/\s+/).filter(Boolean);
  return resources.flatMap(resource=>{
    const host=dutyResourceHost(resource);
    const text=normalize([resource.name,host,resource.kind].join(' '));
    if (!words.every(word=>text.includes(word))) return [];
    const disabled=!supportsDuty(resource);
    const address=host&&!resource.name.includes(host)?' · '+host:'';
    const suffix=disabled?'（暂不支持值守）':resource.kind==='ssh'?' · SSH':'';
    return [{value:resource.id,label:resource.name+address+suffix,disabled}];
  });
}

export const sshMetrics: readonly SshDutyMetric[] = ['cpu','memory','disk'];
export const sshMetricName: Record<SshDutyMetric,string> = {cpu:'CPU',memory:'内存',disk:'根分区'};
export const defaultSshScope: SshDutyScope = {kind:'ssh',thresholds:{cpu:90,memory:90,disk:90}};

export function sshThresholdError(scope:SshDutyScope) {
  const values=Object.values(scope.thresholds);
  if(!values.length)return '请至少选择一项指标。';
  if(values.some(v=>!Number.isInteger(v)||v<1||v>100))return '阈值须为 1 到 100 之间的整数。';
  if(scope.strict?.some(k=>scope.thresholds[k]===100))return '使用率不能超过 100%，请改为达到或调低阈值。';
  return '';
}

export function sshSampleText(sample:SshDutySample) {
  return sshMetrics.map(metric=>sshMetricName[metric]+' '+sample[metric]+'%').join(' · ');
}

export function dutyMatches(rule: DutyRule, scope: DutyScope) {
  switch (scope.kind) {
    case 'ssh': return false;
    case 'all': return true;
    case 'group': return !!scope.group && scope.group === rule.group;
    case 'rules': return scope.uids.includes(rule.uid);
    case 'label': return !!scope.key && !!scope.value && rule.labels[scope.key] === scope.value;
  }
}

export function dutyScopeName(scope: DutyScope) {
  switch (scope.kind) {
    case 'ssh': return sshMetrics.filter(metric=>scope.thresholds[metric]!==undefined)
      .map(metric=>sshMetricName[metric]+(scope.strict?.includes(metric)?' > ':' ≥ ')+scope.thresholds[metric]+'%').join(' 或 ');
    case 'all': return '全部告警';
    case 'group': return scope.group;
    case 'rules': return scope.uids.length + ' 条指定规则';
    case 'label': return scope.key + ' = ' + scope.value;
  }
}

export function dutyStatus(duty: LocalDuty) {
  if (!duty.enabled) return '已暂停';
  if (duty.blocker) return '待核对';
  if (duty.scope.kind==='ssh') {
    if (duty.checkError) return '巡检中断 · 状态未知';
    return duty.sshSample ? '巡检中' : '等待首次巡检';
  }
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
  return /(?:CPU|内存|磁盘|根分区|处理器).{0,50}(?:(?:超过|大于|达到|高于|[>≥]).{0,25}|[%％].{0,15})(?:提醒|通知|叫我|告诉我|报警|排查|告警)/iu.test(text) ||
    /值守|盯住|盯着|持续监控|持续关注|定时巡检|持续巡检|自动巡检|长期关注|自动排查|自动跟踪|以后.{0,25}告警/u.test(text);
}
export function dutyMinutes(text: string, fallback=15) {
  const matches = Array.from(text.matchAll(/(\d+)\s*分钟(?:后)?(?:还没恢复|仍异常|再|就|后|提醒|通知|叫我)/gu));
  const minutes = Number(matches[0]?.[1]);
  return matches.length === 1 && minutes > 0 && minutes <= 1440 ? minutes : fallback;
}
