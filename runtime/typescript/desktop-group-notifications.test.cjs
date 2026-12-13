const {test} = require('node:test');
const assert = require('node:assert/strict');
const {mkdtemp, mkdir, rm} = require('node:fs/promises');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
process.env.LAKE_TS_IMPORT_ONLY = '1';
const {startLakeServer} = require('../../bin/lake-runtime/server.cjs');

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'lake-notifications-'));
  const options = {home, data: join(home, 'data'), port: 0, staticRoot: join(home, 'web')};
  await mkdir(options.staticRoot);
  let app = await startLakeServer(options);
  t.after(async () => {
    await app.close();
    await rm(home, {recursive: true, force: true});
  });
  const read = async (after, {method = 'GET', status = 200, metrics, headers = {Authorization: 'Bearer ' + app.token}} = {}) => {
    const url = new URL('/api/desktop/group-notifications', app.origin);
    if (after !== undefined) url.searchParams.set('after', after);
    if (metrics !== undefined) url.searchParams.set('metrics', metrics);
    const response = await fetch(url, {method, headers});
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  };
  function group(title) {
    const {store} = app;
    const projectId = store.createProject('项目').id;
    const session = store.createSession(projectId);
    const sessionId = session.id;
    store.put('sessions', sessionId, {...session, title, workspaceRole: 'group'});
    store.put('superChatGroups', sessionId, {projectId, sessionId, roleIds: []});
    return {projectId, sessionId};
  }
  return {get app() { return app; }, read, group,
    async restart() { await app.close(); app = await startLakeServer(options); }};
}

test('group notifications require native bearer auth and baseline without replay on first call or restart', async t => {
  const f = await fixture(t);
  const {store, token} = f.app;
  const {sessionId} = f.group('测试');
  store.addMessage(sessionId, 'assistant', 'historical reply');
  await f.read(undefined, {headers: {}, status: 401});
  await f.read(undefined, {headers: {Cookie: 'lake_session=' + token}, status: 401});
  await f.read(undefined, {headers: {Authorization: token}, status: 401});
  await f.read(undefined, {method: 'POST', status: 405});
  const baseline = await f.read();
  assert.deepEqual(baseline.events, []);
  store.addMessage(sessionId, 'assistant', 'later reply');
  const latest = await f.read();
  assert.deepEqual(latest.events, []);
  assert.notEqual(latest.cursor, baseline.cursor);
  assert.deepEqual(await f.read('invalid'), latest);
  await f.restart();
  const fresh = await f.read(baseline.cursor);
  assert.deepEqual(fresh.events, []);
  assert.notEqual(fresh.cursor, baseline.cursor);
  const newReply = f.app.store.addMessage(sessionId, 'assistant', 'after restart');
  assert.deepEqual((await f.read(fresh.cursor)).events.map(e => e.id), [newReply.id]);
});

test('only committed inbound messages in active groups surface, with safe labels and no payload', async t => {
  const {app, read, group} = await fixture(t);
  const {store} = app;
  const one = group('服务器\n运维群'), two = group('隐私标记'), archived = group('已移除'), deleted = group('已删除');
  app.agents.registerSecret('隐私标记');
  const {cursor} = await read();
  const {sessionId} = one;
  const text = 'sensitive body';
  const post = (id, extra) => store.put('messages', id, {id, sessionId, role: 'assistant', text, ...extra});
  store.addMessage(sessionId, 'user', text);
  store.addMessage(sessionId, 'system', text);
  store.addMessage(store.createSession(one.projectId).id, 'assistant', text);
  store.event(sessionId, 'message');
  store.event(sessionId, 'specialist');
  store.put('views', sessionId, {...store.view(sessionId), cards: [{type: 'message', status: 'running', content: text}]});
  post('pilot_dispatch_sample', {dispatch: {instruction: text}});
  const soft = post('soft');
  post('soft', {...soft, deletedAt: new Date().toISOString()});
  post('hard');
  store.delete('messages', 'hard');
  assert.throws(() => store.transaction(() => { post('rollback'); throw Error('rollback'); }), /rollback/);
  post('archived', archived);
  store.put('navigationTrash', 'project:' + archived.projectId, {id: archived.projectId, kind: 'project'});
  post('deleted', deleted);
  store.delete('superChatGroups', deleted.sessionId);
  const author = {kind: 'specialist', name: '服务器运维排查专员', workerId: 'worker'};
  const pilot = post('pilot');
  post('conversation_reply_one', {author});
  post('report_one', {author: {...author, taskId: 'task'}});
  post('task_report_one', {jointReport: {taskId: 'task', reportId: 'joint'}});
  for (const dutyNotice of ['triggered', 'recovered', 'failed']) {
    post('duty_notice_' + dutyNotice, {role: 'system', dutyNotice,
      dutyCard: {roleName: author.name, title: text, instance: '10.1.2.3', resourceName: text}});
  }
  post('visitor', {role: 'user', external: {kind: 'web', threadTitle: text}});
  post('external', {...two, role: 'user', external: {kind: 'mcp', connectionName: text}});
  const result = await read(cursor);
  assert.deepEqual(result.events.map(e => [e.id, e.kind, e.author]), [
    ['pilot', 'message', 'Pilot'], ['conversation_reply_one', 'message', author.name],
    ['report_one', 'report', author.name], ['task_report_one', 'report', 'Pilot'],
    ['duty_notice_triggered', 'alert', author.name], ['duty_notice_recovered', 'recovery', author.name],
    ['duty_notice_failed', 'failure', author.name], ['visitor', 'message', '浏览器访客'], ['external', 'message', '外部消息'],
  ]);
  assert.deepEqual(result.events[0], {...one, id: pilot.id, kind: 'message', groupTitle: '服务器 运维群', author: 'Pilot'});
  assert.deepEqual(result.events.at(-1), {...two, id: 'external', kind: 'message', groupTitle: '群聊', author: '外部消息'});
  assert.doesNotMatch(JSON.stringify(result), /sensitive body|隐私标记|10\.1\.2\.3/);
  post('pilot', {...pilot, text: 'edited'});
  store.delete('messages', 'external');
  post('external', {...two, role: 'user', external: {kind: 'mcp'}});
  assert.deepEqual(await read(result.cursor), {cursor: result.cursor, events: []});
});

test('duty previews require opt-in and only expose consistent numeric samples and card identities', async t => {
  const {app, read, group} = await fixture(t);
  const {sessionId} = group('巡检群');
  const {cursor} = await read();
  const post = (key, kind, fields) => {
    const id = 'duty_notice_' + key;
    app.store.put('messages', id, {id, sessionId, role: 'system', text: '原始告警', dutyNotice: kind,
      dutyCard: {kind, roleName: '服务器运维排查专员', title: '私有规则', instance: '10.1.2.3',
        resourceName: '资源名称', ...fields}});
  };
  const sample = {sshMetric: 'memory', value: 92.32, threshold: 85};
  post('memory', 'triggered', sample);
  post('cpu', 'triggered', {...sample, sshMetric: 'cpu', value: 85});
  post('disk', 'recovered', {...sample, sshMetric: 'disk', value: 85, strict: true});
  post('grafana', 'triggered', {critical: true});
  post('failed', 'failed', {...sample, critical: true});
  for (const [i, invalid] of [{value: 105}, {threshold: 0}, {sshMetric: '10.1.2.3'}, {value: '92%'},
    {kind: 'recovered'}, {strict: 'no'}, {value: 85, strict: true}].entries()) {
    post('invalid_' + i, 'triggered', {...sample, ...invalid});
  }
  await read(cursor, {metrics: '1', headers: {Cookie: 'lake_session=' + app.token}, status: 401});
  for (const metrics of [undefined, '0', 'true']) {
    const {events} = await read(cursor, {metrics});
    assert.ok(events.every(e => e.noticeId === e.id && !('metric' in e) && !('critical' in e)));
  }
  const {events} = await read(cursor, {metrics: '1'});
  assert.equal(events.length, 12);
  assert.ok(events.every(e => e.author === '服务器运维排查专员' && e.noticeId === e.id));
  assert.deepEqual(events.filter(e => e.metric).map(e => e.metric), [
    {name: 'memory', value: 92.32, threshold: 85, strict: false},
    {name: 'cpu', value: 85, threshold: 85, strict: false},
    {name: 'disk', value: 85, threshold: 85, strict: true},
  ]);
  assert.deepEqual(events.filter(e => e.critical).map(e => e.id), ['duty_notice_grafana']);
  assert.doesNotMatch(JSON.stringify(events), /原始告警|私有规则|10\.1\.2\.3|资源名称/);
});

test('the connection-local index stays bounded and pages in insertion order independent of timestamps', async t => {
  const {app, read, group} = await fixture(t);
  const {store} = app;
  const {cursor} = await read();
  const groups = Array.from({length: 12}, (_, i) => group('项目组' + i));
  store.transaction(() => {
    for (let i = 0; i < 1030; i++) {
      const id = 'reply_' + i;
      store.put('messages', id, {id, sessionId: groups[i % groups.length].sessionId, role: 'assistant',
        text: 'reply', createdAt: new Date(1030 - i).toISOString()});
    }
  });
  const first = await read(cursor);
  assert.equal(first.events.length, 50);
  assert.equal(first.events[0].id, 'reply_6');
  assert.deepEqual(await read(cursor), first);
  const next = await read(first.cursor);
  assert.equal(next.events[0].id, 'reply_56');
  assert.equal(next.events.at(-1).id, 'reply_105');
});
