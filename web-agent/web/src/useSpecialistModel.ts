import {useEffect,useRef,useState} from 'react';
import type {SpecialistChannelInfo} from '../../shared/contracts';
import type {ExternalAgentStatus,SpecialistAgentAssignment} from '../../shared/external-agents';
import {externalAgentName,isExternalAgentId} from '../../shared/external-agents';
import {api,readableError} from './api';

export function useSpecialistModel(channel:SpecialistChannelInfo|undefined,configurationOpen:boolean,menuOpen=false,settingsProjectId?:string){
 const [connection,setConnection]=useState<{scope:string;agents?:ExternalAgentStatus[];error?:string}>();
 const request=useRef({sessionId:'',id:crypto.randomUUID()});
 const sessionId=channel?.sessionId,projectId=channel?.projectId??settingsProjectId;
 const binding=channel?.execution?.kind==='acp'?channel.execution:undefined;
 const agentId=isExternalAgentId(binding?.agent)?binding.agent:'codex';
 const name=externalAgentName(agentId);
 const scope=JSON.stringify([projectId,agentId,binding?.revision,configurationOpen,menuOpen]);
 const current=connection?.scope===scope?connection:undefined;
 const agents=current?.agents;
 const loading=!!projectId&&!agents&&!current?.error;
 const agent=agents?.find(agent=>agent.id===agentId&&agent.projectId===projectId);
 if(request.current.sessionId!==sessionId)request.current={sessionId:sessionId??'',id:crypto.randomUUID()};
 useEffect(()=>{
  if(!projectId)return;
  const controller=new AbortController();
  let pending=false;
  const refresh=async()=>{
   if(pending)return;
   pending=true;setConnection({scope});
   try{
    const {agents}=await api.externalAgents(projectId,controller.signal);
    if(!controller.signal.aborted)setConnection({scope,agents});
   }catch(cause){
    if(!controller.signal.aborted)setConnection({scope,error:readableError(cause)});
   }finally{pending=false;}
  };
  void refresh();
  window.addEventListener('focus',refresh);
  return()=>{controller.abort();window.removeEventListener('focus',refresh);};
 },[projectId,scope]);
 const message=loading?`正在读取 ${name} 配置`:current?.error||agent?.assignmentBlocker||(!agent?.assignmentReady?`请先配置 ${name}`:undefined);
 const savedModel=binding?.agent===agentId?binding.model?.modelId:undefined;
 const model=agent?.modelOverride??savedModel??agent?.defaultTaskModel??agent?.model;
 const assignment=():SpecialistAgentAssignment|undefined=>channel?.roleRevision&&agent?.assignmentReady&&agent.projectId===projectId&&agent.id===agentId
  ? {requestId:request.current.id,roleRevision:channel.roleRevision,execution:{kind:'acp',agent:agent.id,revision:agent.revision}}
  : undefined;
 return {agent,agents,agentId,loading,message,model,assignment,accepted:()=>{request.current.id=crypto.randomUUID();}};
}
