import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,realpath,rename,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {recordedCodexContexts} from './acp/codex-history';
import type {ExternalRun} from './acp/types';

test('Codex history recovers the single exact Lake turn and its last request, including an archived rollout',async t=>{
  const home=await realpath(await mkdtemp(join(tmpdir(),'lake-codex-context-')));
  const data=join(home,'data'),codex=join(home,'local-codex');
  const sessions=join(codex,'sessions'),archives=join(codex,'archived_sessions');
  const folder=join(home,'external-agents','profiles','project','codex','state');
  await Promise.all([sessions,archives,folder].map(path=>mkdir(path,{recursive:true})));
  const db=new DatabaseSync(join(folder,'state_5.sqlite'));
  t.after(async()=>{db.close();await rm(home,{recursive:true,force:true});});
  db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY, originator TEXT, cwd TEXT, rollout_path TEXT)');
  const index=db.prepare('INSERT INTO threads VALUES(?,?,?,?)');
  const at=(second:number)=>new Date(Date.UTC(2026,10,29,1,0,second)).toISOString();
  const run=(id:string):ExternalRun & {externalSessionId:string}=>({schemaVersion:1,id,projectId:'project',taskId:`task-${id}`,workerId:`worker-${id}`,
    sessionId:`session-${id}`,contextId:id,externalSessionId:`thread-${id}`,agent:'codex',purpose:'worker',profileRevision:1,
    generation:1,scopeHash:'scope',requestKey:'request',inputHash:'input',state:'completed',dispatchPhase:'answered',
    createdAt:at(10),updatedAt:at(40),events:[],usage:{inputTokens:8000,outputTokens:300}});
  const event=(seconds:number,type:string,fields:object={})=>({timestamp:at(seconds),type:'event_msg',payload:{type,...fields}});
  const start=(seconds:number,turn_id:string)=>event(seconds,'task_started',{turn_id,root_turn_id:turn_id});
  const finish=(seconds:number,turn_id:string)=>event(seconds,'task_complete',{turn_id,root_turn_id:turn_id});
  const usage=(seconds:number,input_tokens:number)=>event(seconds,'token_count',{info:{model_context_window:50000,
    last_token_usage:{input_tokens,output_tokens:225},total_token_usage:{input_tokens:8000,output_tokens:300}}});
  const valid=[start(11,'current'),usage(18,900),usage(25,1200),finish(30,'current')];
  async function add(id:string, events:object[], opts?:{origin?:string;cwd?:string;metaCwd?:string;outside?:boolean;symlink?:boolean}){
    const item=run(id),cwd=join(data,'external-agents','runs',id),name=`rollout-fixture-${item.externalSessionId}.jsonl`;
    const path=join(opts?.outside?home:sessions,name);
    const meta={timestamp:at(1),type:'session_meta',payload:{id:item.externalSessionId,originator:'lake',cwd:opts?.metaCwd??cwd}};
    const body=[meta,...events].map(row=>JSON.stringify(row)).join('\n')+'\n';
    if(opts?.symlink){await writeFile(join(home,name),body);await symlink(join(home,name),path);}
    else await writeFile(path,body);
    index.run(item.externalSessionId,opts?.origin??'lake',opts?.cwd??cwd,path);
    return {item,path};
  }
  const exact=await add('exact',[start(2,'older'),usage(4,11000),finish(5,'older'),...valid,start(42,'next'),usage(43,33333),finish(45,'next')]);
  const archived=await add('archived',valid);
  await rename(archived.path,join(archives,`rollout-fixture-${archived.item.externalSessionId}.jsonl`));
  const invalid=await Promise.all([
    add('foreign',valid,{origin:'other-client'}),add('wrong-directory',valid,{cwd:home}),
    add('wrong-meta',valid,{metaCwd:home}),add('outside',valid,{outside:true}),
    ...(process.platform==='win32'?[]:[add('link',valid,{symlink:true})]),
    add('wrong-turn',[start(11,'current'),usage(18,100),finish(30,'foreign')]),
    add('ambiguous',[...valid,start(31,'additional'),usage(37,3000),finish(38,'additional')]),
    add('incomplete',[start(11,'current'),usage(18,100)]),
  ]);
  const recovered=[];
  for await(const record of recordedCodexContexts(home,data,codex,[exact.item,archived.item,...invalid.map(row=>row.item)],new AbortController().signal))
    recovered.push([record.run.id,record.context]);
  const expected={basis:'input',usedTokens:1200,windowTokens:50000,outputTokens:225,measuredAt:at(25)};
  assert.deepEqual(recovered,[['exact',expected],['archived',expected]]);
});
