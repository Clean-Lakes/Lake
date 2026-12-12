import assert from 'node:assert/strict';
import test from 'node:test';
import type {GrafanaEventFlow, Resource} from '../../shared/contracts';
import {bindDraft, dispatchLabel, editorRules, filterFlows, filterRules, flowKey, flowState, projectFlowResources,
  resourceOptions, ruleEntries, selectedEventSource, withDraft, type GrafanaRuleGroup} from '../src/grafanaEventEditor';

function group(id: string): GrafanaRuleGroup {
  return {
    resource:{id, projectId:'project', kind:'grafana', name:id, description:'', status:'available'},
    rules:[
      {uid:'r1', title:'Linux 内存使用率超过90%', group:'主机监控'},
      {uid:'r2', title:'CPU 负载过高', group:'主机监控'},
      {uid:'r3', title:'API 5xx', group:''},
    ],
  };
}
const flow: GrafanaEventFlow = {
  resourceId:'a', ruleUid:'r1', ruleTitle:'内存告警', roleId:'ops', revision:1,
  enabled:true, instructions:{ops:'分析内存'},
};

test('创建时不默认选择唯一 Grafana，资源菜单按项目隔离并可搜索名称和类型', () => {
  const grafana = {...group('g').resource, name:'南京监控'};
  const database: Resource = {...grafana, id:'db', name:'订单库 2', kind:'database', settings:{driver:'postgres'}};
  const other = {...grafana, id:'other', projectId:'foreign'};
  const resources = projectFlowResources([database,other,grafana], 'project');
  assert.deepEqual(resources, [grafana,database]);
  assert.deepEqual(resourceOptions(resources, 'PostgreSQL ２'), [database]);
  assert.deepEqual(resourceOptions(resources, '南京 grAfana'), [grafana]);
  assert.deepEqual(resourceOptions(resources, 'missing'), []);
  assert.equal(selectedEventSource(resources,''), undefined);
  assert.equal(selectedEventSource(resources,'other'), undefined);
  assert.equal(selectedEventSource(resources,'db'), undefined);
  assert.equal(selectedEventSource(resources,'g'), grafana);
  assert.equal(selectedEventSource([group('b').resource], 'g'), undefined);
});

test('切换资源后同 UID 的专员草稿互相隔离，未选资源不显示任何规则', () => {
  const a = group('a'), b = group('b');
  const entries = ruleEntries([a,b], []);
  const draft = withDraft({}, entries[0].key, 'ops', '仅查南京');
  assert.deepEqual(editorRules(entries, '', true, new Set()), []);
  assert.equal(draft[entries[3].key], undefined);
  assert.equal(draft[entries[0].key].ops, '仅查南京');
});

test('告警恢复与任务完成相互独立，派单失败和恢复通知失败使用不同提示', () => {
  const start = {receivedAt:'2026-01-01T00:00:00.000Z'};
  assert.equal(dispatchLabel(start), '等待派单');
  assert.equal(dispatchLabel({...start, error:'变更'}), '派单失败');
  assert.equal(dispatchLabel({...start, resolved:true}), '已恢复，未派单');
  assert.equal(dispatchLabel({...start, taskId:'task', resolved:true}), '已派单');
  assert.equal(dispatchLabel({...start, taskId:'task', resolved:true, error:'重新核对'}), '恢复通知处理失败');
});

test('事件流列表按资源、名称、专员及规则组合筛选，同名规则不会串项目或被合并', () => {
  const a = {...flow, name:'告警排查'};
  const b = {...flow, resourceId:'b', enabled:false};
  const filters = new Map([['a','南京 Grafana'],['b','杭州 Grafana']]);
  const people = new Map([['ops','Linux 运维']]);
  assert.deepEqual(filterFlows([a,b], '全部', 'gRaFaNa LINUX 内存', filters, people), [a,b]);
  assert.deepEqual(filterFlows([a,b], '全部', '告警排查 运维', filters, people), [a]);
  assert.deepEqual(filterFlows([a,b], '草稿', '内存', filters, people), [b]);
  assert.deepEqual(filterFlows([a,b], '全部', '', new Map([['a','南京']]), people), [a]);
  assert.notEqual(flowKey(a.resourceId, a.ruleUid),flowKey(b.resourceId, b.ruleUid));
});

test('草稿、启用、暂停和待核对互斥，未配置的规则不进入事件流列表', () => {
  assert.equal(flowState(flow),'已启用');
  assert.equal(flowState({...flow, enabled:false}),'草稿');
  assert.equal(flowState({...flow, enabled:false, paused:true}),'已暂停');
  assert.equal(flowState({...flow, blocker:'连接已改变'}),'待核对');
  assert.deepEqual(filterFlows([], '全部', '', new Map([['a','Grafana']]), new Map()), []);
});

test('规则与已配置筛选限定在选中的 Grafana，即使不同资源的 UID 相同', () => {
  const entries = ruleEntries([group('a'), group('b')], [flow]);
  assert.notEqual(entries[0].key, entries[3].key);
  assert.equal(entries[0].rule.title, 'Linux 内存使用率超过90%');
  assert.equal(entries[0].flow, flow);
  assert.equal(entries[3].flow, undefined);
  assert.deepEqual(editorRules(entries, 'a', false, new Set()), [entries[0]]);
  assert.deepEqual(editorRules(entries, 'b', false, new Set()), []);
  assert.deepEqual(editorRules(entries, 'a', true, new Set()), [entries[1], entries[2]]);
  assert.deepEqual(editorRules(entries, 'b', true, new Set()), entries.slice(3));
  assert.deepEqual(editorRules(entries, 'a', false, new Set([entries[2].key])), [entries[0], entries[2]]);
});

test('可按分组、标题和 UID 组合搜索，未分组规则可见', () => {
  const entries = ruleEntries([group('a')], []);
  assert.deepEqual(filterRules(entries, ' 主机  cpu R2 '), [['主机监控', [entries[1]]]]);
  assert.deepEqual(filterRules(entries, 'api'), [['未分组', [entries[2]]]]);
  assert.deepEqual(filterRules(entries, '内存 r2'), []);
  assert.deepEqual(filterRules(entries, '  ').map(([, rows]) => rows.length), [2, 1]);
});

test('Grafana 离线或规则删除时保留已绑定的规则，仍能找到并暂停派单', () => {
  const offline = {...group('a'), rules:[], error:'离线'};
  const [missing] = ruleEntries([offline], [flow]);
  assert.equal(missing.available, false);
  assert.equal(missing.flow?.enabled, true);
  assert.equal(missing.rule.title, flow.ruleTitle);
  assert.deepEqual(filterRules([missing], ''), [['规则不可用', [missing]]]);
  assert.deepEqual(editorRules([missing], 'a', true, new Set()), []);
});

test('先写的任务只交给首次选择的专员，切换规则和专员不串草稿', () => {
  const start = withDraft({}, 'rule', '', '排查负载');
  const assigned = bindDraft(start, 'rule', 'ops');
  assert.deepEqual(start, {rule:{'':'排查负载'}});
  assert.deepEqual(assigned, {rule:{ops:'排查负载'}});
  assert.equal(bindDraft(assigned, 'rule', 'db'), assigned);
  const both = withDraft(assigned, 'rule', 'db', '检查慢查询');
  const more = withDraft(both, 'other', '', '整理简报');
  assert.deepEqual(withDraft(more, 'rule', 'db', ''), {rule:{ops:'排查负载'}, other:{'':'整理简报'}});
});

test('清空已有内容计为修改，恢复原文才清除未保存标记', () => {
  const cleared = withDraft({}, 'rule', 'ops', '', '分析内存');
  assert.equal(cleared.rule.ops, '');
  assert.deepEqual(withDraft(cleared, 'rule', 'ops', '分析内存', '分析内存'), {});
});
