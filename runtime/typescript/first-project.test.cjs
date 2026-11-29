const assert = require('node:assert/strict');
const {mkdtemp, mkdir, rm, writeFile} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const test = require('node:test');

process.env.LAKE_TS_IMPORT_ONLY = '1';
const {startLakeServer} = require('../../bin/lake-runtime/server.cjs');

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'lake-first-project-'));
  const web = join(home, 'web');
  await mkdir(web);
  await writeFile(join(web, 'index.html'), '<html>onboarding fixture</html>');
  const app = await startLakeServer({home, codexHome:join(home, 'codex'), data:join(home, 'data'), port:0, staticRoot:web});
  t.after(async () => {
    await app.close();
    await rm(home, {recursive:true, force:true});
  });

  async function api(path, {body, status = 200} = {}) {
    const response = await fetch(app.origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {Authorization:`Bearer ${app.token}`, 'Content-Type':'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }

  return {store:app.store, api};
}

const onboardingPath = '/api/projects/onboarding';

test('first project and specialist roll back together and retry as one setup', async t => {
  const {store, api} = await fixture(t);
  const body = {
    name:'发布运维',
    requestId:'first-project-request',
    specialist:{name:'发布专员', duties:'整理发布清单。', avatarId:'kingfisher'},
  };
  await api(onboardingPath, {body:{...body, specialist:{...body.specialist, avatarId:'invalid'}}, status:400});
  store.db.exec(`CREATE TEMP TRIGGER reject_first_specialist BEFORE INSERT ON records
    WHEN NEW.kind = 'superRoles' BEGIN SELECT RAISE(ABORT, 'test specialist write failure'); END;`);
  await api(onboardingPath, {body, status:500});
  for (const kind of ['projects', 'resources', 'sessions', 'superProjects', 'superRoles', 'superChannels', 'firstProjectReceipts']) {
    assert.deepEqual(store.list(kind), [], `${kind} rolled back`);
  }
  store.db.exec('DROP TRIGGER reject_first_specialist');

  const [created, retried] = await Promise.all([
    api(onboardingPath, {body, status:201}),
    api(onboardingPath, {body, status:201}),
  ]);
  assert.deepEqual(retried, created);
  assert.equal(created.project.name, body.name);
  assert.equal(created.specialist.roleName, body.specialist.name);
  assert.equal(created.specialist.duties, body.specialist.duties);
  assert.equal(created.specialist.avatarId, body.specialist.avatarId);
  assert.equal(created.specialist.execution.agent, 'codex');

  const catalog = await api('/api/catalog');
  assert.deepEqual(catalog.projects, [created.project]);
  assert.equal(catalog.resources.filter(resource => resource.projectId === created.project.id).length, 1);
  assert.deepEqual(catalog.sessions.map(session => [session.id, session.workspaceRole]).sort(), [
    [created.routerSessionId, 'router'], [created.specialist.sessionId, 'role'],
  ].sort());
  const workspace = await api(`/api/projects/${created.project.id}/superagent`);
  assert.deepEqual(workspace.channels, [created.specialist]);
  assert.deepEqual(workspace.workers, []);
  assert.deepEqual(store.list('superInputs'), []);
  await api(onboardingPath, {body:{...body, name:'不同项目'}, status:409});
  await api(onboardingPath, {body:{...body, requestId:'another-request'}, status:409});
});

test('first project may defer the specialist and normal creation stays available', async t => {
  const {api} = await fixture(t);
  const created = await api(onboardingPath, {body:{name:'首个项目', requestId:'project-only'}, status:201});
  assert.equal(created.specialist, undefined);
  const workspace = await api(`/api/projects/${created.project.id}/superagent`);
  assert.equal(workspace.project.routerSessionId, created.routerSessionId);
  assert.deepEqual(workspace.channels, []);

  const later = await api('/api/projects', {body:{name:'第二个项目'}});
  assert.notEqual(later.id, created.project.id);
  assert.equal((await api('/api/catalog')).projects.length, 2);
});
