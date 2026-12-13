import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as settle} from 'node:timers/promises';
import type {Catalog, SuperWorkspace} from '../../shared/contracts';
import {connectGroupNotifications} from '../src/groupNotifications';

const a = {projectId:'first', sessionId:'team-a'};
const b = {projectId:'other', sessionId:'team-b'};
const catalog = {
  projects:[{id:a.projectId}, {id:b.projectId}], resources:[],
  sessions:[a,b].map(({projectId,sessionId}) => ({id:sessionId, projectId, workspaceRole:'group'})),
} as Catalog;
const workspace = (id: string): SuperWorkspace => ({
  active:true, project:{projectId:id, routerSessionId:'router', version:1}, workers:[],
  chatGroups:[a,b].filter(g => g.projectId === id).map(g => ({...g, title:'Private', members:[], updatedAt:''})),
});
const blank = {kind:'view', projectId:'', sessionId:''};

function fixture() {
  const posts: unknown[] = [], opened: unknown[] = [], errors: unknown[] = [];
  const host: Parameters<typeof connectGroupNotifications>[0] = {
    webkit:{messageHandlers:{lakeGroupNotifications:{postMessage: message => posts.push(message)}}},
  };
  const actions: Parameters<typeof connectGroupNotifications>[1] = {
    confirmLeave:() => true, open:(target, fresh) => opened.push({target, fresh}), failed:error => errors.push(error),
  };
  const reader: Parameters<typeof connectGroupNotifications>[2] = {
    catalog:async () => catalog, superWorkspace:async id => workspace(id),
  };
  const bridge = connectGroupNotifications(host, actions, reader)!;
  return {bridge, host, actions, reader, posts, opened, errors, click:host.lakeOpenNotificationGroup!};
}

test('Mac advertises readiness after installing the click handler and shares only visible IDs', async () => {
  const {bridge, host, actions, reader, posts, opened} = fixture();
  assert.equal(connectGroupNotifications({}, actions, reader), undefined);
  assert.equal(posts.length, 0);
  bridge.update(undefined, false);
  assert.equal(host.lakeOpenNotificationGroup!(b.projectId, b.sessionId), true);
  await settle();
  assert.deepEqual(opened, [{target:b, fresh:catalog}]);
  const group = {...b, title:'Private', latest:{text:'sensitive'}};
  bridge.update(group, false);
  bridge.update(group, false);
  bridge.update(group, true);
  bridge.update(group, false);
  bridge.disconnect();
  assert.deepEqual(posts, [blank, {kind:'view', ...b}, blank, {kind:'view', ...b}, blank]);
  assert.equal(host.lakeOpenNotificationGroup, undefined);
});

test('duty clicks retain the exact message through a dialog and repeated visits, never leaking it into views or ordinary clicks', async () => {
  const {bridge, click, opened, posts} = fixture();
  const noticeId = 'duty_notice_5907c';
  bridge.update(a, true);
  click(a.projectId, a.sessionId, 'duty_notice_older');
  click(a.projectId, a.sessionId, noticeId);
  await settle();
  assert.deepEqual(opened, []);
  bridge.update(a, false);
  await settle();
  click(a.projectId, a.sessionId, noticeId);
  await settle();
  click(a.projectId, a.sessionId, null);
  await settle();
  const visit = {target:{...a, noticeId}, fresh:catalog};
  assert.deepEqual(opened, [visit, visit, {target:a, fresh:catalog}]);
  assert.deepEqual(posts, [blank, {kind:'view', ...a}]);
});

test('malformed, deleted, inactive and cross-project notifications never open a fallback chat', async () => {
  const {click, opened, errors, reader} = fixture();
  for (const id of ['', '../first', 'team\n', 'a'.repeat(201)]) assert.equal(click(id, a.sessionId), false);
  for (const noticeId of ['', 'report_1', 'duty_notice_', 'duty_notice_../item', 'duty_notice_'+'a'.repeat(189)])
    assert.equal(click(a.projectId, a.sessionId, noticeId), false);
  assert.equal(click(a.projectId, b.sessionId, 'duty_notice_1'), true);
  await settle();
  for (const fresh of [{...catalog, projects:[]}, {...catalog, sessions:[]},
    {...catalog, sessions:[{...catalog.sessions[0]!, workspaceRole:'role' as const}]}]) {
    reader.catalog = async () => fresh;
    click(a.projectId, a.sessionId);
    await settle();
  }
  reader.catalog = async () => catalog;
  for (const domain of [workspace(b.projectId), {...workspace(a.projectId), active:false}, {...workspace(a.projectId), chatGroups:[]}]) {
    reader.superWorkspace = async () => domain;
    click(a.projectId, a.sessionId);
    await settle();
  }
  assert.equal(errors.length, 7);
  assert.deepEqual(opened, []);
});

test('only the most recent click can navigate, even if the previous fetch ignores abort', async () => {
  const {bridge, click, opened, errors, reader} = fixture();
  const slow = Promise.withResolvers<Catalog>();
  reader.catalog = () => slow.promise;
  click(a.projectId, a.sessionId, 'duty_notice_older');
  reader.catalog = async () => catalog;
  click(b.projectId, b.sessionId, 'duty_notice_newer');
  await settle();
  slow.resolve(catalog);
  await settle();
  click(a.projectId, a.sessionId);
  bridge.disconnect();
  await settle();
  assert.deepEqual(opened, [{target:{...b, noticeId:'duty_notice_newer'}, fresh:catalog}]);
  assert.deepEqual(errors, []);
});

test('clicks respect blocking dialogs, settings cancellation and session errors', async () => {
  const {bridge, actions, click, opened, errors, reader} = fixture();
  bridge.update(a, true);
  click(a.projectId, a.sessionId);
  click(b.projectId, b.sessionId);
  await settle();
  assert.deepEqual(opened, []);
  bridge.update(a, false);
  await settle();
  actions.confirmLeave = async () => false;
  click(a.projectId, a.sessionId);
  await settle();
  const cause = new Error('inaccessible');
  reader.catalog = async () => { throw cause; };
  click(a.projectId, a.sessionId);
  await settle();
  assert.deepEqual(errors, [cause]);
  assert.deepEqual(opened, [{target:b, fresh:catalog}]);
});
