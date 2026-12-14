const test=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,mkdir,writeFile,readFile,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
process.env.LAKE_TS_IMPORT_ONLY='1';
const {startLakeServer}=require('../../bin/lake-runtime/server.cjs');
const {enableNativeSpecialistFixture} = require('./test-fixtures/native-specialists.cjs');

async function fixture(t){
 const home=await mkdtemp(join(tmpdir(),'lake-channel-http-')),web=join(home,'web');
 await mkdir(web);await writeFile(join(web,'index.html'),'<html>channel transport fixture</html>');
 const app=await startLakeServer({home,data:join(home,'custom data'),port:0,staticRoot:web,codexHome:join(home,'codex')});
 enableNativeSpecialistFixture(app.superagent);
 // These transport/admission tests hold scheduling; the gateway runtime suite
 // separately exercises real Pilot and Worker turns with a model fixture.
 app.superagent.schedule=()=>{};
 t.after(async()=>{await app.close();await rm(home,{recursive:true,force:true});});
 const api=async(path,method='GET',body,expected=200,token=app.token)=>{
  const response=await fetch(app.origin+path,{method,headers:{Authorization:`Bearer ${token}`,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
  const value=await response.json();assert.equal(response.status,expected,JSON.stringify(value));return value;
 };
 const project=await api('/api/projects','POST',{name:'channel project'}),other=await api('/api/projects','POST',{name:'other project'});
 const role={id:'channel-role-a',projectId:project.id,roleKey:'a',name:'检查专员',duties:'检查',revision:1,execution:{kind:'native'}};
 const otherRole={...role,id:'channel-role-b',projectId:other.id};
 for(const row of [role,otherRole])app.store.put('superRoles',row.id,row);
 const connect=async(name,routing)=>{
  const connection=await api('/api/settings/gateway/connections','POST',{name,projectId:project.id,...(routing&&{routing})},201);
  const secrets=JSON.parse(await readFile(join(home,'secrets/mcp-gateway.json'),'utf8'));
  return {...connection,token:secrets.tokens.find(row=>row.id===connection.id).token};
 };
 const message=(clientMessageId='client-message-0001',threadId='thread-1')=>({text:'检查服务健康',threadId,clientMessageId});
 return {home,app,api,project,other,role,otherRole,connect,message};
}

test('connection APIs validate project scope, keep credentials private and report only backend readiness',async t=>{
 const f=await fixture(t),connection=await f.connect('我的 Codex');
 const list=await f.api('/api/settings/gateway/connections');
 assert.equal(list.connections.length,1);assert.equal(list.connections[0].projectId,f.project.id);
 assert.equal(JSON.stringify(list).includes(connection.token),false);assert.equal(list.legacyTokens.length,0);
 assert.ok(list.command.data.endsWith('/custom data'));
 assert.deepEqual(list.projects.map(row=>row.id).sort(),[f.project.id,f.other.id].sort());
 await f.api('/api/settings/gateway/connections','POST',{name:'bad project',projectId:'missing'},404);
 await f.api('/api/settings/gateway/connections','POST',{name:'cross-project role',projectId:f.project.id,routing:{mode:'specialist',roleId:f.otherRole.id}},400);
 await f.api(`/api/settings/gateway/connections/${connection.id}`,'PATCH',{projectId:f.other.id},400);
 await f.api(`/api/settings/gateway/connections/${connection.id}`,'PATCH',{routing:{mode:'specialist',roleId:f.otherRole.id}},400);
 const tested=await f.api(`/api/settings/gateway/connections/${connection.id}/test`,'POST',{});
 assert.equal(tested.ready,true);assert.match(tested.message,/外部客户端/);assert.equal(f.app.store.list('superInputs').length,0);
 const client=await f.api('/api/gateway/connection','GET',undefined,200,connection.token);
 assert.equal(client.connection.projectId,f.project.id);assert.equal(client.ready,true);
 const changed=await f.api(`/api/settings/gateway/connections/${connection.id}`,'PATCH',{name:'新名称',expectedUpdatedAt:connection.updatedAt});
 await f.api(`/api/settings/gateway/connections/${connection.id}`,'PATCH',{enabled:false,expectedUpdatedAt:connection.updatedAt},409);
 await f.api(`/api/settings/gateway/connections/${connection.id}`,'PATCH',{enabled:false,expectedUpdatedAt:changed.updatedAt});
 await f.api('/api/gateway/connection','GET',undefined,403,connection.token);
 const disabled=await f.api(`/api/settings/gateway/connections/${connection.id}/test`,'POST',{});
 assert.equal(disabled.ready,false);
 const orphan=await f.connect('原专员连接',{mode:'specialist',roleId:f.role.id});
 f.app.store.put('superRoles',f.role.id,{...f.role,deletedAt:new Date().toISOString()});
 await f.api(`/api/settings/gateway/connections/${orphan.id}`,'PATCH',{enabled:false,name:'已失效连接'});
 await f.api(`/api/settings/gateway/connections/${orphan.id}`,'PATCH',{enabled:true},400);
});

test('the former HTTP specialist gateway cannot serve or reuse an invitation credential', async t => {
 const f = await fixture(t);
 const routing = {mode:'specialist',roleId:f.role.id};
 const local = await f.connect('本机固定专员',routing);
 const credentials = join(f.home,'secrets/mcp-gateway.json');
 const config = JSON.parse(await readFile(credentials,'utf8'));
 const invitation = {id:'old-invite',token:'fixture-retired-invite',createdAt:local.createdAt};
 const retired = {
  id:'old-http-connection',name:'原 Web 专员',token:'fixture-retired-http-token',createdAt:local.createdAt,
  connection:{projectId:f.project.id,enabled:true,routing,updatedAt:local.updatedAt,resourceGrants:[],invites:[invitation]},
 };
 config.tokens.push(retired);
 await writeFile(credentials,JSON.stringify(config),{mode:0o600});

 const specialistPath = '/api/projects/'+f.project.id+'/superagent/specialists/'+f.role.id+'/mcp';
 const invitationPath = '/api/gateway/invites/'+invitation.token;
 await f.api(specialistPath,'GET',undefined,404);
 await f.api(specialistPath+'/grants','PUT',{resourceGrants:[]},404);
 await f.api(specialistPath+'/invites','POST',{},404);
 await f.api(specialistPath+'/invites/'+invitation.id,'DELETE',undefined,404);
 await f.api(specialistPath+'/disconnect','POST',{},404);
 await f.api(invitationPath,'GET',undefined,404,'');
 await f.api(invitationPath+'/redeem','POST',{},404,'');
 await f.api('/api/gateway/mcp','POST',{jsonrpc:'2.0',id:1,method:'initialize'},404,local.token);
 await f.api('/api/gateway/messages','POST',f.message(),401,retired.token);
 await f.api('/api/settings/gateway/connections/'+retired.id,'PATCH',{enabled:true},404);
 await f.api('/api/settings/gateway/connections/'+local.id,'PATCH',{resourceGrants:[]},400);
 await f.api('/api/settings/gateway/connections','POST',{name:'旧式连接',projectId:f.project.id,routing,resourceGrants:[]},400);

 const list = await f.api('/api/settings/gateway/connections');
 assert.deepEqual(list.connections.map(connection => connection.id),[local.id]);
 const accepted = await f.api('/api/gateway/connection','GET',undefined,200,local.token);
 assert.equal(accepted.connection.routing.roleId,f.role.id);
 assert.equal(f.app.store.list('superInputs').length,0);
});

test('archived projects do not block the channel settings catalog or expose archived specialists',async t=>{
 const f=await fixture(t);
 // Existing channels still project their Codex settings under the owning project.
 f.app.store.put('superRoles',f.otherRole.id,{...f.otherRole,execution:undefined});
 const active=await f.connect('保留的连接');
 const archived=await f.api('/api/settings/gateway/connections','POST',{name:'归档项目的连接',projectId:f.other.id},201);
 const legacy=await f.api('/api/settings/gateway/tokens','POST',{name:'旧客户端'},201);
 const before=await f.api('/api/settings/gateway/connections');
 const archivedSpecialist=before.specialists.find(role=>role.roleId===f.otherRole.id);
 assert.ok(archivedSpecialist?.sessionId);

 await f.api('/api/navigation-delete','POST',{kind:'project',id:f.other.id});
 const catalog=await f.api('/api/settings/gateway/connections');
 assert.deepEqual(catalog.projects.map(project=>project.id),[f.project.id]);
 assert.deepEqual(catalog.specialists.map(role=>role.roleId),[f.role.id]);
 assert.deepEqual(catalog.connections.map(connection=>connection.id),[active.id,archived.id]);
 assert.deepEqual((await f.api('/api/gateway/specialists','GET',undefined,200,legacy.token)).specialists.map(role=>role.roleId),[f.role.id]);
 assert.deepEqual((await f.api('/api/gateway/specialists?projectId='+f.other.id,'GET',undefined,200,legacy.token)).specialists,[]);
 await f.api('/api/settings/gateway/connections/'+archived.id+'/test','POST',{},404);
 assert.equal((await f.api('/api/gateway/connection','GET',undefined,200,active.token)).ready,true);

 await f.api('/api/navigation-trash','POST',{kind:'project',id:f.other.id});
 const restored=await f.api('/api/settings/gateway/connections');
 assert.equal(restored.specialists.find(role=>role.roleId===f.otherRole.id)?.sessionId,archivedSpecialist.sessionId);
 assert.equal((await f.api('/api/settings/gateway/connections/'+archived.id+'/test','POST',{})).ready,true);
});

test('transport confines messages and receipts to their connection and keeps legacy endpoints separate',async t=>{
 const f=await fixture(t),a=await f.connect('A'),b=await f.connect('B'),fixed=await f.connect('固定专员',{mode:'specialist',roleId:f.role.id});
 const legacy=await f.api('/api/settings/gateway/tokens','POST',{name:'legacy'},201);
 const first=await f.api('/api/gateway/messages','POST',f.message(),202,a.token);
 const second=await f.api('/api/gateway/messages','POST',f.message(),202,b.token);
 assert.notEqual(first.instructionId,second.instructionId);
 const replay=await f.api('/api/gateway/messages','POST',f.message(),202,a.token);
 assert.equal(replay.instructionId,first.instructionId);assert.equal(replay.duplicate,true);
 await f.api('/api/gateway/messages','POST',{...f.message(),text:'不同内容'},409,a.token);
 await f.api('/api/gateway/messages','POST',{...f.message('client-message-0002'),projectId:f.other.id},400,a.token);
 const scoped=await f.api('/api/gateway/messages','POST',f.message(),202,fixed.token);
 assert.equal(f.app.store.get('superInputs',scoped.eventId).preferredRoleId,f.role.id);
 assert.equal(f.app.store.get('superInputs',first.eventId).preferredRoleId,undefined);
 await f.api(`/api/gateway/messages/${first.instructionId}`,'GET',undefined,404,b.token);
 await f.api(`/api/gateway/messages/${first.instructionId}`,'GET',undefined,403,legacy.token);
 await f.api(`/api/gateway/instructions/${first.instructionId}`,'GET',undefined,403,legacy.token);
 await f.api('/api/gateway/specialists','GET',undefined,403,a.token);
 await f.api(`/api/gateway/specialists/${f.role.id}/instructions`,'POST',{text:'不能绕过连接'},403,a.token);
 await f.api('/api/gateway/messages','POST',f.message(),403,legacy.token);
 await f.api('/api/settings/gateway/connections','GET',undefined,401,a.token);
 const page=await f.api(`/api/settings/gateway/connections/${a.id}/messages`);
 assert.deepEqual(page.messages.map(row=>row.instructionId),[first.instructionId]);
 assert.equal(page.messages[0].connectionId,a.id);
 await f.api(`/api/settings/gateway/connections/${a.id}/messages?limit=51`,'GET',undefined,400);
 await f.api(`/api/settings/gateway/connections/${a.id}`,'DELETE');
 await f.api(`/api/gateway/messages/${first.instructionId}`,'GET',undefined,401,a.token);
 assert.ok(f.app.store.get('superInputs',first.eventId),'deletion revokes ingress but retains source and task history');
});

test('disabling an admitted connection during async preparation prevents durable message creation',async t=>{
 const f=await fixture(t),connection=await f.connect('race');
 let release,entered;
 const gate=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{entered=resolve;});
 const prepare=f.app.agents.prepareRedaction.bind(f.app.agents);
 f.app.agents.prepareRedaction=async()=>{entered();await gate;return prepare();};
 const send=f.api('/api/gateway/messages','POST',f.message(),403,connection.token);
 await started;
 await f.api(`/api/settings/gateway/connections/${connection.id}`,'PATCH',{enabled:false});
 release();await send;
 assert.equal(f.app.store.list('superInputs').length,0);
 assert.equal(f.app.store.list('superGatewayInstructions').length,0);
});

test('revoking a legacy token during async preparation prevents admission with and without an idempotency key',async t=>{
 const f=await fixture(t),prepare=f.app.agents.prepareRedaction.bind(f.app.agents);
 await f.api('/api/settings/model','PUT',{url:'http://127.0.0.1:1/v1/chat/completions',name:'admission-fixture',apiKey:'synthetic-admission-fixture-key'});
 await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 const instruction=f.app.superagent.gatewayInstruction.bind(f.app.superagent);
 let guardChecks=0;
 f.app.superagent.gatewayInstruction=(roleId,input,guard)=>instruction(roleId,input,()=>{guardChecks++;guard();});
 for(const keyed of [false,true]){
  guardChecks=0;
  const credential=await f.api('/api/settings/gateway/tokens','POST',{name:`legacy-race-${keyed}`},201);
  let release,entered;
  const gate=new Promise(resolve=>{release=resolve;}),started=new Promise(resolve=>{entered=resolve;});
  f.app.agents.prepareRedaction=async()=>{entered();await gate;return prepare();};
  const sending=f.api(`/api/gateway/specialists/${f.role.id}/instructions`,'POST',{text:'检查服务健康',...(keyed&&{clientRequestId:'legacy-message-0001'})},401,credential.token);
  await started;
  assert.equal(guardChecks,1,'initial authorization succeeds before async preparation');
  await f.api(`/api/settings/gateway/tokens/${credential.id}`,'DELETE');
  release();await sending;
  assert.equal(guardChecks,2,'the transaction guard rechecks the revoked token after async preparation');
  assert.equal(f.app.store.list('superInputs').length,0);
  assert.equal(f.app.store.list('superGatewayInstructions').length,0);
 }
});

test('in-flight long polls revalidate disabled, deleted and changed connections before returning data',async t=>{
 const f=await fixture(t);
 for(const [kind,status] of [['disabled',403],['deleted',401],['changed',409]]){
  const connection=await f.connect(kind),receipt=await f.api('/api/gateway/messages','POST',f.message(),202,connection.token);
  let entered;
  const started=new Promise(resolve=>{entered=resolve;});
  const read=f.app.superagent.gatewayMessageStatus.bind(f.app.superagent);
  f.app.superagent.gatewayMessageStatus=(...args)=>{entered();return read(...args);};
  const polling=f.api(`/api/gateway/messages/${receipt.instructionId}?waitSeconds=5`,'GET',undefined,status,connection.token);
  await started;
  if(kind==='deleted')await f.api(`/api/settings/gateway/connections/${connection.id}`,'DELETE');
  else await f.api(`/api/settings/gateway/connections/${connection.id}`,'PATCH',kind==='disabled'?{enabled:false}:{routing:{mode:'specialist',roleId:f.role.id}});
  await polling;
  f.app.superagent.gatewayMessageStatus=read;
 }
});
