import {constants} from 'node:fs';
import {open,realpath} from 'node:fs/promises';
import {basename,isAbsolute,join,relative} from 'node:path';
import {createInterface} from 'node:readline';
import type {WorkerContextUsage} from '../../../web-agent/shared/external-agents';
import {contextMeasurement} from '../context-usage';
import {readCodexRunIndex} from './run-origin';
import type {ExternalRun} from './types';

function inside(root:string,path:string){
  const entry=relative(root,path);
  return !!entry&&!isAbsolute(entry)&&entry!=='..'&&!entry.startsWith('../')&&!entry.startsWith('..\\');
}

async function readRolloutContext(file:string,run:ExternalRun,cwd:string,signal:AbortSignal):Promise<WorkerContextUsage|undefined>{
  const started=Date.parse(run.createdAt),ended=Date.parse(run.updatedAt);
  if(!Number.isFinite(started)||!Number.isFinite(ended)||ended<started)return;
  if(await realpath(file)!==file)return;
  const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const info=await handle.stat();
    if(!info.isFile()||!info.size)return;
    // Read a fixed snapshot while the provider may still be appending to the thread.
    const stream=handle.createReadStream({encoding:'utf8',end:info.size-1,autoClose:false,signal});
    const lines=createInterface({input:stream,crlfDelay:Infinity});
    try{
      let verified=false,turnId:string|undefined,finished=false;
      let measurement:WorkerContextUsage|undefined;
      for await(const line of lines){
        if(!line.trim())continue;
        if(verified&&!line.includes('"event_msg"'))continue;
        const entry=JSON.parse(line),payload=entry?.payload;
        if(!verified){
          if(entry?.type!=='session_meta'||payload?.id!==run.externalSessionId||payload.originator!=='lake'||payload.cwd!==cwd)return;
          verified=true;
          continue;
        }
        if(entry.type!=='event_msg')continue;
        const at=typeof entry.timestamp==='string'?Date.parse(entry.timestamp):NaN;
        if(at>ended)break;
        if(!(at>=started))continue;
        if(payload?.type==='task_started'){
          if(turnId||typeof payload.turn_id!=='string'||!payload.turn_id||payload.root_turn_id&&payload.root_turn_id!==payload.turn_id)return;
          turnId=payload.turn_id;
        }else if(turnId&&!finished&&payload?.type==='token_count'){
          const last=payload.info?.last_token_usage;
          const context=contextMeasurement('input',last?.input_tokens,payload.info?.model_context_window,last?.output_tokens);
          if(context)measurement={...context,measuredAt:new Date(at).toISOString()};
        }else if(turnId&&(payload?.type==='task_complete'||payload?.type==='turn_aborted')){
          if(payload.turn_id!==turnId||payload.root_turn_id&&payload.root_turn_id!==turnId)return;
          finished=true;
        }
      }
      if(finished)return measurement;
    }finally{lines.close();stream.destroy();}
  }finally{await handle.close();}
}

/** Only indexed Lake threads enter the read path. No login, model request or tool replay. */
export async function* recordedCodexContexts(home:string,data:string,codexHome:string,runs:ExternalRun[],signal:AbortSignal){
  if(!runs.length)return;
  const root=await realpath(codexHome).catch(()=>undefined);
  if(!root)return;
  const sessions=join(root,'sessions'),archives=join(root,'archived_sessions');
  for(const projectId of new Set(runs.map(run=>run.projectId))){
    const candidates=runs.filter(run=>run.projectId===projectId);
    const index=readCodexRunIndex(home,data,projectId,candidates,true);
    for(const run of candidates){
      if(signal.aborted)return;
      const row=index.get(run.id),path=row?.rolloutPath;
      if(!path||!isAbsolute(path)||(!inside(sessions,path)&&!inside(archives,path)))continue;
      const name=basename(path);
      if(!name.startsWith('rollout-')||!name.endsWith(`-${run.externalSessionId}.jsonl`))continue;
      const read=(file:string)=>readRolloutContext(file,run,row.cwd,signal);
      try{
        const context=await read(path).catch((error:NodeJS.ErrnoException)=>{
          if(error.code==='ENOENT'&&inside(sessions,path))return read(join(archives,name));
          throw error;
        });
        if(context&&!signal.aborted)yield {run,context};
      }catch{
        // A missing, incompatible or removed transcript leaves this run unmeasured.
      }
    }
  }
}
