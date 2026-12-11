import type {ReactNode} from 'react';
import type {SpecialistReplyAuthor} from '../../shared/contracts';
import {AgentIcon} from './AgentIcon';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import type {AvatarMotion} from './superAgentPresentation';
import type {AgentBackendRef} from '../../shared/external-agents';
import {AgentBackendLogo,agentTypeName} from './AgentBackendLogo';
import type {LakeAvatarName} from './lakeAvatarCatalog';
import {LiveTextMotionLabel} from './liveTextMotion';

export type AssistantIdentity={name:string;roleId?:string;avatarId?:LakeAvatarName;pilot?:boolean;execution?:AgentBackendRef};
export function showsReplyAvatar(identity?:AssistantIdentity){return !identity||!!identity.pilot;}
export function ReplyIdentity({identity,author,onSpecialist,hidden=false,compact=false,continued=false,motion='idle',authorMotion='idle',nameMotion,showBackendName=false,hideBackend=false,nameAccessory,metadata,trailing}:{
 showBackendName?:boolean;hideBackend?:boolean;identity?:AssistantIdentity;author?:SpecialistReplyAuthor;onSpecialist?:(author:SpecialistReplyAuthor)=>void;
 hidden?:boolean;compact?:boolean;continued?:boolean;motion?:AvatarMotion;authorMotion?:AvatarMotion;nameMotion?:boolean;nameAccessory?:ReactNode;metadata?:ReactNode;trailing?:ReactNode;
}) {
 if(hidden)return null;
 const name=author?.name??identity?.name??'Lake';
 if(continued)return <span className="reply-continued-author">{name}</span>;
 if(compact&&identity?.pilot&&!author){
  return metadata||trailing?<div className="response-identity without-avatar">{metadata}{trailing}</div>:null;
 }
 const avatar=showsReplyAvatar(identity);
 const backend=author?author.execution:identity?.pilot?undefined:identity?.execution;
 const targetLabel=`查看${name}的${author?.channelSessionId || author?.taskId ? '任务记录' : '记录'}${backend?` · Agent 类型：${agentTypeName(backend)}`:''}`;
 const displayName=nameMotion!==undefined&&(author||identity?.pilot&&motion!=='idle')
  ?<LiveTextMotionLabel active={nameMotion} glow leading className="reply-author-name-motion">{name}</LiveTextMotionLabel>:name;
 const backendDetail=!hideBackend&&<><AgentBackendLogo backend={backend}/>{showBackendName&&backend&&<span className="codex-agent-name">{agentTypeName(backend)}</span>}</>;
 const content=<>{avatar&&<span className="response-avatar" aria-hidden="true">{author||identity?<SuperRoleAvatar name={name} roleId={author?.roleId??identity?.roleId} avatarId={author?author.avatarId:identity?.avatarId} pilot={!author&&identity?.pilot} size={28} motion={author?authorMotion:motion}/>:<AgentIcon role="lake" size={28}/>}</span>}<strong>{displayName}</strong>{!nameAccessory&&backendDetail}</>;
 return <div className={`response-identity${avatar?'':' without-avatar'}`}>{author&&onSpecialist
  ?<button type="button" className="response-author" onClick={()=>onSpecialist(author)} title={targetLabel} aria-label={targetLabel}>{content}</button>
  :content}{nameAccessory}{nameAccessory&&backendDetail}{metadata}{trailing}</div>;
}
