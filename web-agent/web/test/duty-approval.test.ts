import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {ChatGroup} from '../../shared/contracts';
import {DutyApproval} from '../src/DutyEditor';

function approval(error='',group?:ChatGroup) {
  return renderToStaticMarkup(createElement(DutyApproval,{
    group,
    grant:{action:'enable',...(group&&{groupSessionId:group.sessionId,groupRevision:group.revision}),roleId:'ops',roleRevision:2,resourceId:'g1',resourceRevision:1,sourceRevision:3,expectedRevision:0,
      scope:{kind:'group',group:'数据库'},instruction:'查询近 10 分钟指标，列出异常实例。',minutes:25},
    roleName:'告警专员',resourceName:'南京 Grafana',error,
    rules:[{uid:'a',title:'连接池告警',group:'数据库',labels:{}},{uid:'b',title:'磁盘告警',group:'主机',labels:{}}],
    async onApprove(){assert.fail('rendering a review must not enable a duty');},
    onCancel(){},onEdit(){},
  }));
}

test('review names the exact grant and offers only one explicit approval',()=>{
  const html=approval();
  for(const label of ['确认值守职责','告警专员','南京 Grafana','查询近 10 分钟指标','数据库',
    '覆盖规则 · 1 / 2','连接池告警','未命中示例','磁盘告警','25 分钟','禁止修改','返回调整','取消']){
    assert.ok(html.includes(label),label);
  }
  assert.equal(html.split('确认并开始值守').length,2);
  assert.match(html,/aria-keyshortcuts="Meta\+Enter Control\+Enter"/);
  assert.match(html,/aria-keyshortcuts="Escape"/);
  assert.doesNotMatch(html,/<input[^>]*type="checkbox"|Expires in|role="alert"/);
});

test('approval names the notification destination and who will receive the investigation',()=>{
  assert.match(approval(),/主对话与专员频道/);
  const group={sessionId:'opaque-session-id',title:'日常值班群',revision:5,projectId:'p',updatedAt:'',
    members:[{roleId:'ops',roleName:'告警专员'},{roleId:'review',roleName:'复查专员'}]};
  const html=approval('',group);
  assert.match(html,/通知与后续沟通/);
  assert.match(html,/日常值班群/);
  assert.match(html,/告警专员、复查专员/);
  assert.match(html,/提醒和排查报告发到此群/);
  assert.match(html,/继续讨论原任务/);
  assert.doesNotMatch(html,/主对话与专员频道|opaque-session-id/);
});

test('a failed save remains pending and exposes its reason for retry',()=>{
  const html=approval('当前范围与已有值守重叠');
  assert.match(html,/role="alert"[^>]*>当前范围与已有值守重叠/);
  assert.match(html,/data-status="pending"/);
  assert.match(html,/确认并开始值守/);
});

test('SSH review shows the selected thresholds and limited grant without the internal probe ID',()=>{
  const html=renderToStaticMarkup(createElement(DutyApproval,{
    grant:{action:'enable',roleId:'ops',roleRevision:1,resourceId:'s1',resourceRevision:1,probeId:'opaque-test-id',expectedRevision:0,
      scope:{kind:'ssh',thresholds:{cpu:80,memory:95}},instruction:'指出服务器可能的瓶颈',minutes:5},
    roleName:'运维专员',resourceName:'业务服务器',error:'',rules:[],
    async onApprove(){assert.fail('review must not start monitoring');},onCancel(){},onEdit(){},
  }));
  for(const label of ['每分钟','SSH','CPU ≥ 80%','内存 ≥ 95%','连续满足 5 分钟','不能执行命令','确认并开始值守'])
    assert.ok(html.includes(label),label);
  assert.doesNotMatch(html,/opaque-test-id|根分区 ≥|Grafana|Webhook|告警投递|覆盖规则/);
});

test('SSH review keeps a manual strict threshold and first-sample trigger separate from instructions',()=>{
  const html=renderToStaticMarkup(createElement(DutyApproval,{
    grant:{action:'enable',roleId:'ops',roleRevision:1,resourceId:'s1',resourceRevision:1,probeId:'p1',expectedRevision:0,
      scope:{kind:'ssh',thresholds:{memory:85},strict:['memory']},instruction:'分析可能原因',minutes:0},
    roleName:'运维专员',resourceName:'业务服务器',manualSsh:true,error:'',rules:[],
    async onApprove(){assert.fail('review must not start monitoring');},onCancel(){},onEdit(){},
  }));
  assert.match(html,/手动条件/);
  assert.match(html,/内存 &gt; 85%/);
  assert.match(html,/首次满足/);
  assert.match(html,/分析可能原因/);
  assert.doesNotMatch(html,/连续满足 0 分钟/);
});
