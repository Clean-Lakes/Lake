import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parse} from 'smol-toml';
import {CodexLocalSource} from './acp/codex-local';
import {codexStartupArgs} from './acp/codex-profile';
import {ExternalAgentRegistry} from './acp/registry';
import {LakeStore} from './store';
import {DatabaseSync} from 'node:sqlite';
import {resolveCodexRunOrigins} from './acp/run-origin';
import type {ExternalRun} from './acp/types';

test('historical CLI attribution needs the exact project, thread, Lake client and run directory',async t=>{
 const home=await mkdtemp(join(tmpdir(),'lake-cli-origin-')),data=join(home,'data');
 t.after(()=>rm(home,{recursive:true,force:true}));
 const run:ExternalRun={schemaVersion:1,id:'r',projectId:'p',workerId:'w',sessionId:'s',contextId:'context',externalSessionId:'thread',
  agent:'codex',profileRevision:2,generation:1,scopeHash:'scope',requestKey:'request',inputHash:'input',state:'completed',
  dispatchPhase:'answered',createdAt:'2026-11-18',updatedAt:'2026-11-18',events:[],usage:null};
 assert.equal(resolveCodexRunOrigins(home,data,'p',[run])[0],run);
 const folder=join(home,'external-agents','profiles','p','codex','state');
 await mkdir(folder,{recursive:true});
 const db=new DatabaseSync(join(folder,'state_5.sqlite'));
 try{
  db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY, originator TEXT, cwd TEXT)');
  const add=db.prepare('INSERT INTO threads VALUES(?,?,?)'),cwd=join(data,'external-agents','runs','context');
  add.run('thread','lake',cwd);add.run('other-client','other',cwd);add.run('other-cwd','lake',join(data,'elsewhere'));
 }finally{db.close();}
 const inputs=[run,{...run,id:'wrong-client',externalSessionId:'other-client'},{...run,id:'wrong-cwd',externalSessionId:'other-cwd'},
  {...run,id:'foreign',projectId:'another'},{...run,id:'absent',externalSessionId:'missing'},{...run,id:'retired',agent:'runtime-acp' as const}];
 assert.deepEqual(resolveCodexRunOrigins(home,data,'p',inputs).map(r=>r.runtimeKind),['codex-app-server',undefined,undefined,undefined,undefined,undefined]);
 assert.ok(inputs.every(r=>!r.runtimeKind),'reading a snapshot preserves original records');
});

async function fixture(t:{after(fn:()=>Promise<void>):void}){
 const home=await mkdtemp(join(tmpdir(),'lake-codex-local-')),source=join(home,'codex');await mkdir(source);
 const config=join(source,'config.toml'),auth=join(source,'auth.json');
 await writeFile(config,'model = "gpt-6.1-sol"\nmodel_reasoning_effort = "max"\n');
 const token=(sub:string,nonce:string)=>'header.'+Buffer.from(JSON.stringify({sub,nonce})).toString('base64url')+'.signature';
 const login=async(account:string,nonce:string)=>writeFile(auth,JSON.stringify({auth_mode:'chatgpt',tokens:{account_id:'organization',id_token:token(account,nonce),access_token:'synthetic-access-'+nonce,refresh_token:'synthetic-refresh-'+nonce}}));
 await login('account-a','initial');const secrets=new Set<string>(),local=new CodexLocalSource(source,value=>secrets.add(value));
 t.after(()=>rm(home,{recursive:true,force:true}));return {home,source,config,auth,login,secrets,local};
}

test('only an exact workspace discovery timeout retries account/read once before dispatch',async t=>{
 const timeout='workspace routing discovery timed out';
 for(const [scenario,expected,reads] of [
  ['transient',null,2],['persistent',timeout,2],['unauthorized','workspace routing discovery unauthorized (401)',1],
  ['config-timeout',timeout,0],['changed','本机 Codex 配置或账号已变化，请重新连接',1],
  ['changed-during-retry','本机 Codex 配置或账号已变化，请重新连接',2],['logged-out',null,2],
 ] as const)await t.test(scenario,async t=>{
  const f=await fixture(t),engine=join(f.home,'account.cjs');
  await writeFile(engine,`
   const fs=require('node:fs'),path=require('node:path'),scenario=process.argv[2];
   let reads=0;
   require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const {id,method,params}=JSON.parse(line);
    fs.appendFileSync('methods',method+'\\n');
    if(id===undefined)return;
    let result={},error;
    if(method==='config/read'){
     if(scenario==='config-timeout')error='workspace routing discovery timed out';
     else result={config:{model:'fixture'}};
    }else if(method==='account/read'){
     reads++;
     if(params.refreshToken!==false)throw new Error('unexpected credential refresh');
     if(scenario==='changed')fs.writeFileSync(path.join(process.env.CODEX_HOME,'config.toml'),'model="other"');
     if(scenario==='changed-during-retry'&&reads===2)fs.writeFileSync(path.join(process.env.CODEX_HOME,'auth.json'),'{}');
     if(scenario==='unauthorized')error='workspace routing discovery unauthorized (401)';
     else if(reads===1||scenario==='persistent')error='workspace routing discovery timed out';
     else result={requiresOpenaiAuth:true,account:scenario==='logged-out'?null:{type:'chatgpt'}};
    }
    console.log(JSON.stringify(error?{id,error:{code:-32000,message:error}}:{id,result}));
   });
  `);
  const inspection=f.local.inspect(process.execPath,engine,f.home,[scenario],AbortSignal.timeout(10000));
  if(expected)await assert.rejects(inspection,{message:expected});
  else assert.equal((await inspection).authenticated,scenario!=='logged-out');
  assert.deepEqual((await readFile(join(f.home,'methods'),'utf8')).trim().split('\n'),
   ['initialize','initialized','config/read',...Array(reads).fill('account/read')]);
 });
});

test('local source registers secrets in memory and identifies accounts without invalidating token refresh',async t=>{
 const f=await fixture(t),initial=f.local.current();
 await f.login('account-a','refreshed');assert.equal(f.local.current().fingerprint,initial.fingerprint);
 await f.login('account-b','refreshed');assert.notEqual(f.local.current().fingerprint,initial.fingerprint);
 assert.ok(f.secrets.has('synthetic-access-refreshed'));assert.ok(f.secrets.has('synthetic-refresh-refreshed'));
 assert.ok(!JSON.stringify(initial).includes('synthetic-access'));
 const changed=f.local.current();await writeFile(f.config,'model = "gpt-6.1-terra"\n');assert.notEqual(f.local.current().fingerprint,changed.fingerprint);
});

test('provider credentials follow only the selected environment and are never persisted in profiles',async t=>{
 const f=await fixture(t),name='LAKE_CODEX_UNIT_PROVIDER_SECRET';process.env[name]='synthetic-provider-secret';
 t.after(async()=>{delete process.env[name];});
 await writeFile(f.config,'model_provider = "fixture"\n[model_providers.fixture]\nenv_key = "'+name+'"\n');
 const info=f.local.current();assert.equal(info.environment[name],'synthetic-provider-secret');assert.ok(f.secrets.has('synthetic-provider-secret'));
 process.env[name]='synthetic-provider-changed';assert.notEqual(f.local.current().fingerprint,info.fingerprint);
 const store=await LakeStore.open(join(f.home,'lake'),join(f.home,'data'));t.after(async()=>{store.db.close();});
 const project=store.createProject('local source'),registry=new ExternalAgentRegistry(store,{codexHome:f.source,registerSecret:value=>f.secrets.add(value)});
 store.put('acpProfiles',project.id+':codex',{...registry.get(project.id,'codex'),enabled:true});
 assert.ok(!JSON.stringify(store.list('acpProfiles')).includes('synthetic-provider'));
});

for(const schemaVersion of [1,2])test('schema '+schemaVersion+' migration and source changes fence old bindings without rewriting history or copying login',async t=>{
 const f=await fixture(t),store=await LakeStore.open(join(f.home,'lake'),join(f.home,'data'));t.after(async()=>{store.db.close();});
 const project=store.createProject('legacy profile'),key=project.id+':codex';
 store.put('acpProfiles',key,{schemaVersion,id:'codex',projectId:project.id,revision:4,enabled:true,model:'obsolete-model',sourceFingerprint:f.local.current().fingerprint});
 const frozen={execution:{kind:'acp',agent:'codex',revision:4}};store.put('superWorkers','old-worker',frozen);
 const registry=new ExternalAgentRegistry(store,{codexHome:f.source}),profile=registry.get(project.id,'codex');
 assert.equal(profile.schemaVersion,3);assert.equal(profile.runtimeKind,'codex-app-server');assert.equal(profile.revision,5);assert.equal(profile.authentication,'codex-local');assert.equal((profile as any).model,undefined);
 await f.login('account-a','refresh');assert.equal(registry.get(project.id,'codex').revision,5);
 await f.login('account-b','switch');assert.equal(registry.get(project.id,'codex').revision,6);assert.deepEqual(store.get('superWorkers','old-worker'),frozen);
 const before=await readFile(f.auth,'utf8'),managed=await registry.prepareHome(profile);
 await assert.rejects(readFile(join(managed,'auth.json')));await assert.rejects(readFile(join(managed,'config.toml')));assert.equal(await readFile(f.auth,'utf8'),before);
});

test('malformed local configuration gives an actionable blocker without preventing native Lake startup',async t=>{
 const f=await fixture(t),store=await LakeStore.open(join(f.home,'lake'),join(f.home,'data'));t.after(async()=>{store.db.close();});
 const project=store.createProject('invalid config');await writeFile(f.config,'model = [ invalid secret-do-not-echo');
 const registry=new ExternalAgentRegistry(store,{codexHome:f.source});const profile=registry.get(project.id,'codex');store.put('acpProfiles',project.id+':codex',{...profile,enabled:true});
 const status=(await registry.list(project.id))[0];assert.match(status.assignmentBlocker!,/格式无效/);assert.ok(!JSON.stringify(status).includes('secret-do-not-echo'));
});

test('startup overrides disable inherited services with literal IDs and preserve native model choice',()=>{
 const hooks={SessionStart:[{}],state:{fixture:{enabled:true}}};
 const args=codexStartupArgs('/private/lake', ['a.b','a"b'],hooks),config=Object.fromEntries(Array.from({length:args.length/2},(_,i)=>{const override=args[i*2+1],index=override.indexOf('=');return [override.slice(0,index),parse('value = '+override.slice(index+1)).value];}));
 assert.deepEqual(config.mcp_servers,{'a.b':{enabled:false},'a"b':{enabled:false}});assert.deepEqual(config.hooks,{SessionStart:[]});assert.deepEqual(config.notify,[]);
 assert.equal(config.model,undefined);assert.equal(config.model_provider,undefined);assert.equal(config.model_reasoning_effort,undefined);
 assert.equal(config.sqlite_home,'/private/lake/state');
});

test('role model overrides keep local login and max intact and concurrent launch configurations own separate argv arrays',async t=>{
 const f=await fixture(t),store=await LakeStore.open(join(f.home,'lake'),join(f.home,'data'));t.after(async()=>{store.db.close();});
 const project=store.createProject('parallel model launch'),registry=new ExternalAgentRegistry(store,{codexHome:f.source});
 const profile={...registry.get(project.id,'codex'),enabled:true,nodePath:process.execPath};store.put('acpProfiles',project.id+':codex',profile);
 const before=[await readFile(f.config,'utf8'),await readFile(f.auth,'utf8')];
 registry.local.inspect=async(_node,_engine,_directory,overrides)=>{
  const model=overrides.find(value=>value.startsWith('model='));
  return {model:model?parse('value = '+model.slice('model='.length)).value as string:'gpt-6.1-sol',provider:'openai',reasoningEffort:'max',authenticated:true,authMode:'chatgpt',mcpIds:[],hooks:{},environment:f.local.current().environment};
 };
 const signal=new AbortController().signal;
 const [inherited,selected]=await Promise.all([registry.prepareLaunch(profile,signal),registry.prepareLaunch(profile,signal,'provider/alternative')]);
 const original=[...inherited.args];
 assert.notDeepEqual(inherited.args,selected.args);
 assert.ok(inherited.args.includes('model="gpt-6.1-sol"'));
 assert.ok(selected.args.includes('model="provider/alternative"'));
 assert.notEqual(inherited.catalogPath,selected.catalogPath);
 const {models}=JSON.parse(await readFile(selected.catalogPath,'utf8'));
 assert.deepEqual(models.map((model:any)=>[model.slug,model.shell_type,model.tool_mode,model.node_repl_disabled]),[
  ['provider/alternative','disabled','direct',true],
 ]);
 assert.equal(inherited.args.at(-1),'app-server');assert.equal(selected.args.at(-1),'app-server');
 assert.equal(selected.observed.reasoningEffort,'max');assert.equal(selected.observed.authenticated,true);
 await registry.prepareLaunch(profile,signal,'gpt-6.1-sol');assert.deepEqual(inherited.args,original);
 assert.deepEqual([await readFile(f.config,'utf8'),await readFile(f.auth,'utf8')],before);
 await assert.rejects(registry.prepareLaunch(profile,signal,'unsafe\nmodel'),/模型 ID 无效/);
});

test('project Codex selections persist independently and clearing either value restores inheritance',async t=>{
 const f=await fixture(t),store=await LakeStore.open(join(f.home,'lake'),join(f.home,'data'));
 t.after(async()=>{store.db.close();});
 const first=store.createProject('project defaults'),second=store.createProject('local defaults');
 const registry=new ExternalAgentRegistry(store,{codexHome:f.source});
 const before=[await readFile(f.config,'utf8'),await readFile(f.auth,'utf8')];
 registry.local.inspect=async(_node,_engine,_directory,overrides)=>{
  const value=(key:string)=>{
   const match=overrides.find(arg=>arg.startsWith(key+'='));
   return match?parse('value = '+match.slice(key.length+1)).value as string:undefined;
  };
  return {model:value('model')??'gpt-6.1-sol',provider:'openai',reasoningEffort:value('model_reasoning_effort')??'max',
   authenticated:true,authMode:'chatgpt',mcpIds:[],hooks:{},environment:f.local.current().environment};
 };
 const save=(expectedRevision:number,values:Record<string,unknown>)=>registry.save(first.id,'codex',{expectedRevision,enabled:false,...values});
 const signal=new AbortController().signal;
 const profile=await save(0,{modelOverride:'gpt-6.2-astra',reasoningEffortOverride:'high'});
 store.put('acpProbes',first.id+':codex',{revision:1,authentication:'codex-local',ready:true,authenticated:true,
  model:'gpt-6.2-astra',localModel:'gpt-6.1-sol',models:[
   {id:'gpt-6.1-sol',reasoningEfforts:['low','high','max','ultra']},
   {id:'gpt-6.2-astra',reasoningEfforts:['low','high','max']},
   {id:'provider/alternative',reasoningEfforts:['high']},
  ]});
 await assert.rejects(save(0,{modelOverride:null}),/请刷新后重试/);
 await assert.rejects(save(1,{modelOverride:'invalid\nmodel'}),/模型 ID 无效/);
 await assert.rejects(save(1,{reasoningEffortOverride:'ultra'}),/不支持这个思考强度/);
 const newRegistry=new ExternalAgentRegistry(store,{codexHome:f.source});
 const listed=(await newRegistry.list(first.id))[0]!;
 assert.equal(listed.modelOverride,'gpt-6.2-astra');
 assert.equal(listed.reasoningEffortOverride,'high');
 assert.deepEqual(listed.modelOptions,['gpt-6.1-sol','gpt-6.2-astra','provider/alternative']);
 assert.deepEqual(listed.reasoningEffortOptions,['low','high','max']);
 assert.deepEqual(listed.modelEffortOptions?.['provider/alternative'],['high']);
 const [configured,inherited,bound]=await Promise.all([
  registry.prepareConnection(profile,signal),registry.prepareLaunch(registry.get(second.id,'codex'),signal),
  registry.prepareLaunch(profile,signal,'gpt-6.1-sol'),
 ]);
 assert.deepEqual([configured.observed.model,configured.observed.reasoningEffort],['gpt-6.2-astra','high']);
 assert.deepEqual([inherited.observed.model,inherited.observed.reasoningEffort],['gpt-6.1-sol','max']);
 assert.deepEqual([bound.observed.model,bound.observed.reasoningEffort],['gpt-6.1-sol','high']);
 assert.ok(configured.args.includes('model_reasoning_effort="high"')&&!inherited.args.some(arg=>arg.startsWith('model_reasoning_effort=')));
 const followedModel=await save(1,{modelOverride:null});
 assert.equal(followedModel.modelOverride,undefined);
 assert.equal(followedModel.reasoningEffortOverride,'high');
 await f.login('account-b','new');
 const reloaded=registry.get(first.id,'codex');
 assert.equal(reloaded.reasoningEffortOverride,'high');
 const followedBoth=await save(reloaded.revision,{reasoningEffortOverride:null});
 assert.equal(followedBoth.reasoningEffortOverride,undefined);
 assert.equal((await registry.prepareLaunch(followedBoth,signal)).observed.reasoningEffort,'max');
 assert.equal(await readFile(f.config,'utf8'),before[0]);
 await f.login('account-a','initial');
 assert.equal(await readFile(f.auth,'utf8'),before[1]);
});
