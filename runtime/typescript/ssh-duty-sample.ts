import type { Client, ClientChannel } from 'ssh2';
import { HttpError } from './store';

// No caller-supplied arguments. Only the aggregate CPU counters, memory totals,
// and root filesystem percentage cross the connection. Skip guest/guest_nice:
// Linux includes them already in user/nice.
const script = String.raw`
set -eu
[ "$(command -p uname -s)" = Linux ]
cpu() {
  command -p awk 'NR == 1 {
    if ($1 != "cpu" || NF < 9) exit 1
    print "cpu", $2, $3, $4, $5, $6, $7, $8, $9
    exit
  }' /proc/stat
}
cpu
command -p sleep 1
cpu
command -p awk '
  $1 == "MemTotal:" && $3 == "kB" { total = $2 }
  $1 == "MemAvailable:" && $3 == "kB" { avail = $2 }
  END { print "mem", total, avail }
' /proc/meminfo
root=$(command -p df -Pk /)
printf '%s\n' "$root" | command -p awk 'NR == 2 && $NF == "/" { print "root", $(NF-1) }'
`.trim();
const command =
  "/usr/bin/env -i PATH=/usr/bin:/bin LC_ALL=C /bin/sh -c '" +
  script.replaceAll("'", "'\"'\"'") +
  "' lake-duty-sample";

const invalid = () =>
  new HttpError(502, 'SSH 巡检未取得完整指标，请确认是 Linux 主机且支持读取 /proc 和根分区');
const percent = (used: number, total: number) => Math.round((used / total) * 10000) / 100;

export function parseDutySample(output: string) {
  const [first, second, mem, root, end, ...extra] = output.split('\n');
  if (end !== '' || extra.length || !/^mem \d+ \d+$/.test(mem) || !/^root \d{1,3}%$/.test(root))
    throw invalid();
  const counters = (line: string) => {
    if (!/^cpu(?: \d+){8}$/.test(line)) throw invalid();
    const result = line.split(' ').slice(1).map(Number);
    if (!result.every(Number.isSafeInteger)) throw invalid();
    return result;
  };
  const before = counters(first);
  const delta = counters(second).map((value, i) => value - before[i]);
  const total = delta.reduce((sum, value) => sum + value, 0);
  if (delta.some((value) => value < 0) || !Number.isSafeInteger(total) || !total) throw invalid();
  const [, size, available] = mem.split(' ').map(Number);
  const disk = Number(root.slice(5, -1));
  if (
    !Number.isSafeInteger(size) ||
    !Number.isSafeInteger(available) ||
    !size ||
    available > size ||
    disk > 100
  )
    throw invalid();
  return { cpu: percent(total - delta[3] - delta[4], total), memory: percent(size - available, size), disk };
}

// A duty does not use inspect_host. It never exposes a command, stderr, or
// arbitrary remote text in a receipt, including on unexpected channel closure.
export function readDutySample(conn: Client, signal: AbortSignal) {
  return new Promise<ReturnType<typeof parseDutySample>>((resolve, reject) => {
    let done = false,
      channel: ClientChannel | undefined,
      code: number | undefined;
    let output = Buffer.alloc(0);
    const finish = (error?: HttpError) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      conn.off('close', fail);
      if (error) {
        channel?.close();
        reject(error);
        return;
      }
      try {
        resolve(parseDutySample(output.toString('utf8')));
      } catch (error) {
        reject(error);
      }
    };
    const fail = () => finish(invalid());
    const abort = () => finish(new HttpError(409, 'SSH 巡检已取消'));
    const timer = setTimeout(() => finish(new HttpError(504, 'SSH 巡检超时')), 10000);
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    conn.once('close', fail);
    try {
      conn.exec(command, (error, stream) => {
        if (error) return fail();
        if (done) {
          stream.close();
          return;
        }
        channel = stream;
        stream.on('data', (data: Buffer) => {
          if (done) return;
          if (output.length + data.length > 1024) return fail();
          output = Buffer.concat([output, data]);
        });
        stream.stderr.on('data', fail);
        stream.once('error', fail);
        stream.once('exit', (value: number) => {
          code = value;
        });
        stream.once('close', () => (code === 0 ? finish() : fail()));
      });
    } catch {
      fail();
    }
  });
}
