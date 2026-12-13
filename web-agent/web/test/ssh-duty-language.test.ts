import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseSshDuty} from '../src/sshDutyLanguage';

test('reads trigger metrics only and preserves strict compared with inclusive thresholds',()=>{
  assert.deepEqual(parseSshDuty('内存超过 85% 持续 5 分钟就提醒我，并分析可能原因。'),{
    scope:{kind:'ssh',thresholds:{memory:85},strict:['memory']},minutes:5,
  });
  assert.deepEqual(parseSshDuty('CPU 或内存达到90%，连续十分钟后提醒我'),{
    scope:{kind:'ssh',thresholds:{cpu:90,memory:90}},minutes:10,
  });
  assert.deepEqual(parseSshDuty('内存超过85%或CPU达到90%，持续5分钟就告诉我，结合磁盘分析原因'),{
    scope:{kind:'ssh',thresholds:{memory:85,cpu:90},strict:['memory']},minutes:5,
  });
  assert.deepEqual(parseSshDuty('帮我盯着根分区，使用率高于 90% 时通知我'),{
    scope:{kind:'ssh',thresholds:{disk:90},strict:['disk']},minutes:0,
  });
});

test('recognizes common usage expressions, full-width text and Chinese counts',()=>{
  assert.deepEqual(parseSshDuty('ＣＰＵ使用率＞９０％，立即通知我'),{
    scope:{kind:'ssh',thresholds:{cpu:90},strict:['cpu']},minutes:0,
  });
  assert.deepEqual(parseSshDuty('处理器利用率达到百分之八十五，持续两小时再提醒'),{
    scope:{kind:'ssh',thresholds:{cpu:85}},minutes:120,
  });
  assert.equal(parseSshDuty('CPU 使用率连续 5 分钟都超过 90% 时通知我').minutes,5);
  assert.equal(parseSshDuty('内存占用达 80% 就提醒我').scope?.thresholds.memory,80);
  assert.equal(parseSshDuty('内存 >= 75% 持续半小时后提醒').minutes,30);
  assert.equal(parseSshDuty('根分区使用率达到100%，持续二十四小时').minutes,1440);
  assert.deepEqual(parseSshDuty('Notify me when CPU or RAM usage exceeds 90% for 10 minutes.'),{
    scope:{kind:'ssh',thresholds:{cpu:90,memory:90},strict:['cpu','memory']},minutes:10,
  });
  assert.deepEqual(parseSshDuty('If root filesystem usage is at least 95 percent for 2 hours, alert me.'),{
    scope:{kind:'ssh',thresholds:{disk:95}},minutes:120,
  });
});

test('lookback requests do not become trigger durations',()=>{
  assert.equal(parseSshDuty('内存超过85%就提醒我，回看过去 10 分钟的 CPU 趋势').minutes,0);
  assert.equal(parseSshDuty('内存超过 85% 持续 5 分钟，结合过去一小时的磁盘分析').minutes,5);
  assert.equal(parseSshDuty('CPU >= 90% for 5 min, review the last 10 minutes').minutes,5);
});

test('unrecognized, conflicting or unsupported conditions do not yield partial grants',()=>{
  for(const text of [
    '', '盯一下 CPU 和内存', 'CPU 高的时候提醒', '内存 85%', '内存超过85', '内存不要超过85%',
    '只在每天晚上 CPU 超过 90% 时提醒', '过去五分钟内存超过 85%', '内存没有超过85%',
    '内存没达到85%', 'CPU不超过80%就通知', '内存超过85%不要提醒我', '内存低于20%', '内存超过 85% 左右',
    '内存使用率大概 70%', '内存超过0%', '内存达到101%', 'CPU超过100%', 'CPU达到85.5%', 'CPU > -90%',
    '内存达到80%或内存超过90%', 'CPU或GPU超过90%', 'CPU高于90%或GPU过热', 'GPU或CPU超过90%',
    'CPU 或内存都达到90%持续五分钟', 'CPU 与内存达到90%', 'CPU且内存达到90%', 'CPU超过80%并且内存超过90%', '同时满足 CPU > 80% 或内存达到90%',
    '根分区剩余空间超过5%', '磁盘 /data 达到90%', '/data 磁盘超过85%', 'CPU温度超过70%', 'CPU 负载超过90%',
    '内存超过80%持续5分钟或CPU超过90%持续10分钟', '内存超过85%持续 25 小时', 'CPU超过85%持续一会儿',
    'CPU超过85%持续5分钟立即告警', 'CPU超过90%连续1.5小时', 'CPU超过90%持续30秒',
    'CPU > 80% and RAM > 90%', 'Do not alert if memory exceeds 80%', 'CPU > 80% for 5 seconds',
  ]) {
    const result=parseSshDuty(text);
    assert.ok(result.error,text);
    assert.equal(result.scope,undefined,text);
    assert.equal(result.minutes,undefined,text);
  }
});
