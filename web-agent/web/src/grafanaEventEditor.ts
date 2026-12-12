import type {GrafanaEventFlow, GrafanaEventRule, LakeEventSource, Resource} from '../../shared/contracts';
import {resourceTypeLabel} from './serviceResourceModel';

export function supportsEventFlows(resource: Resource) {
  return resource.kind === 'grafana';
}

export function projectFlowResources(resources: Resource[], projectId: string) {
  return resources.filter(r => r.projectId === projectId)
    .sort((a, b) => Number(supportsEventFlows(b)) - Number(supportsEventFlows(a)));
}

export function resourceOptions(resources: Resource[], query: string) {
  const words = query.trim().normalize('NFKC').toLowerCase().split(/\s+/);
  return resources.filter(r => {
    const text = [r.name, r.kind, resourceTypeLabel(r)].join(' ').normalize('NFKC').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export function selectedEventSource(resources: Resource[], id: string) {
  return resources.find(r => r.id === id && supportsEventFlows(r));
}

export type GrafanaRuleGroup = {
  resource: Resource;
  rules: GrafanaEventRule[];
  source?: LakeEventSource | null;
  error?: string;
};

export const flowKey = (resourceId: string, ruleUid: string) => JSON.stringify([resourceId, ruleUid]);

export function flowState(flow: GrafanaEventFlow) {
  if (flow.blocker) return '待核对';
  if (flow.enabled) return '已启用';
  return flow.paused ? '已暂停' : '草稿';
}

export function dispatchLabel(run: NonNullable<GrafanaEventFlow['lastRun']>) {
  if (run.error) return run.taskId && run.resolved ? '恢复通知处理失败' : '派单失败';
  if (run.taskId) return '已派单';
  return run.resolved ? '已恢复，未派单' : '等待派单';
}

export type FlowFilter = '全部' | ReturnType<typeof flowState>;

export function filterFlows(flows: GrafanaEventFlow[], status: FlowFilter, query: string,
  resources: Map<string, string>, specialists: Map<string, string>) {
  const words = query.toLowerCase().trim().split(/\s+/);
  return flows.filter(flow => {
    if (!resources.has(flow.resourceId) || (status !== '全部' && status !== flowState(flow))) return false;
    const text = [flow.name, flow.ruleTitle, flow.ruleUid, resources.get(flow.resourceId),
      specialists.get(flow.roleId)].join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export function ruleEntries(groups: GrafanaRuleGroup[], flows: GrafanaEventFlow[]) {
  return groups.flatMap(group => {
    const saved = new Map(flows.filter(f => f.resourceId === group.resource.id).map(f => [f.ruleUid, f]));
    const seen = new Set(group.rules.map(rule => rule.uid));
    // Keep saved bindings accessible for pausing if a rule disappears or Grafana goes offline.
    const missing = [...saved.values()].filter(f => !seen.has(f.ruleUid))
      .map(f => ({uid:f.ruleUid, title:f.ruleTitle, group:'规则不可用'}));
    return [...group.rules, ...missing].map(rule => ({
      key:flowKey(group.resource.id, rule.uid), group, rule,
      available:seen.has(rule.uid), flow:saved.get(rule.uid),
    }));
  });
}

export type RuleEntry = ReturnType<typeof ruleEntries>[number];

export function editorRules(entries: RuleEntry[], resourceId: string, creating: boolean, pending: Set<string>) {
  return entries.filter(e => e.group.resource.id === resourceId && (creating ? !e.flow : e.flow || pending.has(e.key)));
}

export function filterRules(entries: RuleEntry[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  const result = new Map<string, RuleEntry[]>();
  for (const entry of entries) {
    const {title, group, uid} = entry.rule;
    const text = [title, group, uid].join(' ').toLowerCase();
    if (!words.every(word => text.includes(word))) continue;
    const label = group || '未分组';
    if (!result.has(label)) result.set(label, []);
    result.get(label)!.push(entry);
  }
  return [...result.entries()];
}

export type EditorDrafts = Record<string, Record<string, string>>;

export function withDraft(drafts: EditorDrafts, binding: string, roleId: string, value: string, saved = '') {
  const tasks = {...drafts[binding]};
  if (value === saved) delete tasks[roleId];
  else tasks[roleId] = value;
  const next = {...drafts, [binding]:tasks};
  if (!Object.keys(tasks).length) delete next[binding];
  return next;
}

// A task can be written before a specialist is chosen. Only the first binding
// takes that text. Changing specialists later never copies another role's draft.
export function bindDraft(drafts: EditorDrafts, binding: string, roleId: string) {
  const tasks = drafts[binding];
  if (!tasks?.[''] || !roleId || Object.hasOwn(tasks, roleId)) return drafts;
  const {'':text, ...others} = tasks;
  return {...drafts, [binding]:{...others, [roleId]:text}};
}

export const taskTemplates = [
  {label:'排查原因', icon:'search', text:'对比告警前后 15 分钟的指标和日志，定位异常开始的时间和涉及的实例。列出最可能的原因，附上证据和下一步排查建议。'},
  {label:'评估影响', icon:'chart', text:'检查哪些实例和服务受到影响，对比告警前后的请求量、错误率和延迟。说明影响范围、持续时间及当前恢复情况。'},
  {label:'生成简报', icon:'document', text:'整理一份告警简报，包含触发时间、异常指标、影响范围和当前状态。将已确认的事实和仍需核实的推测分开列出。'},
];
