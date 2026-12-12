const test = require('node:test');
const assert = require('node:assert/strict');
const {createServer} = require('node:http');
const {mkdtemp,mkdir,rm,writeFile} = require('node:fs/promises');
const {DatabaseSync} = require('node:sqlite');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {seedInheritedCatalog} = require('./test-fixtures/inherited-catalog.cjs');
process.env.LAKE_TS_IMPORT_ONLY = '1';
const {startLakeServer} = require('../../bin/lake-runtime/server.cjs');

const credential = 'synthetic-grafana-service-account';
const writeCredential = 'synthetic-grafana-editor';
const catalog = [{uid:'metrics',name:'Prometheus',type:'prometheus'}, {uid:'logs',name:'Loki',type:'loki'}, {uid:'sql',name:'SQL',type:'postgres'}];
const scope = {start:1720000000000,end:1720003600000};

async function fixture(t, grafanaReceiverBase) {
  const home = await mkdtemp(join(tmpdir(),'grafana-api-'));
  const web = join(home,'static');
  await mkdir(web);
  await writeFile(join(web,'index.html'),'<html>Grafana fixture</html>');
  const requests = [];
  const points = new Map();
  const transport = {loseWriteResponse: false, denyWrite: false, callback: true};
  const upstream = createServer(async (request,response) => {
    const url = new URL(request.url,'http://fixture');
    requests.push({method:request.method,path:url.pathname,query:url.searchParams});
    const reply = (value, status = 200) => {
      response.writeHead(status, {'Content-Type':'application/json'});
      response.end(JSON.stringify(value));
    };
    const bearer = request.headers.authorization?.replace(/^Bearer /,'');
    if (![credential,writeCredential].includes(bearer)) return reply({},401);
    const contactPath = '/grafana/api/v1/provisioning/contact-points';
    if (url.pathname === contactPath || url.pathname.startsWith(contactPath+'/')) {
      if (bearer === credential) return reply({},403);
      if (request.method === 'GET')
        return reply([...points.values()].map(point=>({...point,settings:{...point.settings,authorization_credentials:'[REDACTED]'}})));
      if (transport.denyWrite) return reply({},403);
      const body = [];
      for await (const chunk of request) body.push(chunk);
      const point = JSON.parse(Buffer.concat(body).toString());
      if (request.method === 'POST' && (url.pathname !== contactPath || points.has(point.uid)) ||
          request.method === 'PUT' && (url.pathname !== contactPath+'/'+point.uid || !points.has(point.uid)))
        return reply({},409);
      points.set(point.uid,point);
      if (transport.loseWriteResponse) {
        transport.loseWriteResponse = false;
        return response.destroy();
      }
      return reply({},202);
    }
    switch (url.pathname) {
      case '/grafana/api/v1/provisioning/alert-rules': return reply([
        {uid:'cpu', title:'CPU 高', ruleGroup:'主机'},
        {uid:'duplicate', title:'CPU 高', ruleGroup:'其他'},
        {uid:'recording', title:'记录规则', record:{metric:'total'}},
        {title:'没有稳定标识'},
      ]);
      case '/grafana/api/alertmanager/grafana/config/api/v1/receivers/test': {
        if (!transport.callback) return reply({});
        if (bearer !== writeCredential) return reply({},403);
        const body = [];
        for await (const chunk of request) body.push(chunk);
        const probe = JSON.parse(Buffer.concat(body).toString()).receivers[0].grafana_managed_receiver_configs[0];
        const callback = await fetch(probe.settings.url, {method: 'POST', headers: {
          Authorization: 'Bearer '+probe.secureSettings.authorization_credentials,
        }});
        await callback.body?.cancel();
        return reply({}, callback.ok ? 200 : 400);
      }
      case '/grafana/api/org': return reply({id:1,name:'Lake read test'});
      case '/grafana/api/search': return reply([{uid:'ops',title:'Operations'}]);
      case '/grafana/api/dashboards/uid/ops': return reply({dashboard:{uid:'ops',title:'Operations',panels:[]}});
      case '/grafana/api/datasources': return reply(catalog.map(item=>({...item,url:'http://private-datasource',secureJsonData:{ignored:credential}})));
      case '/grafana/api/prometheus/grafana/api/v1/rules': return reply({status:'success',data:{groups:[]}});
      case '/grafana/api/alertmanager/grafana/api/v2/alerts': return reply([{labels:{alertname:'GrafanaActive'}}]);
      case '/grafana/api/datasources/uid/metrics': return reply(catalog[0]);
      case '/grafana/api/datasources/uid/logs': return reply(catalog[1]);
      case '/grafana/api/datasources/uid/sql': return reply(catalog[2]);
      case '/grafana/api/datasources/proxy/uid/metrics/api/v1/query_range':
        return reply({status:'success',data:{result:[{values:[[1720000000,'7']]}]}});
      case '/grafana/api/datasources/proxy/uid/logs/loki/api/v1/query_range':
        return reply({status:'success',data:{result:[{values:[['1720000000000000000','log with '+credential]]}]}});
      case '/redirect/api/org':
        response.writeHead(302,{Location:'/credential-canary'});
        return response.end();
      default: return reply({},404);
    }
  });
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const endpoint = 'http://127.0.0.1:' + upstream.address().port;
  const options = {home,data:join(home,'data'),staticRoot:web,port:0,grafanaReceiverBase};
  let app = await startLakeServer(options);
  const restart = async () => {
    await app.close();
    app = await startLakeServer(options);
  };
  t.after(async () => {
    await app.close();
    await new Promise(resolve=>upstream.close(resolve));
    await rm(home,{recursive:true,force:true});
  });
  const api = async (route,{method='GET',data,token=app.token,status=200}={}) => {
    const response = await fetch(app.origin+route,{method,headers:{
      ...(token?{Authorization:'Bearer '+token}:{}),
      ...(data===undefined?{}:{'Content-Type':'application/json'}),
    },...(data===undefined?{}:{body:JSON.stringify(data)})});
    assert.equal(response.status,status,method+' '+route);
    return response.json();
  };
  const project = await api('/api/projects',{method:'POST',data:{name:'Grafana operations'}});
  const base = '/api/projects/' + project.id + '/resources';
  const settings = {endpoint:endpoint+'/grafana',token:credential};
  const create = (config=settings) => api(base,{method:'POST',data:{kind:'grafana',name:'Grafana',settings:config}});
  const read = (resource,input,status=200) => api('/api/resources/'+resource.id+'/grafana-read',{
    method:'POST',status,data:{revision:resource.configurationRevision,...input},
  });
  return {api,get app() {return app},home,project,endpoint,requests,settings,base,create,read,points,transport,restart};
}

test('a Grafana resource reads its catalog, alerts and bounded data source observations', async t => {
  const f = await fixture(t);
  const probe = await f.api(f.base+'/test',{method:'POST',data:{kind:'grafana',settings:f.settings}});
  assert.match(probe.message,/仪表盘可读.*数据源可读.*告警规则可读.*活动告警可读/);
  const resource = await f.create();
  assert.ok(resource.settings.credentialRef);
  assert.ok(!JSON.stringify(resource).includes(credential));
  assert.equal((await f.read(resource,{operation:'folders'})).items[0].uid,'ops');
  assert.equal((await f.read(resource,{operation:'dashboards'})).items[0].title,'Operations');
  assert.equal((await f.read(resource,{operation:'dashboard',uid:'ops'})).data.dashboard.title,'Operations');
  assert.deepEqual((await f.read(resource,{operation:'datasources'})).items,catalog);
  assert.equal((await f.read(resource,{operation:'rules'})).data.status,'success');
  assert.equal((await f.read(resource,{operation:'alerts'})).data[0].labels.alertname,'GrafanaActive');
  assert.deepEqual((await f.read(resource,{operation:'metrics',datasourceUid:'metrics',expression:'up',...scope})).data.data.result[0].values,
    [[1720000000,'7']]);
  const logs = await f.read(resource,{operation:'logs',datasourceUid:'logs',expression:'{app="ops"}',...scope});
  assert.equal(logs.data.data.result[0].values[0][1],'log with [REDACTED]');
  assert.ok(f.requests.every(request=>request.method==='GET'));
  const logQuery = f.requests.find(request=>request.path.includes('/loki/api/v1/query_range')).query;
  assert.equal(logQuery.get('limit'),'200');
  assert.equal(logQuery.get('start'),'1720000000000000000');
});

test('Grafana credentials stay bound to the configured address and revisions', async t => {
  const f = await fixture(t);
  await f.api(f.base+'/test',{method:'POST',status:502,data:{kind:'grafana',settings:{...f.settings,endpoint:f.endpoint+'/redirect'}}});
  assert.ok(!f.requests.some(request=>request.path==='/credential-canary'));
  const resource = await f.create();
  const route = '/api/resources/'+resource.id;
  await f.api(route,{method:'PATCH',status:400,data:{settings:{endpoint:f.endpoint+'/redirect'}}});
  await f.api(route+'/grafana-read',{method:'POST',token:null,status:401,data:{operation:'datasources',revision:1}});
  const requested = f.requests.length;
  await f.read(resource,{operation:'datasources',revision:0},409);
  await f.read(resource,{operation:'dashboard',uid:'..'},400);
  await f.read(resource,{operation:'logs',datasourceUid:'logs',expression:'{app="ops"}',start:0,end:Date.now()},400);
  assert.equal(f.requests.length,requested);
  await f.read(resource,{operation:'metrics',datasourceUid:'sql',expression:'up',...scope},400);
  assert.ok(!f.requests.some(request=>request.path.includes('/proxy/uid/sql/')));
});

test('only an authenticated same-origin workbench can reveal the current saved Grafana token', async t => {
  const f = await fixture(t);
  const resource = await f.create();
  const receiverOnly = await f.create({});
  const otherResource = await f.api(f.base, {method:'POST', data:{kind:'local',name:'Other resource'}});
  await f.restart();

  const bootstrap = await fetch(f.app.origin + '/api/bootstrap', {
    headers:{Authorization:'Bearer ' + f.app.token},
  });
  assert.equal(bootstrap.status, 200);
  const cookie = bootstrap.headers.getSetCookie()[0].split(';')[0];
  await bootstrap.body.cancel();
  const headers = {Cookie:cookie, Origin:f.app.origin};
  const version = {revision:resource.configurationRevision};
  const reveal = (input = version, auth = headers, id = resource.id) =>
    fetch(f.app.origin + '/api/resources/' + id + '/grafana-token', {
      method:'POST',
      headers:{...auth, 'Content-Type':'application/json'},
      body:JSON.stringify(input),
    });
  const expectDenied = async (status, response) => {
    assert.equal(response.status, status);
    assert.ok(!(await response.text()).includes(credential));
  };

  await expectDenied(401, await reveal(version, {}));
  await expectDenied(403, await reveal(version, {Authorization:'Bearer ' + f.app.token, Origin:f.app.origin}));
  await expectDenied(403, await reveal(version, {Cookie:cookie}));
  await expectDenied(403, await reveal(version, {...headers, Origin:'https://example.test'}));
  await expectDenied(400, await reveal({}));
  await expectDenied(404, await reveal({revision:otherResource.configurationRevision}, headers, otherResource.id));
  await expectDenied(409, await reveal({revision:receiverOnly.configurationRevision}, headers, receiverOnly.id));

  const current = await reveal();
  assert.equal(current.status, 200);
  assert.equal(current.headers.get('Cache-Control'), 'no-store');
  assert.ok((await current.json()).token === credential);
  const url = '/api/resources/' + resource.id;
  assert.ok(!JSON.stringify(await f.api(url)).includes(credential));

  const rotated = await f.api(url, {method:'PATCH',data:{settings:{token:writeCredential}}});
  await expectDenied(409, await reveal());
  const afterRotation = await reveal({revision:rotated.configurationRevision});
  assert.equal(afterRotation.status, 200);
  assert.ok((await afterRotation.json()).token === writeCredential);
  assert.equal(f.requests.length, 0);
});

test('adding API configuration to an existing Grafana receiver preserves its ingress identity', async t => {
  const f = await fixture(t);
  const original = await f.create({});
  const route = '/api/resources/'+original.id;
  const webhook = await f.api(route+'/grafana-webhook',{method:'POST',data:{},status:201});
  await f.read(original,{operation:'datasources'},409);
  const configured = await f.api(route,{method:'PATCH',data:{settings:f.settings}});
  assert.equal(configured.id,original.id);
  assert.equal((await f.api(route+'/grafana-webhook')).source.webhookUrl,webhook.source.webhookUrl);
  assert.equal((await f.read(configured,{operation:'datasources'})).items.length,3);
  const webhookUrl = new URL(webhook.source.webhookUrl);
  await f.api(webhookUrl.pathname,{method:'POST',token:webhook.token,data:{
    version:'1',status:'firing',alerts:[{status:'firing',labels:{alertname:'KeepsReceiving'}}],
  }});
  assert.equal((await f.api('/api/settings/event-sources/'+original.id+'/deliveries')).deliveries.length,1);
});

test('Grafana reads follow a migrated host-managed catalog only while the exact original authority still matches', async t => {
  const f = await fixture(t), {store,services} = f.app;
  const projectId = f.project.id;
  const {archived,path} = await seedInheritedCatalog(f,['resource.manage','resource.resolve','network.fetch']);
  const policy = archived.data;
  const db = new DatabaseSync(path);
  try {

    const resource = await f.create();
    assert.ok(!policy.ResourceIDs.includes(resource.id));
    const read = () => services.readGrafana(projectId,resource.id,resource.configurationRevision,
      {operation:'dashboards'},undefined,()=>services.security.network(projectId,f.settings.endpoint,resource.id));
    assert.equal((await read()).items[0].uid,'ops');
    assert.deepEqual(store.get('legacyProjectPolicies',projectId),archived);
    assert.throws(()=>services.security.network(projectId,f.endpoint+'/redirect',resource.id),/地址与当前项目配置的 Grafana 资源不匹配/);

    const count = f.requests.length;
    db.prepare("UPDATE security_authority_events SET actor_id='local-user'").run();
    await assert.rejects(read(),{status:403,message:'原项目策略未授权此资源'});
    db.prepare("UPDATE security_authority_events SET actor_id='host'").run();
    db.prepare("UPDATE security_project_policies SET revision=2, data=?")
      .run(JSON.stringify({...policy,Revision:2}));
    await assert.rejects(read(),{status:403,message:'原项目策略未授权此资源'});
    assert.equal(f.requests.length,count,'a stale or manually managed policy cannot dispatch a read');
  } finally {
    db.close();
  }
});

test('automatic Grafana injection verifies a dedicated receiver and restores its exact address after restart', async t => {
  const f = await fixture(t);
  const resource = await f.create({...f.settings,token:writeCredential});
  const route = '/api/resources/'+resource.id+'/grafana-webhook';
  const inject = (status=200) => f.api(route+'/inject',{method:'POST',status,data:{revision:resource.configurationRevision}});
  f.transport.callback = false;
  assert.match((await inject(409)).error,/测试通知未到达/);
  assert.equal((await f.api(route)).source,null);
  assert.equal(f.points.size,0);

  f.transport.callback = true;
  f.transport.loseWriteResponse = true;
  await inject(502);
  const point = [...f.points.values()][0];
  const published = new URL(point.settings.url);
  assert.equal(published.hostname,'127.0.0.1');
  assert.notEqual(published.port,new URL(f.app.origin).port);
  assert.equal(published.pathname,'/api/ingress/v1/grafana/'+resource.id);
  assert.equal((await f.api(route)).source.contactPoint,undefined);
  const deliver = async token => fetch(published, {method:'POST',headers:{
    Authorization:'Bearer '+token,'Content-Type':'application/json',
  },body:JSON.stringify({version:'1',status:'resolved',alerts:[{status:'resolved'}]})});

  await f.restart();
  const unrelatedApi = await fetch(published.origin+'/api/bootstrap',{headers:{Authorization:'Bearer '+f.app.token}});
  assert.equal(unrelatedApi.status,404);
  await unrelatedApi.body?.cancel();
  const unauthorized = await deliver('not-a-webhook-credential');
  assert.equal(unauthorized.status,401);
  await unauthorized.body?.cancel();
  const afterLostResponse = await deliver(point.settings.authorization_credentials);
  assert.equal(afterLostResponse.status,200);
  assert.ok((await afterLostResponse.json()).id);

  const result = (await inject()).source;
  assert.equal(result.contactPoint.uid,point.uid);
  assert.equal(result.contactPoint.receiverBase,published.origin);
  assert.equal(result.contactPoint.localReceiver,true);
  assert.equal(result.localReceiverReady,true);
  await f.restart();
  assert.equal((await f.api(route)).source.localReceiverReady,true);
  const afterRestart = await deliver(point.settings.authorization_credentials);
  assert.equal(afterRestart.status,200);
  assert.ok((await afterRestart.json()).id);
  const inbox = await f.api('/api/settings/event-sources/'+resource.id+'/deliveries');
  assert.deepEqual(inbox.deliveries.map(delivery=>delivery.status),['resolved','resolved']);
  assert.equal(f.points.size,1);
});

test('one-click Grafana injection uses the saved connection, survives a lost reply and preserves the inbox', async t => {
  const receiverBase = 'https://lake.example.com/inbound';
  const f = await fixture(t,receiverBase+'/');
  const resource = await f.create();
  const resourceRoute = '/api/resources/'+resource.id;
  const route = resourceRoute+'/grafana-webhook';
  const manual = await f.api(route,{method:'POST',data:{},status:201});
  const ingress = new URL(manual.source.webhookUrl).pathname;
  const delivery = token => f.api(ingress,{method:'POST',token,data:{
    version:'1',status:'firing',alerts:[{status:'firing',labels:{alertname:'FixtureInjected'}}],
  }});
  await delivery(manual.token);
  const inject = (data,status=200) => f.api(route+'/inject',{method:'POST',data, status});
  const reader = {revision:resource.configurationRevision};
  await inject({...reader,token:writeCredential},400);
  await inject({...reader,receiverBase:'https://wrong.example.com'},400);
  assert.match((await inject(reader,403)).error,/缺少接入点读取权限/);
  const configured = await f.api(resourceRoute,{method:'PATCH',data:{settings:{token:writeCredential}}});
  const config = {revision:configured.configurationRevision};
  await inject(reader,409);
  f.transport.denyWrite = true;
  assert.match((await inject(config,403)).error,/缺少接入点写入权限/);
  f.transport.denyWrite = false;
  assert.equal(f.points.size,0);
  f.transport.loseWriteResponse = true;
  await inject(config,502);
  assert.equal(f.points.size,1);
  assert.equal((await f.api(route)).source.contactPoint,undefined);
  const first = [...f.points.values()][0];
  assert.match(first.name,/^Lake · Grafana · [a-f0-9]{8}$/);
  await delivery(first.settings.authorization_credentials);
  const renamed = await f.api(resourceRoute,{method:'PATCH',data:{name:'Renamed Lake resource'}});
  const updated = {revision:renamed.configurationRevision};
  const result = await inject(updated);
  assert.equal(result.source.contactPoint.uid,first.uid);
  const repeated = await inject(updated);
  const latest = f.points.get(first.uid);
  assert.equal(repeated.source.contactPoint.receiverBase,receiverBase);
  assert.equal(latest.settings.url,receiverBase+ingress);
  assert.equal(latest.settings.httpMethod,'POST');
  assert.equal(latest.settings.authorization_scheme,'Bearer');
  assert.equal(latest.settings.authorization_credentials,first.settings.authorization_credentials);
  assert.ok(!JSON.stringify(repeated).includes(writeCredential));
  assert.ok(!JSON.stringify(repeated).includes(first.settings.authorization_credentials));
  assert.equal(f.points.size,1);
  await delivery(manual.token);
  assert.equal((await f.api('/api/settings/event-sources/'+resource.id+'/deliveries')).deliveries.length,3);
  assert.equal(f.points.get(first.uid).name,first.name);
});

async function eventFlowFixture(t) {
  const f = await fixture(t);
  const {project, api, app} = f;
  const resource = await f.create();
  const route = '/api/projects/'+project.id+'/event-flows';
  const webhook = await api('/api/resources/'+resource.id+'/grafana-webhook',{method:'POST',data:{},status:201});
  const {registry} = app.agents.external;
  const agent = {...registry.get(project.id,'codex'),enabled:true,revision:1};
  t.mock.method(registry,'get',()=>agent);
  t.mock.method(registry,'probe',()=>({...agent,authenticated:true,ready:true}));
  const assignments = [];
  t.mock.method(app.agents,'send',async (sessionId, title, options) => {
    assignments.push({sessionId,title,options,input:JSON.parse(options.input)});
  });
  const specialist = requestId => app.superagent.createSpecialist(project.id,{
    requestId,name:'专员 '+requestId,duties:'分析告警',avatarId:'beaver',
  });
  const role = specialist('monitoring');
  const input = {
    action:'enable',expectedRevision:0,resourceId:resource.id,resourceRevision:resource.configurationRevision,
    sourceRevision:webhook.source.revision,roleId:role.roleId,roleRevision:role.roleRevision,
    ruleUid:'cpu',instruction:'检查告警前后 15 分钟的 CPU 用量，指出异常实例。',
  };
  const update = (changes={},status=200) => api(route,{method:'PUT',data:{...input,...changes},status});
  const list = async () => (await api(route)).flows;
  const runs = (query={},options={}) => api(route+'/runs?'+new URLSearchParams({
    resourceId:resource.id, ruleUid:input.ruleUid, ...query,
  }),options);
  const notify = (changes={},status=200) => api(new URL(webhook.source.webhookUrl).pathname,{
    method:'POST',token:webhook.token,status,data:{version:'1',status:changes.status ?? 'firing',alerts:[{
      status:'firing',fingerprint:'aabbaabb',startsAt:'2026-01-01T08:00:00+08:00',
      generatorURL:'https://grafana.invalid/sub/alerting/grafana/cpu/view?orgId=1',
      labels:{alertname:'CPU 高'},annotations:{summary:'EXTERNAL_UNTRUSTED_TEXT'},...changes,
    }]},
  });
  return {f,resource,specialist,role,agent,input,assignments,notify,update,list,runs};
}

test('trigger history pages actual occurrences, retains order on recovery and isolates flows and projects', async t => {
  const {f,resource,notify,update,runs} = await eventFlowFixture(t);
  const enabled = await update();
  await update({ruleUid:'duplicate'});
  const foreign = await f.api('/api/projects',{method:'POST',data:{name:'Other'}});
  await f.api('/api/projects/'+foreign.id+'/event-flows/runs?resourceId='+resource.id+'&ruleUid=cpu',{status:404});
  await runs({ruleUid:'missing'},{status:404});
  await runs({resourceId:(await f.create()).id},{status:404});
  await runs({}, {method:'PUT',data:{},status:405});
  await runs({}, {token:'',status:401});
  for (const limit of [0,51,1.5]) await runs({limit},{status:400});
  t.mock.method(f.app.superagent,'schedule',()=>{});
  await notify({status:'resolved',fingerprint:'closed-first'});
  await notify({fingerprint:'closed-first'});
  await notify({generatorURL:''});
  assert.deepEqual(await runs(),{runs:[]});
  await notify({fingerprint:'first'});
  await notify({fingerprint:'first'});
  await notify({fingerprint:'second'});
  await notify({generatorURL:'https://example.invalid/alerting/duplicate/view'});
  const head = await runs({limit:1});
  assert.equal(head.runs.length,1);
  assert.equal(head.runs[0].fingerprint,'second');
  assert.equal(head.runs[0].taskId,undefined);
  assert.equal(head.nextCursor,head.runs[0].id);
  await runs({cursor:head.nextCursor,ruleUid:'duplicate'},{status:400});
  await runs({cursor:'bad'},{status:400});
  await notify({fingerprint:'third'});
  const recovery = await notify({status:'resolved',fingerprint:'first'});
  await notify({status:'resolved',fingerprint:'first'});
  const tail = await runs({limit:1,cursor:head.nextCursor});
  assert.equal(tail.nextCursor,undefined);
  assert.equal(tail.runs.length,1);
  assert.equal(tail.runs[0].resolved,true);
  assert.equal(tail.runs[0].fingerprint,'first');
  assert.equal(tail.runs[0].resolvedAt,recovery.receivedAt);
  assert.equal(tail.runs[0].startsAt,'2026-01-01T00:00:00.000Z');
  await update({action:'pause',expectedRevision:enabled.revision});
  await notify({fingerprint:'after-pause'});
  const count = f.requests.length;
  const page = await runs();
  assert.equal(f.requests.length,count);
  assert.deepEqual(page.runs.map(run=>run.fingerprint),['third','second','first']);
  assert.doesNotMatch(JSON.stringify(page),/EXTERNAL_UNTRUSTED_TEXT|generatorURL|deliveryId|flowId|instruction|payload/);
  assert.equal((await runs({ruleUid:'duplicate'})).runs.length,1);
});

test('Grafana event flow drafts are per specialist, scoped and inactive until explicitly enabled', async t => {
  const {f,resource,specialist,role,input,update,list,notify} = await eventFlowFixture(t);
  const rules = await f.read(resource,{operation:'event-rules'});
  assert.deepEqual(rules.items.map(item => item.uid),['cpu','duplicate']);
  const second = specialist('network');
  await update({roleRevision:9999},409);
  await update({instruction:' '},400);
  await update({instruction:'x'.repeat(2001)},400);
  await update({ruleUid:'not-found'},409);
  await update({resourceRevision:9999},409);
  const foreign = await f.api('/api/projects',{method:'POST',data:{name:'Other'}});
  await f.api('/api/projects/'+foreign.id+'/event-flows',{method:'PUT',data:input,status:404});
  assert.deepEqual(await list(),[]);
  const one = await update({action:'save'});
  assert.equal(one.enabled,false);
  await update({},409);
  const two = await update({action:'save',expectedRevision:one.revision,roleId:second.roleId,
    roleRevision:second.roleRevision,instruction:'检查流量'});
  assert.deepEqual(two.instructions,{[role.roleId]:input.instruction,[second.roleId]:'检查流量'});
  await notify();
  assert.equal(f.app.store.list('grafanaFlowIncidents').length,0);
  assert.deepEqual(await list(),[two]);
  await f.restart();
  assert.deepEqual(await list(),[two]);
});

test('event flow names survive edits, pause, and restart without changing rule identity', async t => {
  const {f,update,list} = await eventFlowFixture(t);
  await update({name:'x'.repeat(81)},400);
  await update({name:'line\nbreak'},400);
  await update({name:'lake_event_' + 'b'.repeat(64)},400);
  const draft = await update({action:'save',name:'  主机排查  '});
  assert.equal(draft.name,'主机排查');
  assert.equal(draft.paused,undefined);
  await update({action:'save',name:'不能覆盖'},409);
  const other = await update({action:'save',ruleUid:'duplicate'});
  assert.equal(other.name,undefined);
  assert.equal((await list()).length,2);
  const renamed = await update({action:'save',expectedRevision:draft.revision,name:'检查主机'});
  const active = await update({expectedRevision:renamed.revision});
  assert.equal(active.name,'检查主机');
  const paused = await update({action:'pause',expectedRevision:active.revision});
  assert.equal(paused.paused,true);
  assert.equal(paused.enabled,false);
  await f.restart();
  assert.deepEqual((await list()).find(flow=>flow.ruleUid===paused.ruleUid),paused);
  const reset = await update({action:'save',expectedRevision:paused.revision,name:''});
  assert.equal(reset.name,undefined);
  assert.equal(reset.paused,undefined);
  assert.equal(reset.ruleTitle,draft.ruleTitle);
});

test('one bound Grafana occurrence dispatches one scoped specialist task and recovery stays on that task', async t => {
  const {f,resource,role,input,update,list,assignments,notify,runs} = await eventFlowFixture(t);
  const enabled = await update();
  assert.equal(enabled.enabled,true);
  await notify({generatorURL:'https://example.invalid/alerting/duplicate/view'});
  await notify({generatorURL:''});
  await notify({fingerprint:''});
  await notify({startsAt:'invalid'});
  await notify({fingerprint:'late',status:'resolved'});
  await notify({fingerprint:'late'});
  assert.equal(f.app.store.list('grafanaFlowPending').length,0);
  assert.equal(f.app.store.list('superWorkers').length,0);
  await notify();
  await notify({startsAt:'2026-01-01T00:00:00Z'});
  for (let i=0; !assignments.length && i<100; i++) await new Promise(resolve=>setTimeout(resolve,10));
  const [worker] = f.app.store.list('superWorkers');
  assert.equal(assignments.length,1,JSON.stringify((await list())[0].lastRun));
  const assignment = assignments[0];
  assert.deepEqual(assignment.input.assignment.targetResourceIds,[resource.id]);
  assert.equal(assignment.input.assignment.roleId,role.roleId);
  assert.equal(assignment.input.assignedDeliverable,input.instruction);
  assert.equal(assignment.input.grafanaAlert.ruleUid,'cpu');
  assert.equal(assignment.input.grafanaAlert.status,'firing');
  assert.equal(assignment.options.ignoreMemory,true);
  assert.doesNotMatch(JSON.stringify(assignment),/EXTERNAL_UNTRUSTED_TEXT/);
  const profile = f.app.superagent.profile(worker.sessionId);
  assert.equal(profile.subagents,false);
  assert.ok(profile.allowlist.includes('query_grafana'));
  assert.ok(profile.allowlist.includes('list_assets'));
  assert.ok(!profile.allowlist.some(tool=>['Bash','Write','call_mcp_tool','WebFetch'].includes(tool)));
  const tool = name => profile.tools.find(entry => entry.metadata.name === name);
  const other = await f.create();
  const context = {abortSignal:new AbortController().signal,toolCallId:'event-read'};
  const {assets} = await tool('list_assets').handler({},context);
  assert.deepEqual(assets.map(asset=>asset.asset_ref),[resource.id]);
  const query = {asset_ref:resource.id,configuration_revision:assets[0].configuration_pin,operation:'alerts'};
  assert.equal((await tool('query_grafana').handler(query,context)).data[0].labels.alertname,'GrafanaActive');
  await assert.rejects(async()=>tool('query_grafana').handler({...query,asset_ref:other.id},context));
  await notify({status:'resolved'});
  await notify({status:'resolved'});
  await notify();
  const [binding] = await list();
  assert.equal(binding.lastRun.taskId,worker.taskId);
  assert.equal(binding.lastRun.resolved,true);
  const history = await runs();
  assert.equal(history.runs.length,1);
  assert.equal(history.runs[0].taskId,worker.taskId);
  assert.equal(history.runs[0].resolved,true);
  assert.ok(history.runs[0].resolvedAt);
  assert.equal(f.app.store.list('superWorkers').length,1);
  assert.equal(f.app.store.list('superInputs').filter(i=>i.grafanaAlert?.status==='resolved').length,1);
  await update({action:'save',expectedRevision:enabled.revision},409);
  await update({action:'pause',expectedRevision:enabled.revision});
  assert.throws(()=>profile.validateExecution(),/暂停|失效/);
  await notify({fingerprint:'after-pause'});
  assert.equal(f.app.store.list('superWorkers').length,1);
});

test('disabled Grafana webhook revokes the binding and an offline rule can still be paused',async t=>{
  const {f,resource,input,update,list,notify} = await eventFlowFixture(t);
  const enabled = await update();
  await f.api('/api/settings/event-sources/'+resource.id,{method:'PATCH',data:{expectedRevision:input.sourceRevision,enabled:false}});
  await notify({},403);
  assert.match((await list())[0].blocker,/Webhook/);
  await update({expectedRevision:enabled.revision},409);
  const count = f.requests.length;
  const paused = await update({action:'pause',expectedRevision:enabled.revision});
  assert.equal(paused.enabled,false);
  assert.equal(f.requests.length,count);
});

test('changed specialist configuration cannot silently take over unattended tasks',async t=>{
  const {f,agent,notify,update,list,assignments} = await eventFlowFixture(t);
  await update();
  agent.revision++;
  await notify();
  for (let i=0; f.app.superagent.eventFlows.hasPending() && i<100; i++) await new Promise(resolve=>setTimeout(resolve,10));
  const [binding] = await list();
  assert.match(binding.blocker,/执行配置已变更/);
  assert.match(binding.lastRun.error,/执行配置已变更/);
  assert.equal(assignments.length,0);
  assert.equal(f.app.store.list('superWorkers').length,0);
});

test('restoring an archived Grafana resource preserves drafts without restoring execution',async t=>{
  const {f,resource,input,notify,update,list,runs} = await eventFlowFixture(t);
  await update();
  const {resourceTree} = await f.api('/api/catalog');
  const node = resourceTree.find(item=>item.resourceId===resource.id);
  await f.api('/api/projects/'+f.project.id+'/resource-tree',{method:'POST',data:{operation:'delete',nodeId:node.id}});
  assert.deepEqual(await list(),[]);
  await runs({},{status:404});
  await f.api('/api/navigation-trash',{method:'POST',data:{kind:'resource',id:resource.id}});
  const [binding] = await list();
  assert.equal(binding.enabled,false);
  assert.equal(binding.instructions[input.roleId],input.instruction);
  await notify();
  assert.equal(f.app.store.list('grafanaFlowIncidents').length,0);
});

test('a paused binding cannot dispatch a committed receipt waiting across a restart',async t=>{
  const {f,notify,update,list,runs} = await eventFlowFixture(t);
  const enabled = await update();
  // Simulate a shutdown after the inbox commit but before the scheduler tick.
  t.mock.method(f.app.superagent,'schedule',()=>{});
  await notify();
  assert.equal(f.app.superagent.eventFlows.hasPending(),true);
  await update({action:'pause',expectedRevision:enabled.revision});
  await f.restart();
  for (let i=0; f.app.superagent.eventFlows.hasPending() && i<100; i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.match((await list())[0].lastRun.error,/已暂停/);
  assert.match((await runs()).runs[0].error,/已暂停/);
  assert.equal(f.app.store.list('superWorkers').length,0);
  assert.equal(f.app.superagent.eventFlows.hasPending(),false);
});
