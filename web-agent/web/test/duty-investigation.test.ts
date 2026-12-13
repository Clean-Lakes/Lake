import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {SuperWorker} from '../../shared/contracts';
import type {LocalDutyCase} from '../../shared/local-duty';
import {DutyInvestigation} from '../src/DutyInvestigation';

const incident: LocalDutyCase = {
  id:'case', title:'内存占用高', instance:'db-03', startsAt:'2026-12-13T08:00:00Z',
  receivedAt:'2026-12-13T08:01:00Z', lastSeenAt:'2026-12-13T08:05:00Z',
  deliveries:2, deliveryId:'delivery-7', critical:true, taskId:'investigate',
};
const owner: SuperWorker = {
  id:'worker', sessionId:'s', createdAt:'2026-12-13T08:02:00Z', roleId:'ops', roleName:'主机专员',
  assignmentState:'active', localDuty:true,
  task:{taskId:'investigate', sessionId:'s', title:'值守排查', revision:1, state:'running',
    originRootTurnId:'t', acceptanceState:'not_evaluated', deadlineAt:'2026-12-14T08:00:00Z'},
};
function render(change: Partial<LocalDutyCase>, worker?: SuperWorker, enabled = true) {
  return renderToStaticMarkup(createElement(DutyInvestigation, {
    item:{...incident, ...change}, worker, enabled, roleName:'主机专员', scope:{kind:'group',group:'数据库'},
  }));
}

test('duty progress depends on the exact worker, independent of alert recovery', () => {
  const done: SuperWorker = {...owner, task:{...owner.task,state:'completed'}};
  const completed = render({}, done);
  assert.match(completed, /排查任务已完成/);
  assert.doesNotMatch(completed, /已恢复|lake-agent-trail/);
  assert.match(render({}, {...done, task:{...done.task,reportedOutcome:'partial'}}), /已提交部分排查结果/);
  assert.match(render({taskId:'other'}, done), /暂无任务进度/);
  const recovered = render({resolvedAt:'2026-12-13T08:06:00Z'}, owner);
  assert.match(recovered, /排查中/);
  assert.match(recovered, /告警已恢复/);
  assert.doesNotMatch(recovered, /排查任务已完成/);
});

test('activity log orders observations and user actions by event time and omits future reviews', () => {
  const html = render({notifiedAt:'2026-12-13T08:01:45Z', acknowledgedAt:'2026-12-13T08:03:00Z',
    takenAt:'2026-12-13T08:08:00Z',dueAt:'2026-12-13T08:20:00Z'}, owner);
  assert.match(html, /收件 2 次/);
  assert.match(html, /命中范围 · 规则分组 · 数据库/);
  assert.match(html, /投递编号 delivery-7/);
  const dates = Array.from(html.matchAll(/<time\b[^>]*\bdateTime="([^"]+)"/gi), match=>Date.parse(match[1]));
  assert.equal(dates.length, 7);
  assert.deepEqual(dates, dates.slice().sort((a,b)=>a-b));
  assert.doesNotMatch(html, /排查中|复查时间|<button/);
});

test('historical cases and active alert checks do not invent a scope, receipt or task', () => {
  const html = render({inactive:true, taskId:undefined, deliveries:0, deliveryId:'snapshot-3',
    lastSeenAt:incident.receivedAt}, owner);
  assert.match(html, /活动告警补查/);
  assert.doesNotMatch(html, /命中范围|投递编号|snapshot-3|排查中|已委托只读排查/);
  assert.doesNotMatch(render({}, owner, false), /命中范围|排查中/);
  const failed = render({taskId:undefined,error:'专员暂不可用'});
  assert.match(failed, /失败/);
  assert.doesNotMatch(failed, /已分配只读排查任务|排查中/);
});

test('the trail stops animating when a worker is waiting, blocked or stopped', () => {
  for (const [state,label] of [['queued','等待专员排查'],['waiting_external','等待外部结果'],['blocked','受阻'],
    ['paused','已暂停'],['cancelled','已停止'],['failed','失败']] as const) {
    const html = render({}, {...owner,task:{...owner.task,state}});
    assert.ok(html.includes(label));
    assert.doesNotMatch(html, /aria-current="step"|排查中/);
  }
  const html = render({}, {...owner,task:{...owner.task,state:'failed',updatedAt:'2026-12-13T08:04:00Z'}});
  assert.match(html, /排查任务失败/);
  assert.doesNotMatch(html, /已恢复/);
});
