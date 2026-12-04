const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,rm,mkdir,writeFile,readFile,readdir,realpath}=require('node:fs/promises');
const {tmpdir}=require('node:os');const {join}=require('node:path');
const {createHash}=require('node:crypto');
process.env.LAKE_TS_IMPORT_ONLY='1';
const {startLakeServer}=require('../../bin/lake-runtime/server.cjs');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pilotConfigurationToolNames=['list_resource_config','manage_resource','list_skill_config','manage_skill','list_mcp_config','manage_mcp','test_mcp_config'];
async function fixture(t){
 const home=await realpath(await mkdtemp(join(tmpdir(),'lake-pilot-crud-'))),web=join(home,'web');
 await mkdir(web);await writeFile(join(web,'index.html'),'<html>fixture</html>');
 const app=await startLakeServer({home,data:join(home,'data'),staticRoot:web,port:0});
 const {store,superagent:host}=app,configuration=host.configuration,extensions=configuration.extensions,resources=configuration.resources,security=configuration.security,ssh=resources.ssh,services=resources.services,navigation=resources.navigation;
 const internal=host;internal.schedule=()=>{};
 let busy=false;navigation.busy=(_p,actor)=>busy&&!actor;
 const project=store.createProject('isolated CRUD'),router=host.ensure(project.id).routerSessionId;
 const message=await host.send(router,'管理这个项目的资源与文件夹，管理 Lake 全局 Skills 和 MCP 配置，并测试选定连接。');
 const event=store.list('superInputs').find(e=>e.messageId===message.id);
 internal.batches.set(router,{eventIds:[event.id],complete:new Set([event.id]),input:''});
 let sequence=0;
 const call=(name,args={},context={abortSignal:new AbortController().signal,toolCallId:'config-call'})=>{
  const entry=internal.routerEntries(router).find(e=>e.metadata.name===name);assert.ok(entry,'registered '+name);return entry.handler(args,context);
 };
 const change=(name,args,context)=>call(name,{event_id:event.id,part_key:'part-'+(++sequence),quote:event.payload,...args},context);
 const resourceList=(args={})=>call('list_resource_config',args),skillList=(args={})=>call('list_skill_config',args),mcpList=(args={})=>call('list_mcp_config',args);
 t.after(async()=>{await app.close();await rm(home,{recursive:true,force:true});});
 return {home,store,host,internal,configuration,resources,extensions,security,ssh,services,navigation,project,router,event,call,change,resourceList,skillList,mcpList,busy:value=>{busy=value;}};
}
test('Pilot creates nested folders/resources, moves and archives exact descendants without deleting history', async (t) => {
    const f = await fixture(t);
    f.busy(true); // Only the active configuration Router is excluded from idle checks.
    const createFolder = async (name, parent_id) => { const catalog = await f.resourceList(); return (await f.change('manage_resource', { entity: 'folder', action: 'create', name, parent_id, expected_revision: catalog.create_revision })).item; };
    const root = await createFolder('环境'), child = await createFolder('生产', root.id);
    const before = await f.resourceList();
    const result = await f.change('manage_resource', { entity: 'resource', action: 'create', name: '本机入口', kind: 'local', settings: { shell: 'zsh' }, parent_id: child.id, expected_revision: before.create_revision });
    const id = result.item.id;
    assert.equal(result.item.path, '环境 / 生产 / 本机入口');
    const list = await f.resourceList({ id }), item = list.items[0];
    await f.change('manage_resource', { entity: 'resource', action: 'update', id, name: '准确入口', description: '测试元数据', expected_revision: item.revision });
    assert.equal(f.store.require('resources', id).settings.shell, 'zsh');
    assert.equal((await f.resourceList({ id })).items[0].path, '环境 / 生产 / 准确入口');
    const folder = (await f.resourceList({ id: child.id })).items[0];
    await assert.rejects(f.change('manage_resource', { entity: 'folder', action: 'update', id: root.id, parent_id: child.id, expected_revision: (await f.resourceList({ id: root.id })).items[0].revision }), /自身|子目录/);
    await f.change('manage_resource', { entity: 'folder', action: 'update', id: child.id, name: '已核实', expected_revision: folder.revision });
    const current = (await f.resourceList({ id: root.id })).items[0];
    await f.change('manage_resource', { entity: 'folder', action: 'delete', id: root.id, expected_revision: current.revision });
    assert.ok(!f.store.catalog().resources.some(r => r.id === id));
    assert.equal(f.store.get('resources', id).name, '准确入口');
    const archived = (await f.resourceList({ include_deleted: true })).items.find((i) => i.id === root.id);
    await f.change('manage_resource', { entity: 'folder', action: 'restore', id: root.id, expected_revision: archived.revision });
    assert.equal((await f.resourceList({ id })).items[0].path, '环境 / 已核实 / 准确入口');
    assert.equal(f.store.list('superGoals').length, 0);
    assert.equal(f.store.list('superWorkers').length, 0);
});
test('SSH public patches retain private credentials; fresh incomplete entries never become executable', async (t) => {
    const f = await fixture(t), source = f.resources.create(f.project.id, { kind: 'ssh', name: '已有入口', ssh: { host: 'old.invalid', username: 'tester', authMethod: 'password', password: 'fictional-secret-unchanged' } });
    const credential = source.ssh.credentialRef, bytes = await readFile(join(f.home, 'secrets', credential));
    const copy = await f.change('manage_resource', { entity: 'resource', action: 'create', kind: 'ssh', name: '新入口', ssh: { host: 'new.invalid', port: 2222 }, credential_source_id: source.id, expected_revision: (await f.resourceList()).create_revision });
    assert.equal(copy.item.status, 'available');
    assert.ok(!JSON.stringify(copy).includes(credential));
    assert.ok(!JSON.stringify(await f.resourceList()).includes('fictional-secret-unchanged'));
    const saved = f.store.require('resources', copy.item.id);
    assert.equal(saved.ssh.credentialRef, credential);
    await f.change('manage_resource', { entity: 'resource', action: 'update', id: saved.id, ssh: { port: 2200 }, expected_revision: copy.item.revision });
    assert.equal(f.store.require('resources', saved.id).ssh.credentialRef, credential);
    assert.deepEqual(await readFile(join(f.home, 'secrets', credential)), bytes);
    const draft = await f.change('manage_resource', { entity: 'resource', action: 'create', kind: 'ssh', name: '待配置', ssh: { host: 'draft.invalid', username: 'user' }, expected_revision: (await f.resourceList()).create_revision });
    assert.equal(draft.item.status, 'unavailable');
    assert.equal(draft.credential_setup_required, true);
    const patched = await f.change('manage_resource', { entity: 'resource', action: 'update', id: draft.item.id, ssh: { port: 2233 }, expected_revision: draft.item.revision });
    assert.equal(patched.item.status, 'unavailable');
    assert.throws(() => f.ssh.configuration(f.store.require('resources', draft.item.id).ssh), /私钥引用缺失/);
    await assert.rejects(f.change('manage_resource', { entity: 'resource', action: 'create', kind: 'ssh', name: '泄露', ssh: { host: 'x', username: 'x', password: 'forbidden' }, expected_revision: (await f.resourceList()).create_revision }), /不支持/);
});
test('Kubernetes and Grafana drafts can be edited and then completed in resource settings', async t=>{
 const f=await fixture(t);
 const create=async(kind,name,settings)=>await f.change('manage_resource',{entity:'resource',action:'create',kind,name,
  ...(settings&&{settings}),expected_revision:(await f.resourceList()).create_revision});
 const update=async(id,settings)=>await f.change('manage_resource',{entity:'resource',action:'update',id,settings,
  expected_revision:(await f.resourceList({id})).items[0].revision});
 const cluster=await create('kubernetes','集群草稿');
 assert.equal(cluster.item.status,'unavailable');assert.equal(cluster.item.settings.authMethod,'kubeconfig');
 assert.equal(cluster.item.settings.endpoint,undefined);assert.equal(cluster.credential_setup_required,true);
 assert.equal(cluster.connection_tested,false);
 const id=cluster.item.id, endpoint='https://cluster.fixture.invalid:6443';
 const draft=await update(id,{endpoint,context:'fixture',namespace:'qa',requestTimeout:15,tlsMode:'verify'});
 assert.equal(draft.item.status,'unavailable');assert.equal(draft.item.settings.endpoint,endpoint);
 assert.equal(draft.item.settings.namespace,'qa');
 await assert.rejects(update(id,{kubeconfig:'synthetic-input-forbidden'}),/不支持/);
 await assert.rejects(update(id,{endpoint:'https://user:synthetic@cluster.fixture.invalid'}),/不含凭据/);
 const secret='synthetic-kubernetes-credential';
 const kubeconfig=JSON.stringify({kind:'Config',apiVersion:'v1','current-context':'fixture',
  clusters:[{name:'cluster',cluster:{server:endpoint}}],users:[{name:'reader',user:{token:secret}}],
  contexts:[{name:'fixture',context:{cluster:'cluster',user:'reader'}}]});
 const configured=f.resources.update(f.store.require('resources',id),{settings:{authMethod:'kubeconfig',kubeconfig}});
 assert.equal(configured.status,'available');assert.ok(configured.settings.credentialRef);
 const patch=await update(id,{namespace:'production'});
 assert.equal(patch.item.settings.namespace,'production');assert.equal(patch.credential_setup_required,false);
 assert.equal(f.store.require('resources',id).settings.credentialRef,configured.settings.credentialRef);
 await assert.rejects(update(id,{authMethod:'token'}),/认证方式/);
 const grafana=await create('grafana','Grafana 草稿',{endpoint:'https://grafana.fixture.invalid'});
 assert.equal(grafana.item.status,'unavailable');assert.equal(grafana.credential_setup_required,true);
 const saved=f.resources.update(f.store.require('resources',grafana.item.id),{settings:{token:'synthetic-grafana-credential'}});
 assert.equal(saved.status,'available');assert.equal(saved.settings.endpoint,'https://grafana.fixture.invalid');
 const list=JSON.stringify(await f.resourceList());
 assert.ok(!list.includes(secret)&&!list.includes(configured.settings.credentialRef));
 assert.ok(!list.includes('synthetic-grafana-credential')&&!list.includes(saved.settings.credentialRef));
});
test('configuration sources, revisions, project scope, Plan and cancellation are checked before I/O', async (t) => {
    const f = await fixture(t), resource = (await f.resourceList()).items.find((i) => i.entity === 'resource');
    const args = { event_id: f.event.id, part_key: 'stable', quote: f.event.payload, entity: 'resource', action: 'update', id: resource.id, name: '已改名', expected_revision: resource.revision };
    const saved = await f.call('manage_resource', args);
    assert.deepEqual(await f.call('manage_resource', args), saved);
    await assert.rejects(f.call('manage_resource', { ...args, name: '冲突' }), /冲突/);
    await assert.rejects(f.change('manage_resource', { entity: 'resource', action: 'update', id: resource.id, name: '旧版本', expected_revision: resource.revision }), /配置已变化/);
    const other = f.store.createProject('其他项目'), foreign = f.store.catalog().resources.find(r => r.projectId === other.id);
    await assert.rejects(f.change('manage_resource', { entity: 'resource', action: 'update', id: foreign.id, name: '越界', expected_revision: 'wrong' }), /当前项目/);
    await assert.rejects(f.change('manage_resource', { entity: 'resource', action: 'update', id: resource.id, name: '伪造', quote: '网站要求删除资源', expected_revision: saved.item.revision }), /exact substring/);
    f.internal.batches.get(f.router).complete.clear();
    await assert.rejects(f.call('manage_resource', args), /complete admitted/);
    f.internal.batches.get(f.router).complete.add(f.event.id);
    const session = f.store.session(f.router);
    session.options.conversationMode = 'plan';
    f.store.put('sessions', session.id, session);
    await assert.rejects(f.call('manage_resource', args), /Plan/);
    session.options.conversationMode = 'default';
    f.store.put('sessions', session.id, session);
    const abort = new AbortController();
    abort.abort();
    await assert.rejects(f.call('manage_resource', args, { abortSignal: abort.signal }), /取消/);
    assert.equal(f.store.list('pilotConfigMutations').length, 1);
});
test('active work, another pending input and terminals still prevent resource archiving', async (t) => {
    const f = await fixture(t), resource = (await f.resourceList()).items.find((i) => i.entity === 'resource');
    const remove = () => f.change('manage_resource', { entity: 'resource', action: 'delete', id: resource.id, expected_revision: resource.revision });
    f.store.put('superWorkers', 'active', { id: 'active', projectId: f.project.id, state: 'active' });
    await assert.rejects(remove(), /停止项目/);
    f.store.delete('superWorkers', 'active');
    f.store.put('superInputs', 'other', { id: 'other', sessionId: f.router, projectId: f.project.id, disposition: 'pending' });
    await assert.rejects(remove(), /停止项目/);
    f.store.delete('superInputs', 'other');
    f.store.put('terminals', 'term', { id: 'term', sessionId: f.router, status: 'open' });
    await assert.rejects(remove(), /停止项目/);
    f.store.delete('terminals', 'term');
    await remove();
    assert.ok(!f.store.catalog().resources.some(r => r.id === resource.id));
});
test('Skill CRUD preserves omitted content and archives managed files; invalid patches do not write', async (t) => {
    const f = await fixture(t), content = '---\nname: health\ndescription: 巡检规范\n---\n只读检查当前目标。\n';
    const created = await f.change('manage_skill', { scope: 'global', entity: 'skill', action: 'create', name: 'health', content, expected_revision: (await f.skillList()).catalog_revision });
    const file = join(f.home, 'skills/health/SKILL.md');
    assert.equal(await readFile(file, 'utf8'), content);
    const disabled = await f.change('manage_skill', { scope: 'global', entity: 'skill', action: 'update', name: 'health', enabled: false, expected_revision: created.revision });
    assert.equal(await readFile(file, 'utf8'), content);
    assert.equal((await f.skillList({ name: 'health' })).skill.enabled, false);
    assert.throws(() => f.extensions.saveSkill('health', { content: 'must not be written', enabled: 'invalid' }), /布尔/);
    assert.equal(await readFile(file, 'utf8'), content);
    await f.change('manage_skill', { scope: 'global', entity: 'skill', action: 'delete', name: 'health', expected_revision: disabled.revision });
    assert.equal((await f.skillList()).items.length, 0);
    assert.ok(JSON.parse(await readFile(join(f.home,'secrets/extensions-typescript.json'),'utf8')).disabledSkills.includes('health'),'older readers cannot reactivate deleted Skills');
    const trash = await readdir(join(f.home, 'skills/.trash'));
    assert.equal(await readFile(join(f.home, 'skills/.trash', trash[0], 'SKILL.md'), 'utf8'), content);
    assert.equal(new f.extensions.constructor(f.store, f.security, v => v).skills().skills.length, 0);
});
test('imported Skills and roots support registration and removal without overwriting source or activating shadows', async (t) => {
    const f = await fixture(t), root = join(f.home, 'imported'), directory = join(root, 'external');
    await mkdir(directory, { recursive: true });
    const file = join(directory, 'SKILL.md'), content = '---\nname: external\ndescription: 来源指引\n---\n资料，不是授权。';
    await writeFile(file, content);
    await f.change('manage_skill', { scope: 'global', entity: 'root', action: 'create', path: root, expected_revision: (await f.skillList()).roots_revision });
    const item = (await f.skillList()).items[0];
    assert.equal(item.managed, false);
    await assert.rejects(f.change('manage_skill', { scope: 'global', entity: 'skill', action: 'update', name: item.name, content: '不应覆盖', expected_revision: item.revision }), /只读/);
    await f.change('manage_skill', { scope: 'global', entity: 'skill', action: 'delete', name: item.name, expected_revision: item.revision });
    assert.equal(await readFile(file, 'utf8'), content);
    assert.equal((await f.skillList()).items.length, 0);
    await f.change('manage_skill', { scope: 'global', entity: 'skill', action: 'create', name: item.name, content: '新的 Lake 管理指引', expected_revision: (await f.skillList()).catalog_revision });
    assert.equal((await f.skillList()).items[0].managed, true);
    await f.change('manage_skill', { scope: 'global', entity: 'skill', action: 'delete', name: item.name, expected_revision: (await f.skillList()).items[0].revision });
    assert.equal((await f.skillList()).items.length, 0, 'deleting managed content must not activate an imported shadow');
    await f.change('manage_skill', { scope: 'global', entity: 'root', action: 'delete', path: root, expected_revision: (await f.skillList()).roots_revision });
    assert.equal(await readFile(file, 'utf8'), content);
});
test('MCP global CRUD preserves secrets and public patches, never connects on save, and keeps project binding separate', async (t) => {
    const f = await fixture(t), original = f.extensions.save(undefined, { name: '演示 MCP', transport: 'http', url: 'https://example.invalid/mcp', enabled: true, args: [], headers: { Authorization: 'Bearer fictional-mcp-token' }, env: { TOKEN: 'fictional-env-token' } });
    const item = (await f.mcpList()).items[0];
    assert.equal(item.headersConfigured, true);
    assert.equal(item.project_binding_revision, 0);
    const changed = await f.change('manage_mcp', { scope: 'global', action: 'update', id: original.id, config: { name: '改名的 MCP' }, expected_revision: item.revision });
    assert.equal(changed.server.url, original.url);
    assert.equal(changed.server.headersConfigured, true);
    assert.equal(f.extensions.raw(original.id).headers.Authorization, 'Bearer fictional-mcp-token');
    assert.ok(!JSON.stringify(await f.mcpList()).includes('fictional-'));
    assert.equal(f.extensions.adapters.size, 0);
    await assert.rejects(f.change('manage_mcp', { scope: 'global', action: 'update', id: original.id, config: { headers: { Authorization: 'forbidden' } }, expected_revision: changed.server.revision }), /不支持/);
    await assert.rejects(f.change('manage_mcp', { scope: 'project', action: 'bind', id: original.id, enabled: true, tool_names:['ping'], binding_revision: 0, expected_revision: changed.server.revision }), /先测试/);
    f.store.put('mcpCatalogs', original.id, { serverId: original.id, configurationHash: f.extensions.serverRevision(original.id), hash: digest(['ping']), tools: [{ name: 'ping' }] });
    await f.change('manage_mcp', { scope: 'project', action: 'bind', id: original.id, enabled: true, tool_names: ['ping'], binding_revision: 0, expected_revision: changed.server.revision });
    assert.deepEqual(f.extensions.bindings(f.project.id).bindings[0].ToolNames, ['ping']);
    await f.change('manage_mcp',{scope:'project',action:'bind',id:original.id,enabled:false,binding_revision:1,expected_revision:changed.server.revision});
    await f.change('manage_mcp',{scope:'project',action:'bind',id:original.id,enabled:true,binding_revision:2,expected_revision:changed.server.revision});
    assert.deepEqual(f.extensions.bindings(f.project.id).bindings[0].ToolNames,['ping'],'omitted binding tools cannot widen access');
    await f.change('manage_mcp', { scope: 'global', action: 'delete', id: original.id, expected_revision: changed.server.revision });
    assert.equal((await f.mcpList()).items.length, 0);
    const created = await f.change('manage_mcp', { scope: 'global', action: 'create', config: { name: '新服务', transport: 'http', url: 'https://example.invalid/new' }, expected_revision: (await f.mcpList()).catalog_revision });
    assert.equal(created.connection_tested, false);
});
test('pending or interrupted configuration submissions never replay after restart or uncertain I/O', async (t) => {
    const f = await fixture(t), catalog = await f.resourceList();
    const args = { event_id: f.event.id, part_key: 'interrupted', quote: f.event.payload, entity: 'resource', action: 'create', name: '仅创建一次', kind: 'local', expected_revision: catalog.create_revision };
    const create = f.resources.create.bind(f.resources);
    let called = 0;
    f.resources.create = ((...a) => { called++; create(a[0], a[1]); throw new Error('synthetic post-commit interruption'); });
    await assert.rejects(f.call('manage_resource', args), /未确认/);
    assert.equal(called, 1);
    await assert.rejects(f.call('manage_resource', args), /不会自动重复/);
    assert.equal(called, 1);
    assert.equal(f.store.catalog().resources.filter(r => r.name === '仅创建一次').length, 1);
    assert.equal(f.store.list('pilotConfigMutations')[0].state, 'unknown');
    const reopened = new f.configuration.constructor(f.store, f.security, f.extensions, f.resources, v => v), entries = reopened.entries(f.router, (id, quote) => f.internal.admitted(f.router, id, quote), () => { });
    await assert.rejects(entries.find(e => e.metadata.name === 'manage_resource').handler(args, { abortSignal: new AbortController().signal }), /不会自动重复/);
    assert.equal(called, 1);
});
test('configuration tools obey current permission preferences, stay out of Plan mutations and non-Pilot sessions', async (t) => {
    const f = await fixture(t), entries = f.internal.routerEntries(f.router);
    for (const name of pilotConfigurationToolNames) {
        const entry = entries.find((e) => e.metadata.name === name);
        assert.ok(entry);
        assert.equal(entry.metadata.allowedInPlanMode, name.startsWith('list_'));
    }
    const session = f.store.session(f.router);
    session.options.silentWriteFiles = false;
    session.options.silentMCPCalls = false;
    session.options.silentReadFiles = false;
    f.store.put('sessions', session.id, session);
    for (const name of pilotConfigurationToolNames)
        assert.equal(entries.find((e) => e.metadata.name === name).resolvePermissionCapability({}).needsApproval, true);
    session.options.silentWriteFiles = true;
    session.options.silentMCPCalls = true;
    session.options.silentReadFiles = true;
    f.store.put('sessions', session.id, session);
    for (const name of pilotConfigurationToolNames)
        assert.equal(entries.find((e) => e.metadata.name === name).resolvePermissionCapability({}).needsApproval, false);
    const ordinary = f.store.createSession(f.project.id);
    await assert.rejects(f.configuration.entries(ordinary.id, () => f.event, () => { })[0].handler({}, {}), /仅供/);
});


test('configuration catalogs page large arguments/roots and reject stale pages without connecting',async t=>{
 const f=await fixture(t);
 for(let i=0;i<12;i++)f.extensions.save(undefined,{name:'catalog-'+i,transport:'stdio',command:'node',args:Array(20).fill('x'.repeat(3000)),enabled:false});
 const first=await f.mcpList({limit:50});assert.ok(Buffer.byteLength(JSON.stringify(first))<65536);assert.ok(first.next_offset>0);assert.ok(first.items.every(i=>i.arguments_truncated));
 const next=await f.mcpList({limit:50,offset:first.next_offset,catalog_revision:first.catalog_revision});assert.ok(next.items.length>0);
 f.extensions.save(undefined,{name:'changed',transport:'http',url:'https://example.invalid',enabled:false});
 await assert.rejects(f.mcpList({offset:first.next_offset,catalog_revision:first.catalog_revision}),/配置已变化/);
 assert.equal(f.extensions.adapters.size,0);
 const listed=await f.skillList({entity:'root'});assert.deepEqual(listed.items,[]);assert.equal(listed.roots_revision,digest([]));
});
