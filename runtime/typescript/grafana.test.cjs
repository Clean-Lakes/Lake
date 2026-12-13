const test = require('node:test');
const assert = require('node:assert/strict');
const {createServer} = require('node:http');
const {mkdtemp,mkdir,rm,writeFile} = require('node:fs/promises');
const {DatabaseSync} = require('node:sqlite');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {seedInheritedCatalog} = require('./test-fixtures/inherited-catalog.cjs');
const {enableNativeSpecialistFixture} = require('./test-fixtures/native-specialists.cjs');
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
    if (url.pathname === '/v1/chat/completions' && transport.model) return transport.model(request,response);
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
        {uid:'memory',title:'内存占用高',ruleGroup:'主机',labels:{team:'server'}},
        {uid:'other',title:'内存占用高',ruleGroup:'数据库',labels:{team:'db'}},
        {uid:'recording',title:'记录规则',record:{metric:'sum'}},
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
      case '/grafana/api/alertmanager/grafana/api/v2/alerts': return reply(transport.alerts ?? [{labels:{alertname:'GrafanaActive'}}],transport.alertStatus??200);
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
  assert.equal((await f.api(route)).source.injectionPending,true);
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
  assert.equal((await f.api(route)).source.injectionPending,true);

  const result = (await inject()).source;
  assert.equal(result.injectionPending,undefined);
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
  assert.equal((await f.api(route)).source.injectionPending,undefined);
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

async function waitForDuty(read) {
  const deadline = Date.now() + 10000;
  do {
    const value = await read();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 15));
  } while (Date.now() < deadline);
  assert.fail('Timed out waiting for duty dispatch');
}

async function dutyFixture(t, {model = false} = {}) {
  const f = await fixture(t);
  const {api, app, project} = f;
  const resource = await f.create();
  const hook = await api('/api/resources/'+resource.id+'/grafana-webhook',{method:'POST',data:{},status:201});
  const route = '/api/projects/'+project.id+'/duties';
  const specialist = requestId => app.superagent.createSpecialist(project.id,{
    requestId, name:'专员 '+requestId, duties:'排查主机异常', avatarId:'beaver',
  });
  const role = specialist('ops');
  const calls = [];
  const connection = {ready:true};
  if (model) {
    enableNativeSpecialistFixture(app.superagent);
    f.transport.model = async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const turn = JSON.parse(Buffer.concat(chunks).toString());
      calls.push(turn);
      const tool = (name,args) => ({tool_calls:[{index:0,id:'fixture-'+name,type:'function',
        function:{name,arguments:JSON.stringify(args)}}]});
      const result = name => turn.messages.find(message => message.role === 'tool' && message.tool_call_id === 'fixture-'+name);
      let delta = {content:'本次排查已结束。'};
      if (turn.tools?.some(entry=>entry.function.name==='work_finish') && !result('work_finish') &&
          turn.messages.some(message=>JSON.stringify(message.content).includes('sshObservation'))) {
        delta = tool('work_finish',{summary:'内存使用率 90%，需人工核对。',outcome:'completed'});
      } else if (turn.tools?.some(entry=>entry.function.name==='route_work')) {
        // Pilot can expose read tools too. Handle the follow-up as a question
        // about the original report, not as a new Grafana investigation.
        const content=m=>typeof m.content==='string'?m.content:(m.content??[]).map(part=>part.text??'').join('');
        const input=turn.messages.findLast(m=>m.role==='user'&&content(m).startsWith('[LAKE ADMITTED HUMAN EVENTS'));
        if (input) {
          const [event]=JSON.parse(content(input).split('\n')[1]);
          delta=result('route_work')?{content:'根据原值守报告，内存使用率为 90%。'}:
            tool('route_work',{event_id:event.id,part_key:'explain',action:'respond',quote:event.text,reason:'解释已完成的调查'});
        }
      } else if (turn.tools?.some(entry=>entry.function.name==='query_grafana')) {
        if (!result('list_assets')) delta = tool('list_assets',{});
        else if (!result('query_grafana')) {
          const asset = JSON.parse(result('list_assets').content).assets?.[0];
          if (asset) delta = tool('query_grafana',{asset_ref:asset.asset_ref,configuration_revision:asset.configuration_pin,operation:'alerts'});
        } else if (!result('work_finish')) delta = tool('work_finish',{summary:'已核对 Grafana 的活动告警。',outcome:'completed'});
      }
      response.writeHead(200,{'Content-Type':'text/event-stream'});
      const part = (data,finish_reason) => response.write('data: '+JSON.stringify({id:'fixture',object:'chat.completion.chunk',
        created:1,model:'fixture',choices:[{index:0,delta:data,finish_reason}]})+'\n\n');
      part({role:'assistant',...delta},null);
      part({},delta.tool_calls?'tool_calls':'stop');
      response.end('data: [DONE]\n\n');
    };
    await api('/api/settings/model',{method:'PUT',data:{url:f.endpoint+'/v1/chat/completions',name:'fixture',apiKey:'synthetic-duty-key'}});
    role.roleRevision = app.superagent.setRoleExecution(project.id,role.roleId,{
      expectedRevision:role.roleRevision,execution:{kind:'native'},
    }).revision;
  } else {
    const {registry} = app.agents.external;
    const agent = {...registry.get(project.id,'codex'),enabled:true,revision:1};
    t.mock.method(registry,'get',()=>agent);
    t.mock.method(registry,'probe',()=>({...agent,authenticated:true,ready:connection.ready}));
    t.mock.method(app.agents,'send',async (sessionId,title,options)=>{
      calls.push({sessionId,title,options,input:JSON.parse(options.input)});
    });
  }
  const input = {
    action:'enable',expectedRevision:0,resourceId:resource.id,resourceRevision:resource.configurationRevision,
    roleId:role.roleId,roleRevision:role.roleRevision,sourceRevision:hook.source.revision,
    scope:{kind:'rules',uids:['memory']},instruction:'只读排查主机，列出相关实例和原因。',minutes:15,
  };
  const put = (data,status=200) => api(route,{method:'PUT',data,status});
  const enable = (changes={},status) => put({...input,...changes},status);
  const act = (duty,action,caseId,status) => put({id:duty.id,expectedRevision:duty.revision,action,caseId},status);
  const list = async () => (await api(route)).duties;
  const alert = (changes={}) => ({
    status:'firing',fingerprint:'aabbcc',startsAt:new Date().toISOString(),
    generatorURL:'https://example.invalid/sub/alerting/grafana/memory/view?orgId=1',
    labels:{alertname:'内存占用高',instance:'db-02',team:'server'},annotations:{summary:'EXTERNAL_UNTRUSTED_TEXT'},
    ...changes,
  });
  const deliver = (...alerts) => api(new URL(hook.source.webhookUrl).pathname,{
    method:'POST',token:hook.token,data:{version:'1',status:alerts.some(a=>a.status==='firing')?'firing':'resolved',alerts},
  });
  return {f,route,resource,specialist,role,calls,input,enable,act,list,alert,deliver,connection};
}

test('an interrupted first injection blocks new duties until a confirmed retry with the latest revision',async t=>{
  const {f,enable,list} = await dutyFixture(t);
  const resource = await f.create({...f.settings,token:writeCredential});
  const route = '/api/resources/'+resource.id+'/grafana-webhook';
  const revision = resource.configurationRevision;
  const inject = status=>f.api(route+'/inject',{method:'POST',status,data:{revision}});
  f.transport.loseWriteResponse = true;
  await inject(502);
  const pending = (await f.api(route)).source;
  assert.equal(pending.injectionPending,true);
  const grant = {resourceId:resource.id,resourceRevision:revision,sourceRevision:pending.revision};
  assert.match((await enable(grant,409)).error,/重新接入/);
  assert.deepEqual(await list(),[]);
  const {source} = await inject(200);
  assert.equal(source.injectionPending,undefined);
  assert.ok(source.revision>pending.revision);
  assert.equal(f.points.size,1);
  await enable(grant,409);
  assert.equal((await enable({...grant,sourceRevision:source.revision})).enabled,true);
});

test('an interrupted injection leaves the original manual webhook eligible for duty',async t=>{
  const {f,resource,enable} = await dutyFixture(t);
  const route = '/api/resources/'+resource.id;
  const updated = await f.api(route,{method:'PATCH',data:{settings:{token:writeCredential}}});
  const revision = updated.configurationRevision;
  f.transport.loseWriteResponse = true;
  await f.api(route+'/grafana-webhook/inject',{method:'POST',status:502,data:{revision}});
  const {source} = await f.api(route+'/grafana-webhook');
  assert.equal(source.injectionPending,undefined);
  assert.equal(source.contactPoint,undefined);
  assert.equal((await enable({resourceRevision:revision,sourceRevision:source.revision})).enabled,true);
});

test('local duty requires a confirmed, current, non-overlapping Grafana scope in the project',async t=>{
  const {f,route,resource,specialist,input,enable,list,deliver,alert} = await dutyFixture(t);
  await f.api(route,{token:null,status:401});
  const rules = route+'/rules?resourceId='+resource.id+'&revision='+input.resourceRevision;
  const {rules:items} = await f.api(rules);
  assert.deepEqual(items.map(r=>r.uid).sort(),['memory','other']);
  assert.equal(items.find(r=>r.uid==='memory').labels.team,'server');
  const foreign = await f.api('/api/projects',{method:'POST',data:{name:'Other'}});
  await f.api('/api/projects/'+foreign.id+'/duties',{method:'PUT',data:input,status:404});
  const local = await f.api(f.base,{method:'POST',data:{kind:'local',name:'Other resource'}});
  await enable({resourceId:local.id},404);
  for (const field of ['sourceRevision','resourceRevision','roleRevision']) await enable({[field]:999},409);
  for (const minutes of [0,1.5,1441]) await enable({minutes},400);
  await enable({instruction:' '},400);
  await enable({instruction:'排'.repeat(2001)},400);
  await enable({instruction:'lake_event_'+'a'.repeat(64)},400);
  await enable({scope:{kind:'rules',uids:[]}},409);
  await enable({scope:{kind:'rules',uids:['deleted']}},409);
  await deliver(alert());
  assert.deepEqual(await list(),[]);
  const duty = await enable();
  assert.equal(duty.enabled,true);
  assert.deepEqual(duty.cases,[]);
  await enable({},409);
  const db = specialist('database');
  const second = {roleId:db.roleId,roleRevision:db.roleRevision};
  await enable({...second,scope:{kind:'all'}},409);
  await enable({...second,scope:{kind:'rules',uids:['other']}});
  assert.equal((await list()).length,2);
});

test('duty processes each alert in a grouped webhook, deduplicates across batches and preserves terminal recovery', async t => {
  const {f,resource,calls,input,role,enable,list,alert,deliver} = await dutyFixture(t);
  await enable();
  const first = alert();
  const closed = alert({fingerprint:'closed'});
  await deliver({...closed,status:'resolved'},alert({fingerprint:'other',generatorURL:'https://example.invalid/alerting/grafana/other/view'}),
    alert({fingerprint:''}),alert({startsAt:'invalid'}),alert({startsAt:'2020-01-01T00:00:00Z'}),
    alert({fingerprint:'test',labels:{alertname:'TestAlert'}}),first);
  await deliver(closed,first);
  const assignment = await waitForDuty(()=>calls[0]);
  assert.equal(calls.length,1);
  assert.equal(assignment.input.assignment.roleId,role.roleId);
  assert.deepEqual(assignment.input.assignment.targetResourceIds,[resource.id]);
  assert.equal(assignment.input.assignedDeliverable,input.instruction);
  assert.equal(assignment.input.grafanaAlert.instance,'db-02');
  assert.equal(assignment.options.ignoreMemory,true);
  assert.doesNotMatch(JSON.stringify(assignment),/EXTERNAL_UNTRUSTED_TEXT/);
  const [worker] = f.app.store.list('superWorkers');
  const [duty] = await list();
  const [incident] = duty.cases;
  assert.equal(incident.deliveries,2);
  assert.equal(incident.taskId,worker.taskId);
  assert.equal(incident.notifiedAt,undefined);
  assert.equal(Date.parse(incident.dueAt),Date.parse(first.startsAt)+15*60000);
  const profile = f.app.superagent.profile(worker.sessionId);
  assert.equal(profile.subagents,false);
  assert.ok(profile.allowlist.includes('query_grafana'));
  assert.ok(!profile.allowlist.some(name=>['Bash','Write','Agent','call_mcp_tool','WebFetch','route_work'].includes(name)));
  const tool = name => profile.tools.find(entry=>entry.metadata.name===name);
  const other = await f.create();
  const context = {abortSignal:new AbortController().signal,toolCallId:'duty-catalog'};
  const {assets} = await tool('list_assets').handler({},context);
  assert.deepEqual(assets.map(asset=>asset.asset_ref),[resource.id]);
  await assert.rejects(async()=>tool('query_grafana').handler({
    asset_ref:other.id,configuration_revision:assets[0].configuration_pin,operation:'alerts',
  },context));
  await deliver({...first,status:'resolved'});
  await deliver(first);
  const [updated] = await list();
  assert.equal(updated.cases.length,1);
  assert.ok(updated.cases[0].resolvedAt);
  assert.equal(updated.cases[0].taskId,worker.taskId);
  assert.equal(updated.cases[0].notifiedAt,undefined);
  assert.equal(f.app.store.list('superWorkers').length,1);
  const inbox = await f.api('/api/settings/event-sources/'+resource.id+'/deliveries');
  assert.equal(inbox.deliveries.length,4);
});

test('critical duty alerts notify once, respect acknowledgement, and stop autonomous work on takeover',async t=>{
  const {f,role,enable,calls,act,list,deliver,alert} = await dutyFixture(t);
  await enable({scope:{kind:'label',key:'team',value:'server'}});
  const host = alert();
  const critical = {...host,labels:{...host.labels,severity:'critical'}};
  await deliver(critical,alert({fingerprint:'out',labels:{team:'db',alertname:'内存占用高'}}));
  await waitForDuty(()=>calls.length);
  const current = async () => (await list())[0];
  const duty = await waitForDuty(async()=>{const d=await current();return d.cases[0]?.notifiedAt && d;});
  assert.equal(duty.cases.length,1);
  const [incident] = duty.cases;
  assert.equal(incident.critical,true);
  const notices = () => f.app.store.messages(role.sessionId).filter(m=>m.text?.includes('严重告警'));
  assert.equal(notices().length,1);
  const observed = await act(duty,'observe',incident.id);
  assert.ok(observed.cases[0].acknowledgedAt);
  await deliver(critical);
  assert.equal((await current()).cases[0].notifiedAt,incident.notifiedAt);
  assert.equal(notices().length,1);
  const profile = f.app.superagent.profile(calls[0].sessionId);
  assert.doesNotThrow(()=>profile.validateExecution());
  const taken = await act(observed,'takeover',incident.id);
  assert.ok(taken.cases[0].takenAt);
  assert.throws(()=>profile.validateExecution());
  await deliver(critical);
  assert.equal(f.app.store.list('superWorkers').length,1);
});

test('critical duty notifications survive a model outage without giving unavailable workers an assignment',async t=>{
  const {f,role,calls,connection,enable,deliver,list,alert} = await dutyFixture(t);
  await enable({scope:{kind:'all'}});
  connection.ready = false;
  const urgent = alert({labels:{alertname:'主机失联',severity:'p1'}});
  await deliver(urgent);
  await deliver(urgent);
  const notices = () => f.app.store.messages(role.sessionId).filter(m=>m.text?.includes('严重告警'));
  await waitForDuty(()=>notices().length);
  assert.equal(notices().length,1);
  assert.equal((await list())[0].cases.length,1);
  assert.equal(f.app.store.list('superWorkers').length,0);
  assert.equal(calls.length,0);
});

test('pausing a local duty revokes queued dispatch across restart while retaining incoming receipts',async t=>{
  const {f,resource,enable,act,list,deliver,alert} = await dutyFixture(t);
  const duty = await enable();
  t.mock.method(f.app.superagent,'schedule',()=>{});
  await deliver(alert());
  assert.equal((await list())[0].cases.length,1);
  const paused = await act(duty,'pause');
  assert.equal(paused.enabled,false);
  await f.restart();
  await deliver(alert({fingerprint:'later'}));
  assert.equal((await list())[0].enabled,false);
  assert.equal((await list())[0].cases.length,1);
  assert.equal(f.app.store.list('superWorkers').length,0);
  assert.equal((await f.api('/api/settings/event-sources/'+resource.id+'/deliveries')).deliveries.length,2);
});

test('a changed webhook revokes automatic dispatch without blocking offline pause',async t=>{
  const {f,input,enable,act,list,deliver,alert} = await dutyFixture(t);
  const duty = await enable();
  const scheduler = t.mock.method(f.app.superagent,'schedule',()=>{});
  await deliver(alert());
  assert.equal(f.app.superagent.duties.hasPending(),true);
  await f.api('/api/settings/event-sources/'+input.resourceId,{method:'PATCH',data:{expectedRevision:input.sourceRevision,enabled:false}});
  scheduler.mock.restore();
  f.app.superagent.wakeDuties();
  await waitForDuty(()=>!f.app.superagent.duties.hasPending());
  assert.equal(f.app.store.list('superWorkers').length,0);
  assert.match((await list())[0].blocker,/Webhook|接收/);
  await enable({expectedRevision:duty.revision},409);
  const requests = f.requests.length;
  assert.equal((await act(duty,'pause')).enabled,false);
  assert.equal(f.requests.length,requests);
});

test('archiving and restoring a watched resource never reactivates a duty without confirmation',async t=>{
  const {f,resource,enable,list,alert,deliver} = await dutyFixture(t);
  await enable({scope:{kind:'all'}});
  const {resourceTree} = await f.api('/api/catalog');
  const node = resourceTree.find(item=>item.resourceId===resource.id);
  await f.api('/api/projects/'+f.project.id+'/resource-tree',{method:'POST',data:{operation:'delete',nodeId:node.id}});
  assert.deepEqual(await list(),[]);
  await f.api('/api/navigation-trash',{method:'POST',data:{kind:'resource',id:resource.id}});
  const [paused] = await list();
  assert.equal(paused.enabled,false);
  await deliver(alert());
  assert.equal((await list())[0].cases.length,0);
});

test('local duty runs the SDK against a loopback provider and reads only the delegated Grafana',async t=>{
  const {f,resource,calls,enable,deliver,alert,list} = await dutyFixture(t,{model:true});
  await f.create();
  await enable({scope:{kind:'group',group:'主机'}});
  await deliver(alert());
  const goal = await waitForDuty(()=>f.app.store.list('superGoals').find(item=>item.status==='completed'));
  assert.equal((await list())[0].cases[0].taskId,goal.id);
  const worker = calls.filter(turn=>turn.tools?.some(tool=>tool.function.name==='query_grafana'));
  assert.ok(worker.length>=3);
  const inputs = worker.flatMap(turn=>turn.messages.filter(m=>m.role==='tool'));
  const catalog = JSON.parse(inputs.find(m=>m.tool_call_id==='fixture-list_assets').content);
  assert.deepEqual(catalog.assets.map(asset=>asset.asset_ref),[resource.id]);
  assert.match(inputs.find(m=>m.tool_call_id==='fixture-query_grafana').content,/GrafanaActive/);
  assert.doesNotMatch(JSON.stringify(worker),/EXTERNAL_UNTRUSTED_TEXT/);
  assert.ok(f.requests.every(request=>request.method==='GET'));
});

test('due duty verifies active state without another webhook and never treats failed reads or missing rows as recovery',async t=>{
  const {f,enable,deliver,alert,list,calls}=await dutyFixture(t);
  await enable();
  const original=alert();
  await deliver(original);
  await waitForDuty(()=>calls.length);
  const manager=f.app.superagent.duties;
  const due=Date.parse(original.startsAt)+15*60000;
  const current=async()=>(await list())[0];
  f.transport.alertStatus=503;
  await manager.reconcile(due);
  assert.ok((await current()).checkError);
  f.transport.alertStatus=200;
  f.transport.alerts=[];
  await manager.reconcile(due+60000);
  const missing=(await current()).cases[0];
  assert.equal(missing.resolvedAt,undefined);
  assert.equal(missing.notifiedAt,undefined);
  assert.ok(missing.note);
  f.transport.alerts=[{...original,status:{state:'active',silencedBy:[],inhibitedBy:[]}}];
  await manager.reconcile(due+6*60000);
  const stamp=await waitForDuty(async()=>(await current()).cases[0].notifiedAt);
  assert.equal((await current()).checkError,undefined);
  await manager.reconcile(due+12*60000);
  assert.equal((await current()).cases[0].notifiedAt,stamp);
  assert.equal(calls.length,1);
  await deliver({...original,status:'resolved'});
  assert.ok((await current()).cases[0].resolvedAt);
});

test('a verified Grafana snapshot covers a missing push, but not historical, silenced, or unrelated alerts',async t=>{
  const {f,resource,enable,alert,list,calls,deliver}=await dutyFixture(t);
  const source=f.app.store.require('eventSources',resource.id);
  f.app.store.put('eventSources',resource.id,{...source,contactPoint:{name:'Fixture',receiverBase:f.app.origin}});
  await enable({scope:{kind:'group',group:'主机'}});
  const original=alert();
  const active={...original,status:{state:'active',inhibitedBy:[],silencedBy:[]},receivers:[{name:'Fixture'}]};
  f.transport.alerts=[active,
    {...active,fingerprint:'preexisting',startsAt:'2020-01-01T00:00:00Z'},
    {...active,fingerprint:'other',receivers:[{name:'Other'}]},
    {...active,fingerprint:'silenced',status:{state:'suppressed',silencedBy:['mute']}},
    {...active,fingerprint:'inhibited',status:{state:'active',inhibitedBy:['maintenance']}},
    {...active,fingerprint:'test',labels:{alertname:'TestAlert'}},
    {...active,fingerprint:'unknown',status:{}}];
  const manager=f.app.superagent.duties;
  await manager.reconcile();
  await waitForDuty(()=>calls.length);
  const [d]=await list();
  assert.equal(d.cases.length,1);
  assert.equal(d.cases[0].deliveries,0);
  assert.ok(d.lastCheckedAt);
  await deliver(original);
  assert.equal((await list())[0].cases[0].deliveries,1);
  assert.equal(calls.length,1);
});

test('multiple specialists share one resource read, and a fresh firing after pause can be assigned again',async t=>{
  const {f,enable,alert,list,act,specialist,deliver,calls}=await dutyFixture(t);
  const first=await enable({scope:{kind:'label',key:'team',value:'server'}});
  const peer=specialist('database');
  await enable({roleId:peer.roleId,roleRevision:peer.roleRevision,scope:{kind:'label',key:'team',value:'db'}});
  const before=f.requests.length;
  await f.app.superagent.duties.reconcile();
  assert.equal(f.requests.slice(before).filter(r=>r.path.endsWith('/alerts')).length,1);
  const occurrence=alert();
  await deliver(occurrence);
  await waitForDuty(()=>calls.length);
  const paused=await act(first,'pause');
  await enable({expectedRevision:paused.revision,scope:first.scope});
  await deliver(occurrence);
  const owner=async()=>(await list()).find(d=>d.id===first.id);
  assert.equal((await owner()).cases[0].inactive,true);
  await deliver(alert());
  await waitForDuty(async()=>(await owner()).cases[0]?.taskId);
  assert.equal((await owner()).cases.length,2);
});

test('a severe alert and resolution arriving in one batch notify once without starting a stale worker',async t=>{
  const {f,role,enable,alert,deliver,calls,list}=await dutyFixture(t);
  await enable();
  const urgent=alert({labels:{severity:'critical'}});
  await deliver(urgent,{...urgent,status:'resolved'});
  await waitForDuty(()=>!f.app.superagent.duties.hasPending());
  const [d]=await list();
  assert.equal(d.cases.length,1);
  assert.ok(d.cases[0].resolvedAt);
  assert.ok(d.cases[0].notifiedAt);
  assert.equal(calls.length,0);
  assert.equal(f.app.store.messages(role.sessionId).filter(m=>m.text?.includes('严重告警已恢复')).length,1);
});

test('deleting the owner releases the duty scope and cannot resume its old grant',async t=>{
  const {f,enable,role,specialist,list}=await dutyFixture(t);
  const original=await enable();
  await f.app.superagent.deleteRole(f.project.id,role.roleId,role.roleRevision);
  const removed=(await list()).find(d=>d.id===original.id);
  assert.equal(removed.enabled,false);
  const replacement=specialist('replacement');
  const d=await enable({roleId:replacement.roleId,roleRevision:replacement.roleRevision});
  assert.equal(d.enabled,true);
});

test('revoking automatic read permission stops even a due background snapshot',async t=>{
  const {f,enable,list}=await dutyFixture(t);
  await enable();
  const {routerSessionId}=f.app.store.require('superProjects',f.project.id);
  const session=f.app.store.require('sessions',routerSessionId);
  f.app.store.put('sessions',session.id,{...session,options:{...session.options,silentReadFiles:false}});
  const before=f.requests.length;
  await f.app.superagent.duties.reconcile(Date.now()+300000);
  assert.equal(f.requests.length,before);
  assert.ok((await list())[0].blocker);
});

// A loopback SSH peer accepts only the built-in sampler. No user command,
// credentials or real host are used in the duty integration tests.
async function sshDutyFixture(t, options) {
  const context = await dutyFixture(t, options);
  const {f,route,input} = context;
  const {Server,utils} = require('../../third_party/agent-sdk/node_modules/ssh2');
  const host = {auths:0, commands:[], available:100, invalid:false};
  const clients = new Set();
  let server;
  async function start(port=0) {
    server = new Server({hostKeys:[utils.generateKeyPairSync('ed25519').private]},client=>{
      clients.add(client);
      client.on('error',()=>{});
      client.on('close',()=>clients.delete(client));
      client.on('authentication',auth=>{
        if (auth.method !== 'password') return auth.reject(['password']);
        host.auths++;
        auth.accept();
      });
      client.on('ready',()=>client.on('session',accept=>{
        accept().on('exec',(accept,reject,info)=>{
          host.commands.push(info.command);
          if (!info.command.endsWith(' lake-duty-sample')) return reject();
          const stream = accept();
          stream.on('error',()=>{});
          const output = 'cpu 100 0 0 100 0 0 0 0\ncpu 180 0 0 120 0 0 0 0\nmem 1000 '+host.available+'\nroot 71%\n';
          stream.write(host.invalid ? 'UNTRUSTED_INCOMPLETE\n' : output);
          stream.exit(0);
          stream.end();
        });
      }));
    });
    await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
  }
  async function stop() {
    for (const client of clients) client.end();
    await new Promise(resolve=>server.close(resolve));
  }
  await start();
  t.after(stop);
  const port = server.address().port;
  const rotate = async()=>{await stop();await start(port);};
  const serverResource = await f.api(f.base,{method:'POST',data:{kind:'ssh',name:'测试 Linux 服务器',ssh:{
    host:'127.0.0.1',port,username:'fixture',authMethod:'password',password:'synthetic-test-password',
  }}});
  const resourceId=serverResource.id,revision=serverResource.configurationRevision ?? 1;
  const probe = async(status=200,changes={})=>{
    const result=f.api(route+'/ssh-test',{method:'POST',data:{resourceId,revision,...changes},status});
    if (process.platform==='win32' && status===200 && !host.auths) {
      const {routerSessionId}=f.app.store.require('superProjects',f.project.id);
      const ssh=f.app.superagent.ssh;
      const {id,fingerprint}=await waitForDuty(()=>ssh.prompt(routerSessionId));
      ssh.decide(routerSessionId,{id,fingerprint,accept:true});
    }
    return result;
  };
  const grant = (probeId,changes={},status=200)=>f.api(route,{method:'PUT',status,data:{
    ...input,sourceRevision:undefined,resourceId,resourceRevision:revision,probeId,minutes:1,
    scope:{kind:'ssh',thresholds:{memory:90}},...changes,
  }});
  const startTime=Date.now()+1000;
  const poll = (step)=>f.app.superagent.duties.reconcile(startTime+step*60000);
  return {...context,serverResource,host,rotate,probe,grant,poll};
}

test('SSH duties require a scoped probe, explicit confirmation and the current host policy', async t=>{
  const {f,host,probe,grant,poll,list,serverResource,resource} = await sshDutyFixture(t);
  await grant('missing',{},409);
  await probe(404,{resourceId:resource.id});
  await probe(409,{revision:999});
  await probe(400,{command:'not accepted'});
  assert.equal(host.auths,0);
  const {sample,probeId} = await probe();
  assert.deepEqual([sample.cpu,sample.memory,sample.disk],[80,90,71]);
  assert.equal(sample.peer,undefined);
  assert.deepEqual(await list(),[]);
  for (const thresholds of [{},{disk:0},{cpu:101},{disk:1.5},{memory:'80'},{command:80}])
    await grant(probeId,{scope:{kind:'ssh',thresholds}},400);
  await grant(probeId,{scope:{kind:'all'}},400);
  await grant(probeId);
  await grant(probeId,{expectedRevision:1},409);
  assert.equal(host.auths,1);
  const {routerSessionId}=f.app.store.require('superProjects',f.project.id);
  const session=f.app.store.require('sessions',routerSessionId);
  f.app.store.put('sessions',session.id,{...session,options:{...session.options,silentCommands:false}});
  await probe(403);
  await poll(0);
  assert.match((await list())[0].blocker,/主机检查/);
  assert.equal(host.auths,1);
  f.app.store.put('sessions',session.id,session);
  f.app.store.put('resourceRevisions',serverResource.id,999);
  await poll(1);
  assert.match((await list())[0].blocker,/变化/);
  assert.equal(host.auths,1);
});

test('SSH samples dispatch a single restricted specialist after sustained pressure and recover on a valid reading',async t=>{
  const {f,host,probe,grant,poll,list,serverResource,calls,act} = await sshDutyFixture(t);
  const {probeId}=await probe();
  const d=await grant(probeId);
  assert.equal(d.scope.kind,'ssh');
  assert.equal(d.receiverReady,undefined);
  assert.equal(d.sshPeer,undefined);
  await poll(0);
  await poll(0.5);
  assert.equal(host.commands.length,2);
  assert.equal((await list())[0].cases.length,0);
  host.invalid=true;
  await poll(1);
  assert.ok((await list())[0].checkError);
  host.invalid=false;
  await poll(2);
  assert.equal((await list())[0].cases.length,0);
  await poll(3);
  const call=await waitForDuty(()=>calls[0]);
  assert.equal(call.input.sshObservation.metric,'memory');
  assert.equal(call.input.sshObservation.sample.memory,90);
  assert.equal(call.input.sshObservation.threshold,90);
  assert.equal(call.input.grafanaAlert,undefined);
  assert.deepEqual(call.input.assignment.targetResourceIds,[serverResource.id]);
  assert.equal(call.options.ignoreMemory,true);
  assert.doesNotMatch(JSON.stringify(call),/UNTRUSTED_INCOMPLETE|synthetic-test-password|lake-duty-sample/);
  const [worker]=f.app.store.list('superWorkers');
  const profile=f.app.superagent.profile(worker.sessionId);
  assert.equal(profile.subagents,false);
  // Managed workers register progress in the host and have only these two tools.
  const reportOnly=['work_finish','work_read'];
  assert.deepEqual([...profile.allowlist].sort(),reportOnly);
  assert.deepEqual(profile.tools.map(t=>t.metadata.name).sort(),reportOnly);
  await poll(4);
  assert.equal(calls.length,1);
  const [investigation]=(await list())[0].cases;
  assert.ok(investigation.notifiedAt);
  assert.equal(investigation.taskId,worker.taskId);
  host.invalid=true;
  await poll(5);
  assert.equal((await list())[0].cases[0].resolvedAt,undefined);
  host.invalid=false;
  host.available=400;
  await poll(6);
  const [closed]=(await list())[0].cases;
  assert.ok(closed.resolvedAt);
  assert.equal(closed.taskId,worker.taskId);
  assert.equal(closed.sshSample.memory,60);
  assert.equal(f.app.store.list('superWorkers').length,1);
  await act(d,'pause');
  const count=host.commands.length;
  await poll(7);
  assert.equal(host.commands.length,count);
  assert.equal(f.requests.length,0);
});

test('an SSH duty gives the native specialist measurements without a shell or resource tools',async t=>{
  const {f,probe,grant,poll,calls,list}=await sshDutyFixture(t,{model:true});
  await grant((await probe()).probeId);
  await poll(0);
  await poll(1);
  const goal=await waitForDuty(()=>f.app.store.list('superGoals').find(item=>item.status==='completed'));
  assert.equal((await list())[0].cases[0].taskId,goal.id);
  const worker=calls.find(call=>call.tools?.some(tool=>tool.function.name==='work_finish'));
  assert.ok(worker);
  assert.match(JSON.stringify(worker.messages),/sshObservation/);
  assert.doesNotMatch(JSON.stringify(worker.messages),/synthetic-test-password|lake-duty-sample/);
  for (const tool of worker.tools)
    assert.ok(['work_read','work_begin','work_update','work_finish'].includes(tool.function.name),tool.function.name);
});

test('SSH duty never authenticates to a changed host key or accepts an unobserved gap as persistence',async t=>{
  const {host,probe,grant,poll,list,rotate}=await sshDutyFixture(t);
  await grant((await probe()).probeId);
  await poll(0);
  await poll(9);
  assert.equal((await list())[0].cases.length,0);
  assert.equal(host.auths,3);
  await rotate();
  await poll(10);
  assert.ok((await list())[0].checkError);
  assert.equal(host.auths,3);
  assert.equal((await list())[0].cases.length,0);
});

test('SSH immediate duty respects strict thresholds on first match and resolves at equality',async t=>{
  const {f,role,serverResource,probe,grant,host,poll,list,calls}=await sshDutyFixture(t);
  const {probeId}=await probe();
  const scope={kind:'ssh',thresholds:{memory:90},strict:['memory']};
  await grant(probeId,{scope:{...scope,strict:['cpu']}},400);
  await grant(probeId,{scope:{...scope,thresholds:{memory:100}}},400);
  await grant(probeId,{scope,minutes:0,instruction:'内存超过 90% 就提醒我'});
  await poll(0);
  assert.equal((await list())[0].cases.length,0);
  host.available=90;
  await poll(1);
  const call=await waitForDuty(()=>calls[0]);
  assert.equal(call.input.sshObservation.comparison,'>');
  assert.equal(call.input.sshObservation.sample.memory,91);
  const {routerSessionId}=f.app.store.require('superProjects',f.project.id);
  const notices=id=>f.app.store.messages(id).filter(m=>m.id.startsWith('duty_notice_'));
  const [duty]=await list();
  const [item]=duty.cases;
  const [notice]=notices(role.sessionId);
  assert.deepEqual(notice.dutyCard,{
    dutyId:duty.id,caseId:item.id,kind:'triggered',startsAt:item.startsAt,critical:false,
    roleId:role.roleId,roleName:role.roleName,avatarId:'beaver',execution:{kind:'acp',agent:'codex'},
    resourceName:serverResource.name,title:item.title,sshMetric:'memory',strict:true,
    threshold:90,value:91,observedAt:item.sshSample.observedAt,
  });
  assert.equal(notice.taskReference,undefined);
  assert.equal(notice.dutyNotice,undefined);
  assert.deepEqual(notices(routerSessionId)[0].dutyCard,notice.dutyCard);
  host.available=100;
  await poll(2);
  await waitForDuty(()=>notices(role.sessionId).length===2);
  const [closed]=(await list())[0].cases;
  assert.ok(closed.resolvedAt);
  const [initial,recovery]=notices(role.sessionId);
  assert.deepEqual(initial.dutyCard,notice.dutyCard);
  assert.deepEqual(recovery.dutyCard,{...notice.dutyCard,kind:'recovered',value:90,
    observedAt:closed.sshSample.observedAt,resolvedAt:closed.resolvedAt});
});

// Use real group sessions and current membership revisions, not a receiver
// supplied by an untrusted webhook or a guessed session ID.
async function dutyGroup(f, title, roleIds, projectId=f.project.id) {
  const {sessionId,revision}=await f.api('/api/projects/'+projectId+'/superagent/groups',{
    method:'POST',status:201,data:{title,roleIds,requestId:title},
  });
  return {groupSessionId:sessionId,groupRevision:revision};
}

test('a duty requires a reviewed group in this project containing its owner',async t=>{
  const {f,role,specialist,enable,list}=await dutyFixture(t);
  const own=await dutyGroup(f,'主机值班群',[role.roleId]);
  const outside=await dutyGroup(f,'其他专员群',[specialist('other').roleId]);
  const foreign=await f.api('/api/projects',{method:'POST',data:{name:'另一个项目'}});
  const peer=f.app.superagent.createSpecialist(foreign.id,{
    requestId:'peer',name:'外部专员',duties:'排查主机异常',avatarId:'beaver',
  });
  const other=await dutyGroup(f,'另一项目群',[peer.roleId],foreign.id);
  await enable({groupSessionId:own.groupSessionId},400);
  await enable({groupRevision:own.groupRevision},400);
  await enable({...own,groupSessionId:role.sessionId},409);
  await enable({...own,groupRevision:own.groupRevision+1},409);
  await enable(outside,409);
  await enable(other,409);
  assert.deepEqual(await list(),[]);
  const saved=await enable(own);
  assert.equal(saved.groupSessionId,own.groupSessionId);
  assert.equal(saved.groupRevision,own.groupRevision);
});

test('Grafana group duty deduplicates notices and keeps each case in its original group after rebinding',async t=>{
  const {f,role,resource,enable,deliver,alert,list}=await dutyFixture(t);
  const first=await dutyGroup(f,'原值班群',[role.roleId]);
  const second=await dutyGroup(f,'新值班群',[role.roleId]);
  const {routerSessionId}=f.app.store.require('superProjects',f.project.id);
  const notices=id=>f.app.store.messages(id).filter(m=>m.id.startsWith('duty_notice_'));
  const duty=await enable(first);
  f.app.agents.registerSecret('synthetic-alert-token');
  const urgent=alert({labels:{alertname:'主机失联',severity:'critical',instance:'db-02 synthetic-alert-token',roleName:'冒充专员'}});
  await deliver(urgent);
  await deliver(urgent);
  await waitForDuty(()=>notices(first.groupSessionId).length);
  const [item]=(await list())[0].cases;
  assert.ok(item.taskId);
  assert.equal(item.deliveries,2);
  assert.equal(item.groupSessionId,first.groupSessionId);
  assert.equal(item.groupRevision,first.groupRevision);
  assert.equal(notices(first.groupSessionId).length,1);
  assert.equal(notices(first.groupSessionId)[0].taskReference.taskId,item.taskId);
  const card=notices(first.groupSessionId)[0].dutyCard;
  assert.deepEqual(card,{
    dutyId:duty.id,caseId:item.id,kind:'triggered',startsAt:item.startsAt,critical:true,
    roleId:role.roleId,roleName:role.roleName,avatarId:'beaver',execution:{kind:'acp',agent:'codex'},
    resourceName:resource.name,title:item.title,instance:'db-02 [REDACTED]',
  });
  assert.equal(notices(second.groupSessionId).length,0);
  await deliver({...urgent,status:'resolved'});
  await waitForDuty(()=>notices(first.groupSessionId).length===2);
  assert.ok(notices(first.groupSessionId).every(m=>m.taskReference.taskId===item.taskId));
  assert.deepEqual(notices(first.groupSessionId).map(m=>m.dutyNotice),['triggered','recovered']);
  const resolvedAt=(await list())[0].cases[0].resolvedAt;
  assert.ok(resolvedAt);
  assert.deepEqual(notices(first.groupSessionId)[1].dutyCard,{...card,kind:'recovered',resolvedAt});
  await enable({...second,expectedRevision:duty.revision});
  await deliver(alert({fingerprint:'second',labels:urgent.labels}));
  await waitForDuty(()=>notices(second.groupSessionId).length);
  const {cases}=(await list())[0];
  assert.equal(cases.find(row=>row.id===item.id).groupSessionId,first.groupSessionId);
  assert.equal(cases.find(row=>row.id!==item.id).groupSessionId,second.groupSessionId);
  assert.equal(notices(first.groupSessionId).length,2);
  assert.equal(notices(second.groupSessionId).length,1);
  assert.equal(notices(role.sessionId).length,0);
  assert.equal(notices(routerSessionId).length,0);
});

test('a channel duty report receipt is project scoped, idempotent and persists across a restart', async t => {
  const {f,route,role,enable,alert,deliver,list}=await dutyFixture(t,{model:true});
  await enable();
  await deliver(alert({labels:{severity:'critical'}}));
  const report=await waitForDuty(()=>f.app.store.messages(role.sessionId).find(m=>m.author?.kind==='specialist'));
  const read=route+'/report-read';
  const data={workerId:report.author.workerId,reportId:report.id};
  const workspace=()=>f.api('/api/projects/'+f.project.id+'/superagent');
  const before=await workspace();
  assert.deepEqual(before.workers[0].dutyReport,{messageId:report.id,seen:false});
  const [item]=(await list())[0].cases;
  const foreign=await f.api('/api/projects',{method:'POST',data:{name:'Other'}});
  await f.api(read,{method:'POST',data,token:null,status:401});
  await f.api(read,{method:'POST',data:{workerId:data.workerId},status:400});
  await f.api('/api/projects/'+foreign.id+'/duties/report-read',{method:'POST',data,status:404});
  await f.api(read,{method:'POST',data:{...data,workerId:'other'},status:404});
  await f.api(read,{method:'POST',data:{...data,reportId:'report_stale'},status:409});
  assert.equal((await workspace()).workers[0].dutyReport.seen,false);
  for(let i=0;i<2;i++)assert.deepEqual(await f.api(read,{method:'POST',data}),{ok:true});
  const after=await workspace();
  assert.deepEqual(after.workers[0].dutyReport,{messageId:report.id,seen:true});
  assert.deepEqual(after.workers[0].task,before.workers[0].task);
  assert.deepEqual(after.channels[0].messageRead,before.channels[0].messageRead);
  assert.deepEqual((await list())[0].cases[0],item);
  await f.restart();
  assert.deepEqual((await workspace()).workers[0].dutyReport,{messageId:report.id,seen:true});
});

test('a normal Grafana alert sends an early report to the group only once the alert is confirmed due',async t=>{
  const {f,role,enable,alert,deliver,list}=await dutyFixture(t,{model:true});
  const group=await dutyGroup(f,'告警确认群',[role.roleId]);
  await enable(group);
  const feed='/api/desktop/group-notifications';
  const baseline=await f.api(feed);
  const original=alert();
  await deliver(original);
  const report=await waitForDuty(()=>f.app.store.messages(role.sessionId).find(m=>m.author?.kind==='specialist'));
  const [item]=(await list())[0].cases;
  assert.equal(report.author.taskId,item.taskId);
  const messages=()=>f.app.store.messages(group.groupSessionId);
  assert.deepEqual(messages(),[]);
  const receipt=async()=> (await f.api('/api/projects/'+f.project.id+'/superagent')).workers[0].dutyReport;
  const mark=(reportId,status=200)=>f.api('/api/projects/'+f.project.id+'/duties/report-read',{
    method:'POST',data:{workerId:report.author.workerId,reportId},status,
  });
  assert.equal(await receipt(),undefined);
  await mark(report.id,409);
  const due=Date.parse(item.dueAt);
  f.transport.alerts=[{...original,status:{state:'active',silencedBy:[],inhibitedBy:[]}}];
  await f.app.superagent.duties.reconcile(due);
  await waitForDuty(()=>messages().some(m=>m.id.startsWith('duty_notice_')));
  const [notice,forwarded]=messages();
  assert.equal(notice.taskReference.taskId,item.taskId);
  assert.deepEqual(notice.dutyCard.execution,{kind:'native'});
  assert.equal(notice.dutyCard.roleName,forwarded.author.name);
  assert.equal(forwarded.replyToMessageId,notice.id);
  assert.equal(forwarded.author.taskId,item.taskId);
  assert.equal(forwarded.text,report.text);
  await mark(report.id,409);
  assert.deepEqual(await receipt(),{messageId:forwarded.id,seen:false});
  await mark(forwarded.id);
  assert.deepEqual(await receipt(),{messageId:forwarded.id,seen:true});
  const updates=await f.api(feed+'?after='+baseline.cursor);
  assert.deepEqual(updates.events.map(e=>e.noticeId),[notice.id,notice.id]);
  assert.deepEqual(updates.events.map(e=>[e.sessionId,e.groupTitle,e.kind,e.author]),[
    [group.groupSessionId,'告警确认群','alert',role.roleName],
    [group.groupSessionId,'告警确认群','report',role.roleName],
  ]);
  await f.app.superagent.duties.reconcile(due+6*60000);
  await deliver({...original,status:'resolved'});
  await waitForDuty(()=>messages().some(m=>m.text.includes('告警已恢复')));
  assert.equal(messages().filter(m=>m.author?.kind==='specialist').length,1);
  assert.equal(messages().filter(m=>m.id.startsWith('duty_notice_')).length,2);
  const recovery=await f.api(feed+'?after='+updates.cursor);
  assert.deepEqual(recovery.events.map(e=>e.kind),['recovery']);
  assert.equal(recovery.events[0].noticeId,messages().find(m=>m.dutyNotice==='recovered').id);
});

test('membership changes block queued duty work without falling back to any other conversation',async t=>{
  const {f,role,specialist,enable,deliver,alert,list,calls}=await dutyFixture(t);
  const peer=specialist('second');
  const group=await dutyGroup(f,'值班群',[role.roleId,peer.roleId]);
  await enable(group);
  const scheduler=t.mock.method(f.app.superagent,'schedule',()=>{});
  await deliver(alert({labels:{severity:'critical'}}));
  assert.equal(f.app.superagent.duties.hasPending(),true);
  await f.api('/api/projects/'+f.project.id+'/superagent/groups/'+group.groupSessionId,{
    method:'PATCH',data:{expectedRevision:group.groupRevision,roleIds:[peer.roleId]},
  });
  scheduler.mock.restore();
  f.app.superagent.wakeDuties();
  await waitForDuty(()=>!f.app.superagent.duties.hasPending());
  const [duty]=await list();
  assert.ok(duty.blocker);
  assert.equal(duty.cases[0].notifiedAt,undefined);
  assert.equal(f.app.store.list('messages').filter(m=>m.id.startsWith('duty_notice_')).length,0);
  assert.equal(f.app.store.list('superWorkers').length,0);
  assert.equal(calls.length,0);
});

test('an SSH duty reports to its group and only that group can reference the task for follow-up',async t=>{
  const {f,role,probe,grant,poll,list,calls}=await sshDutyFixture(t,{model:true});
  const group=await dutyGroup(f,'服务器值守群',[role.roleId]);
  const other=await dutyGroup(f,'其他群',[role.roleId]);
  const feed='/api/desktop/group-notifications';
  const {cursor}=await f.api(feed);
  await grant((await probe()).probeId,{...group,minutes:0});
  await poll(0);
  const {routerSessionId}=f.app.store.require('superProjects',f.project.id);
  const reports=id=>f.app.store.messages(id).filter(m=>m.author?.kind==='specialist');
  const report=await waitForDuty(()=>reports(group.groupSessionId)[0]);
  const notice=f.app.store.messages(group.groupSessionId).find(m=>m.dutyNotice==='triggered');
  const updates=await f.api(feed+'?after='+cursor+'&metrics=1');
  assert.deepEqual(updates.events.map(e=>[e.kind,e.author,e.noticeId]),[
    ['alert',role.roleName,notice.id],['report',role.roleName,notice.id],
  ]);
  assert.deepEqual(updates.events[0].metric,{name:'memory',value:notice.dutyCard.value,threshold:90,strict:false});
  const [item]=(await list())[0].cases;
  const {workers}=await f.api('/api/projects/'+f.project.id+'/superagent');
  assert.equal(workers.length,1);
  assert.equal(workers[0].pilotSessionId,group.groupSessionId);
  assert.equal(item.groupSessionId,group.groupSessionId);
  assert.equal(item.groupRevision,group.groupRevision);
  assert.equal(item.taskId,workers[0].task.taskId);
  assert.equal(report.author.taskId,item.taskId);
  assert.equal(reports(role.sessionId)[0].author.taskId,item.taskId);
  assert.deepEqual(workers[0].dutyReport,{messageId:report.id,seen:false});
  assert.equal(reports(group.groupSessionId).length,1);
  const follow=(id,status)=>f.api('/api/sessions/'+id+'/messages',{
    method:'POST',data:{text:'说明本次排查的结论',taskId:item.taskId},status,
  });
  for (const id of [routerSessionId,other.groupSessionId]) {
    assert.equal(reports(id).length,0);
    await follow(id,404);
  }
  const question='刚才的调查发现了什么？';
  await f.api('/api/sessions/'+group.groupSessionId+'/messages',{method:'POST',data:{text:question},status:202});
  const chat=await waitForDuty(()=>calls.find(call=>JSON.stringify(call.messages).includes(question)));
  assert.match(JSON.stringify(chat.messages),/需人工核对/);
  await waitForDuty(()=>f.app.store.messages(group.groupSessionId).find(m=>m.text.includes('根据原值守报告')));
  const message=await follow(group.groupSessionId,202);
  assert.equal(message.taskReference.taskId,item.taskId);
  const event=f.app.store.list('superInputs').find(row=>row.messageId===message.id);
  assert.equal(event.explicitTaskId,item.taskId);
  assert.equal(event.sessionId,group.groupSessionId);
  const turn=await waitForDuty(()=>calls.find(call=>JSON.stringify(call.messages).includes(message.text)));
  const prompt=JSON.stringify(turn.messages);
  assert.ok(prompt.includes(item.taskId));
  assert.match(prompt,/需人工核对/);
  await waitForDuty(()=>f.app.store.messages(group.groupSessionId).filter(m=>m.text.includes('根据原值守报告')).length===2);
  assert.ok((await f.api(feed+'?after='+updates.cursor)).events.every(e=>!e.noticeId));
  assert.equal(f.app.store.list('superWorkers').length,1);
});

test('a pending report cannot reach a group whose reviewed revision changed during execution',async t=>{
  const {f,role,enable,alert,deliver,list}=await dutyFixture(t,{model:true});
  const group=await dutyGroup(f,'延后送达群',[role.roleId]);
  await enable(group);
  const hold=t.mock.method(f.app.superagent,'deliverReports',()=>{});
  await deliver(alert({labels:{severity:'critical'}}));
  await waitForDuty(()=>f.app.store.list('superPendingReports').length);
  await f.api('/api/projects/'+f.project.id+'/superagent/groups/'+group.groupSessionId,{
    method:'PATCH',data:{expectedRevision:group.groupRevision,title:'职责变更后的群'},
  });
  hold.mock.restore();
  f.app.superagent.deliverReports();
  assert.equal(f.app.store.list('superPendingReports').length,0);
  assert.ok((await list())[0].blocker);
  assert.equal((await f.api('/api/projects/'+f.project.id+'/superagent')).workers[0].dutyReport,undefined);
  const {routerSessionId}=f.app.store.require('superProjects',f.project.id);
  for (const id of [group.groupSessionId,routerSessionId])
    assert.equal(f.app.store.messages(id).filter(m=>m.author?.kind==='specialist').length,0);
});
