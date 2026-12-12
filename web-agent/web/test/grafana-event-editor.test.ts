import assert from 'node:assert/strict';
import test from 'node:test';
import type {GrafanaEventFlow} from '../../shared/contracts';
import {bindDraft, filterRules, ruleEntries, withDraft, type GrafanaRuleGroup} from '../src/grafanaEventEditor';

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

test('规则与已配置筛选限定在选中的 Grafana，即使不同资源的 UID 相同', () => {
  const entries = ruleEntries([group('a'), group('b')], [flow]);
  assert.notEqual(entries[0].key, entries[3].key);
  assert.equal(entries[0].rule.title, 'Linux 内存使用率超过90%');
  assert.equal(entries[0].flow, flow);
  assert.equal(entries[3].flow, undefined);
  assert.deepEqual(filterRules(entries, 'a', '', true), [['主机监控', [entries[0]]]]);
  assert.deepEqual(filterRules(entries, 'b', '', true), []);
});

test('可按分组、标题和 UID 组合搜索，未分组规则可见', () => {
  const entries = ruleEntries([group('a')], []);
  assert.deepEqual(filterRules(entries, 'a', ' 主机  cpu R2 ', false), [['主机监控', [entries[1]]]]);
  assert.deepEqual(filterRules(entries, 'a', 'api', false), [['未分组', [entries[2]]]]);
  assert.deepEqual(filterRules(entries, 'a', '内存 r2', false), []);
  assert.deepEqual(filterRules(entries, 'a', '  ', false).map(([, rows]) => rows.length), [2, 1]);
});

test('Grafana 离线或规则删除时保留已绑定的规则，仍能找到并暂停派单', () => {
  const offline = {...group('a'), rules:[], error:'离线'};
  const [missing] = ruleEntries([offline], [flow]);
  assert.equal(missing.available, false);
  assert.equal(missing.flow?.enabled, true);
  assert.equal(missing.rule.title, flow.ruleTitle);
  assert.deepEqual(filterRules([missing], 'a', '', true), [['规则不可用', [missing]]]);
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
