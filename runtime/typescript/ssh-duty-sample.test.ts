import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { Client } from 'ssh2';
import { parseDutySample, readDutySample } from './ssh-duty-sample';

const sample = 'cpu 100 0 0 100 0 0 0 0\ncpu 150 10 10 110 10 2 3 5\nmem 1000 100\nroot 71%\n';

test('duty sampling uses CPU deltas excluding idle and iowait, available memory, and root usage', () => {
  assert.deepEqual(parseDutySample(sample), { cpu: 80, memory: 90, disk: 71 });
  const idle = sample.replace('150 10 10 110 10 2 3 5', '100 0 0 110 0 0 0 0');
  assert.deepEqual(parseDutySample(idle.replace('1000 100', '1000 1000')), { cpu: 0, memory: 0, disk: 71 });
});

test('invalid, partial and non-monotone counters never become zero or a successful reading', () => {
  for (const input of [
    '',
    sample.slice(0, -1),
    sample + 'x',
    sample.replace('150', '99'),
    sample.replace('150', '9007199254740992'),
    sample.replace('150 10 10 110 10 2 3 5', '100 0 0 100 0 0 0 0'),
    sample.replace('1000 100', '0 0'),
    sample.replace('1000 100', '100 101'),
    sample.replace('71%', '101%'),
    sample.replace('71%', 'NaN'),
    sample.replace('mem', 'unexpected'),
  ])
    assert.throws(() => parseDutySample(input), /未取得完整指标/);
});

test('a duty sample requires a bounded clean channel and a successful exit', async () => {
  const run = (deliver: (stream: EventEmitter & { stderr: EventEmitter }) => void) => {
    const conn = Object.assign(new EventEmitter(), {
      exec(command: string, ready: (error: null, stream: EventEmitter) => void) {
        assert.match(command, /lake-duty-sample/);
        const stream = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), close() {} });
        ready(null, stream);
        deliver(stream);
        stream.emit('close');
      },
    });
    return readDutySample(conn as unknown as Client, new AbortController().signal);
  };
  const send = (s: EventEmitter) => s.emit('data', Buffer.from(sample));
  const ok = (s: EventEmitter) => {
    send(s);
    s.emit('exit', 0);
  };
  assert.deepEqual(await run(ok), parseDutySample(sample));
  await assert.rejects(run(send), /未取得完整指标/);
  await assert.rejects(
    run((s) => {
      send(s);
      s.emit('exit', 1);
    }),
    /未取得完整指标/
  );
  await assert.rejects(
    run((s) => {
      s.stderr.emit('data', Buffer.from('private'));
      ok(s);
    }),
    /未取得完整指标/
  );
  await assert.rejects(
    run((s) => {
      s.emit('data', Buffer.alloc(1025));
      ok(s);
    }),
    /未取得完整指标/
  );
});
