import { privateFileAccess } from "./private-files";
import {directoryStateCommand, directoryStateRoot, validateDirectoryState} from "./directory-state";
import type {SSHTarget} from "./ssh-target";
import {networkProbe, networkProbeProgram, networkProbeShell} from "./network-probe";
import {directoryProcessSample} from "./process-sampling";
import {readDutySample} from "./ssh-duty-sample";
import {Client, utils, type ClientChannel} from 'ssh2';
import {EventEmitter} from 'node:events';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {existsSync,lstatSync,readFileSync,realpathSync,mkdirSync,openSync,writeFileSync,fsyncSync,closeSync,renameSync,unlinkSync} from 'node:fs';
import {basename,dirname,isAbsolute,join,resolve,sep} from 'node:path';
import {StringDecoder} from 'node:string_decoder';
import {isIP} from 'node:net';
import type {Resource,SSHConnection,SSHHostKeyTrust} from '../../web-agent/shared/contracts';
import {HttpError,id,LakeStore} from './store';
import type {LakeSecurity} from './security';
import type {LakeJumpServer} from './jumpserver';
import {checkKoKoExit} from './jumpserver-api';
import type {JumpServerAudit} from '../../web-agent/shared/contracts';
import {digest} from './tasks';

export type TerminalDevice={pid?:number;readonly error?:string;write(data:string):void;resize(cols:number,rows:number):void;kill(signal?:string):void;
 onData(callback:(data:string)=>void):unknown;onExit(callback:(event:{exitCode:number;signal?:number})=>void):unknown};
type Prompt={public:SSHHostKeyTrust;resourceId:string;revision:string;pinHash:string;key:Buffer;resolve:(accept:boolean)=>void};
const inside=(root:string,path:string)=>path===root||path.startsWith(root+sep);
const quote=(value:string)=>"'"+value.replaceAll("'","'\"'\"'")+"'";
const canonicalHost=(host:string)=>host.toLowerCase().trim().replace(/\.$/,'');
const fingerprint=(key:Buffer)=>'SHA256:'+createHash('sha256').update(key).digest('base64').replace(/=+$/,'');
const profiles={
 system:"command -p uname -s; command -p uptime; command -p df -Pk /; if [ -r /proc/meminfo ]; then command -p head -n 5 /proc/meminfo; elif [ -x /usr/bin/vm_stat ]; then /usr/bin/vm_stat; fi",
 disks:"command -p df -Pk",
 processes:"case $(command -p uname -s) in Linux) command -p ps -eo pid,ppid,pcpu,pmem,comm --sort=-pcpu | command -p head -n 21;; Darwin) command -p ps -axo pid,ppid,pcpu,pmem,comm | command -p head -n 21;; *) printf 'Unsupported process profile\\n'; exit 64;; esac",
} as const;

function ordinaryPasswordPrompt(prompt: string) {
 const value = prompt.trim().toLowerCase();
 const bare = value.replace(/^\([^\s()]+@[^\s()]+\)\s*/, '');
 return ['password:', '密码:', '密码：'].includes(bare) ||
  /^[^\s()]+@[^\s()]+'s password:$/.test(bare);
}

/** SSH uses saved Dev credentials and exact host pins; model text never supplies authentication or commands. */
export class LakeSSH {
 private prompts=new Map<string,Prompt>();
 private clients=new Set<Client>();
 private peerKeys=new WeakMap<Client,string>();
 private gatewayAudits=new WeakMap<Client,JumpServerAudit>();
 gatewayAudit(connection:Client){return this.gatewayAudits.get(connection);}
 private secrets=new Set<string>();
 private closed=false;
 constructor(readonly store:LakeStore,readonly security:LakeSecurity,readonly notify:(session:string)=>void,readonly redact:(value:string)=>string,readonly registerSecret?:(value:string)=>void,readonly jumpServer?:LakeJumpServer){}
 private privateFile(value:string,maximum=1024*1024) {
  const root=join(this.store.home,'secrets'),path=isAbsolute(value)?value:resolve(root,value);
  const parent=lstatSync(root),info=lstatSync(path);
  if(!inside(root,path)||!inside(realpathSync(root),realpathSync(path))||!parent.isDirectory()||!privateFileAccess(root,parent)||
   !info.isFile()||!privateFileAccess(path,info)||info.size>maximum)
   throw new HttpError(409,'SSH 凭据或主机记录须为此 Dev Home 内的私有文件');
  return path;
 }
 configuration(value:any,allowIncomplete=false):SSHConnection {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new HttpError(400,'SSH 配置无效');
  const config:SSHConnection={host:String(value.host??''),port:value.port??22,username:String(value.username??''),authMethod:value.authMethod??'key',shell:value.shell??'bash'};
  if(!config.host||config.host.length>253||!isIP(config.host)&&!/^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*)$/.test(config.host)||
   !Number.isSafeInteger(config.port)||config.port<1||config.port>65535||!/^[a-zA-Z0-9_.@-]{1,128}$/.test(config.username)||
   !['key','password'].includes(config.authMethod!)||!['sh','bash','zsh','fish'].includes(config.shell!))throw new HttpError(400,'SSH 地址、端口、用户名或 Shell 无效');
  if(value.credentialRef){config.credentialRef=String(value.credentialRef);this.privateFile(config.credentialRef,4096);}
  if(config.authMethod==='key'){config.identityFile=String(value.identityFile??'');if(!config.identityFile){if(!allowIncomplete)throw new HttpError(409,'SSH 私钥引用缺失');delete config.identityFile;}else this.privateFile(config.identityFile);}
  else if(!config.credentialRef&&!allowIncomplete)throw new HttpError(409,'SSH 密码引用缺失');
  return config;
 }
 private atomic(path:string,value:string|Buffer) {
  const root=join(this.store.home,'secrets');mkdirSync(root,{recursive:true,mode:0o700});
  const info=lstatSync(root);if(!info.isDirectory()||!privateFileAccess(root,info))throw new HttpError(409,'Dev 凭据目录权限无效');
  if(existsSync(path))this.privateFile(path);
  const temporary=join(root,'.ssh-'+id()),file=openSync(temporary,'wx',0o600);
  try{writeFileSync(file,value);fsyncSync(file);}finally{closeSync(file);}renameSync(temporary,path);
 }
 prepare(input:any,previous?:SSHConnection,allowIncomplete=false) {
  return this.prepareImport(input,previous,allowIncomplete).configuration;
 }
 /** Import plans own newly created files until committed or expired. */
 prepareImport(input:any,previous?:SSHConnection,allowIncomplete=false) {
  const created:string[]=[],rollback=()=>{for(const path of created.splice(0))try{unlinkSync(path);}catch{}};
  try {
  const value={...previous,...input};
  if(input?.privateKey!==undefined){
   if(typeof input.privateKey!=='string'||Buffer.byteLength(input.privateKey)>1024*1024||!/^-----BEGIN .*PRIVATE KEY-----/.test(input.privateKey))throw new HttpError(400,'请选择有效的 SSH 私钥');
   const parsed=utils.parseKey(input.privateKey,input.passphrase);if(parsed instanceof Error&&!/encrypted|passphrase/i.test(parsed.message))throw new HttpError(400,'SSH 私钥格式无效');
   value.identityFile='ssh-key-'+id();const path=join(this.store.home,'secrets',value.identityFile);created.push(path);this.atomic(path,input.privateKey);this.registerSecret?.(input.privateKey);
  }
  const secret=value.authMethod==='password'?input?.password:input?.passphrase;
  if(secret!==undefined&&secret!==''){
   if(typeof secret!=='string'||secret.length>4096||/[\0\r\n]/.test(secret))throw new HttpError(400,'SSH 密码或口令格式无效');
   value.credentialRef='ssh-secret-'+id();const path=join(this.store.home,'secrets',value.credentialRef);created.push(path);this.atomic(path,secret);this.secrets.add(secret);this.registerSecret?.(secret);
  }
  return {configuration:this.configuration(value,allowIncomplete),rollback};
  }catch(error){rollback();throw error;}
 }
 revision(resource:Resource) {
  if(resource.jumpServer){if(!this.jumpServer)throw new HttpError(409,'JumpServer 未就绪');return this.jumpServer.revision(resource);}
  const config=this.configuration(resource.ssh),files=[config.identityFile,config.credentialRef].filter(Boolean).map(value=>{const info=lstatSync(this.privateFile(value!));return [info.ino,info.size,info.mtimeMs,info.ctimeMs];});
  return digest([resource.id,resource.projectId,config,files,this.store.get('resourceRevisions',resource.id)??1]);
 }
 mutationTarget(resource:Resource, connection?:Client):SSHTarget|undefined {
  if(resource.jumpServer){
   const binding=this.jumpServer?.resource(resource);
   const audit=connection && this.gatewayAudit(connection);
   if(!binding || connection && (audit?.bindingId!==binding.id || audit?.assetId!==resource.jumpServer.assetId))return;
   const identity=digest(["jumpserver",binding.origin,binding.orgId,resource.jumpServer.assetId]);
   return {hostHash:identity,endpointHash:identity,addressFamily:0,hostKeys:[],bastionAsset:identity};
  }
  if(resource.kind!=='ssh' || !resource.ssh) return;
  const config = this.configuration(resource.ssh);
  const raw = canonicalHost(config.host), family = isIP(raw);
  if (raw.includes('%')) return; // A link-local zone is not a portable peer identity.
  const canonical = family === 6 ? new URL('http://['+raw+']/').hostname : raw;
  const peer = connection && this.peerKeys.get(connection);
  if (connection && !peer) return;
  const keys = this.pins(config).map(pin=>({algorithm:pin.algorithm,fingerprint:fingerprint(pin.key)}));
  const hostKeys = peer ? keys.filter(pin=>pin.fingerprint===peer) : keys;
  if (connection && !hostKeys.length) return;
  return {hostHash:digest(canonical), endpointHash:digest([canonical,config.port]),addressFamily:family,hostKeys};
 }
 prompt(session:string){return this.prompts.get(session)?.public??null;}
 private peerConfig(resource:Resource):SSHConnection {
  if(!resource.jumpServer)return this.configuration(resource.ssh);
  const binding=this.jumpServer?.resource(resource);
  if(!binding)throw new HttpError(403,'JumpServer 绑定不存在');
  return {host:binding.kokoHost,port:binding.kokoPort,username:'JumpServer',authMethod:'password'};
 }
 revalidate(resource:Resource,revision:string,peer?:string){if(this.revision(resource)!==revision||peer&&!this.pins(this.peerConfig(resource)).some(pin=>fingerprint(pin.key)===peer))throw new HttpError(409,'SSH 连接配置、凭据或已验证的服务器身份已变化');}
 private pinPath(config:SSHConnection){return join(this.store.home,'secrets','ssh-host-'+createHash('sha256').update(canonicalHost(config.host)+':'+config.port).digest('hex')+'.known_hosts');}
 private pinText(config:SSHConnection){const path=this.pinPath(config);return existsSync(path)?readFileSync(this.privateFile(path),'utf8'):'';}
 private pins(config:SSHConnection) {
  const host=canonicalHost(config.host),peer=config.port===22?host:`[${host}]:${config.port}`;
  return this.pinText(config).split(/\r?\n/).filter(line=>line&&!line.startsWith('#')).map(line=>{
   const [hosts,algorithm,encoded,...rest]=line.trim().split(/\s+/);
   const matches=hosts.split(',').some(pattern=>{
    if(pattern===peer)return true;
    if(pattern.startsWith('|1|')){const [,version,salt,hash]=pattern.split('|');try{const actual=createHmac('sha1',Buffer.from(salt,'base64')).update(peer).digest(),expected=Buffer.from(hash,'base64');return version==='1'&&actual.length===expected.length&&timingSafeEqual(actual,expected);}catch{return false;}}
    return false;
   });
   if(!matches||!algorithm||!encoded||hosts.startsWith('@')||!utils.parseKey(`${algorithm} ${encoded}`)||utils.parseKey(`${algorithm} ${encoded}`) instanceof Error)throw new HttpError(409,'SSH 主机信任记录需核实');
   return {algorithm,key:Buffer.from(encoded,'base64')};
  });
 }
 private authorize(session:string,resource:Resource,key:Buffer,signal:AbortSignal):Promise<boolean> {
  const config=this.peerConfig(resource),pins=this.pins(config);
  if(pins.some(pin=>pin.key.equals(key)))return Promise.resolve(true);
  if(this.prompts.has(session))throw new HttpError(409,'请先处理本会话现有 SSH 指纹确认');
  const parsed=utils.parseKey(key);if(parsed instanceof Error||Array.isArray(parsed))throw new HttpError(409,'SSH 主机公钥无效');
  return new Promise<boolean>((resolve,reject)=>{
   const finish=(accepted:boolean,error?:Error)=>{clearTimeout(timer);signal.removeEventListener('abort',abort);this.prompts.delete(session);this.notify(session);error?reject(error):resolve(accepted);};
   const abort=()=>finish(false,new HttpError(409,'SSH 连接已取消'));
   const timer=setTimeout(()=>finish(false,new HttpError(409,'SSH 指纹确认已超时，请重新连接')),120000);
   const prompt:Prompt={resourceId:resource.id,revision:this.revision(resource),pinHash:digest(this.pinText(config)),key,
    public:{id:id(),resourceId:resource.id,host:config.host,port:config.port,algorithm:parsed.type,fingerprint:fingerprint(key),previousFingerprints:pins.map(pin=>fingerprint(pin.key)),changed:pins.length>0,scope:'lake'},resolve:accept=>finish(accept)};
   this.prompts.set(session,prompt);signal.addEventListener('abort',abort,{once:true});
   if(signal.aborted)abort();
   else if(process.platform !== 'win32' && (!resource.jumpServer || !pins.length)){
    // Preserve the existing macOS default. Windows retains explicit
    // confirmation before trusting a first or changed host key.
    // Persist through the same fenced accept path before authentication.
    try{this.decide(session,{id:prompt.public.id,fingerprint:prompt.public.fingerprint,accept:true});}
    catch(error){finish(false,error as Error);}
   } else this.notify(session);
  });
 }
 decide(session:string,data:Record<string,any>) {
  const prompt=this.prompts.get(session);
  if(!prompt||prompt.public.id!==data.id||prompt.public.fingerprint!==data.fingerprint||typeof data.accept!=='boolean')throw new HttpError(409,'SSH 指纹确认已失效');
  if(!data.accept){prompt.resolve(false);return {accepted:false};}this.security.check();
  const resource=this.store.require<Resource>('resources',prompt.resourceId),config=this.peerConfig(resource);
  if(this.store.session(session).projectId!==resource.projectId||prompt.revision!==this.revision(resource)||prompt.pinHash!==digest(this.pinText(config)))throw new HttpError(409,'SSH 配置或信任记录已变化，请重新连接');
  if(data.accept){const host=canonicalHost(config.host),peer=config.port===22?host:`[${host}]:${config.port}`;this.atomic(this.pinPath(config),`${peer} ${prompt.public.algorithm} ${prompt.key.toString('base64')}\n`);}
  prompt.resolve(data.accept);return {accepted:data.accept};
 }
 scrub(value:string,live=false) {
  let keep=0;
  for(const secret of this.secrets){if(live)for(let n=1;n<secret.length&&n<=value.length;n++)if(value.endsWith(secret.slice(0,n)))keep=Math.max(keep,n);value=value.split(secret).join('[REDACTED]');}
  return this.redact(keep?value.slice(0,-keep):value)+(keep?'[REDACTED]':'');
 }
 private error(error:any){
  if(error instanceof HttpError)return error;
  if(error?.level==='client-authentication')return new HttpError(403,'SSH 身份认证失败，请核对已保存的用户名、私钥或密码');
  if(['ENOTFOUND','EAI_AGAIN'].includes(error?.code))return new HttpError(502,'SSH 主机地址无法解析');
  if(error?.code==='ECONNREFUSED')return new HttpError(502,'SSH 端口拒绝连接');
  if(error?.code==='ETIMEDOUT'||error?.level==='client-timeout')return new HttpError(504,'SSH 连接或身份认证超时');
  return new HttpError(502,'SSH 连接中断，未取得完整结果');
 }
 connect(session:string,resource:Resource,signal:AbortSignal):Promise<Client> {
  return this.openConnection(session,resource,signal);
 }
 private async openConnection(session:string,resource:Resource,signal:AbortSignal,
   duty?:{expectedPeer?:string;verify:(peer?:string)=>void}):Promise<Client> {
  this.security.check();if(this.closed||signal.aborted)throw new HttpError(409,'SSH 连接已取消');
  if(resource.kind!=='ssh'||resource.projectId!==this.store.session(session).projectId||resource.status!=='available')throw new HttpError(403,'SSH 资源不在本项目或连接配置不可用');
  const revision=this.revision(resource);
  const gateway=resource.jumpServer ? await this.jumpServer!.connect(resource,signal) : undefined;
  const config=this.peerConfig(resource),pins=this.pins(config);
  const secret=gateway?.password ?? (config.credentialRef?readFileSync(this.privateFile(config.credentialRef,4096),'utf8'):undefined);
  if(signal.aborted || this.closed || revision!==this.revision(this.store.require<Resource>('resources',resource.id)))throw new HttpError(409,'SSH 连接资格已变化');
  if(secret){
   if(/[\0\r\n]/.test(secret))throw new HttpError(409,'SSH 密码或口令文件无效');
   this.secrets.add(secret);
   if(!gateway)this.registerSecret?.(secret);
  }
  const conn=new Client();this.clients.add(conn);
  if(gateway){
   const release=gateway.track(()=>conn.destroy());
   conn.once('close',()=>{
    release();
    // Terminal and execution output is scrubbed through this transport. Allow final buffered output to drain.
    setTimeout(()=>this.secrets.delete(gateway.password),120000).unref();
   });
   this.gatewayAudits.set(conn,gateway.audit);
  }
  return new Promise<Client>((resolve,reject)=>{
   let ready=false,ended=false,peer='';
   const handshake=new AbortController(),verificationSignal=AbortSignal.any([signal,handshake.signal]);
   let timer:ReturnType<typeof setTimeout>;
   const fail=(error:unknown)=>{if(ended)return;ended=true;handshake.abort();clearTimeout(timer);signal.removeEventListener('abort',abort);conn.destroy();this.clients.delete(conn);reject(this.error(error));};
   const abort=()=>{if(ready)conn.destroy();else fail(new HttpError(409,'SSH 连接已取消'));};
   timer=setTimeout(()=>fail(new HttpError(504,'SSH 网络连接超时')),10000);
   signal.addEventListener('abort',abort,{once:true});
   conn.on('error',error=>{if(!ready)fail(error);});
   conn.on('close',()=>{this.clients.delete(conn);signal.removeEventListener('abort',abort);if(!ready)fail(new HttpError(502,'SSH 在认证完成前断开'));});
   conn.once('ready',()=>{try{this.security.check();if(signal.aborted||this.revision(this.store.require<Resource>('resources',resource.id))!==revision)throw new HttpError(409,'SSH 配置已变化');clearTimeout(timer);ready=true;this.peerKeys.set(conn,peer);resolve(conn);}catch(error){fail(error);}});
   const algorithms=pins.length?{serverHostKey:{prepend:[...new Set(pins.flatMap(pin=>pin.algorithm==='ssh-rsa'?['rsa-sha2-512','rsa-sha2-256','ssh-rsa']:[pin.algorithm]))]} as any}:undefined;
   const privateKey=config.authMethod==='key'?readFileSync(this.privateFile(config.identityFile!)):undefined;
   if(privateKey){this.secrets.add(privateKey.toString('utf8'));this.registerSecret?.(privateKey.toString('utf8'));}
   const usePassword = config.authMethod === 'password';
   let answered = false;
   conn.on('keyboard-interactive', (_name, _instructions, _language, prompts, finish) => {
    if (!usePassword || !secret || answered || ended || signal.aborted || prompts.length !== 1 ||
        prompts[0].echo || !ordinaryPasswordPrompt(prompts[0].prompt)) {
     fail(new HttpError(403, 'SSH 登录需要独立的交互验证'));
     return;
    }
    try {
     this.security.check();
     duty?.verify(peer);
     if (this.revision(this.store.require<Resource>('resources', resource.id)) !== revision)
      throw new HttpError(409, 'SSH 配置已变化');
     answered = true;
     finish([secret]);
    } catch (error) { fail(error); }
   });
   conn.connect({host:config.host,port:config.port,username:gateway?.username ?? config.username,readyTimeout:135000,keepaliveInterval:15000,keepaliveCountMax:2,algorithms,
    tryKeyboard:usePassword,authHandler:usePassword?['password','keyboard-interactive']:['publickey'],password:usePassword?secret:undefined,
    privateKey,passphrase:config.authMethod==='key'?secret:undefined,
    hostVerifier:(key:Buffer,callback:(accepted:boolean)=>void)=>{clearTimeout(timer);void Promise.resolve().then(()=>{
     // A scheduled read must never reach the interactive key replacement
     // path. Only an explicit first probe with no existing pins may enroll.
     if(duty){
      if(duty.expectedPeer!==undefined || pins.length || this.pins(config).length){
       duty.verify(fingerprint(key));
       return true;
      }
      duty.verify();
     }
     return this.authorize(session,resource,key,verificationSignal);
    }).then(accepted=>{
     if(ended)return; // Cancellation already closed this protocol and invalidated its callback.
     if(!accepted){fail(new HttpError(403,'已取消 SSH 服务器指纹确认'));callback(false);return;}
     if(signal.aborted||this.revision(this.store.require<Resource>('resources',resource.id))!==revision){fail(new HttpError(409,'SSH 配置已变化'));callback(false);return;}
     this.security.check();peer=fingerprint(key);duty?.verify(peer);timer=setTimeout(()=>fail(new HttpError(504,'SSH 身份认证超时')),15000);callback(true);
    }).catch(error=>{if(ended)return;fail(error);callback(false);});},
   });
  });
 }
 terminal(session:string,resource:Resource,command:string,onGatewayReady?:(audit:JumpServerAudit)=>void):TerminalDevice {
  const events=new EventEmitter(),controller=new AbortController(),decoder=new StringDecoder('utf8');let channel:ClientChannel|undefined,conn:Client|undefined,ended=false,lastError:string|undefined;
  const finish=(code=0)=>{if(ended)return;ended=true;const last=decoder.end();if(last)events.emit('data',last);events.emit('exit',{exitCode:code});conn?.end();};
  void this.connect(session,resource,controller.signal).then(client=>{conn=client;let code=0;
   const window={term:'xterm-256color',cols:100,rows:30,width:0,height:0};
   const opened=(error:Error|undefined,stream:ClientChannel)=>{
    if(error){lastError='SSH 无法启动远程 Shell';finish(1);return;}channel=stream;
    stream.on('data',(value:Buffer)=>events.emit('data',decoder.write(value)));stream.stderr.on('data',(value:Buffer)=>events.emit('data',decoder.write(value)));
    stream.on('exit',(value:number)=>{code=Number.isInteger(value)?value:1;});stream.once('close',()=>finish(code));stream.once('error',()=>finish(1));
    const audit=this.gatewayAudit(client);if(audit)onGatewayReady?.(audit);
   };
   if(resource.jumpServer)client.shell(window,opened);else client.exec(command,{pty:window},opened);
   client.once('close',()=>finish(1));
  }).catch(error=>{if(!ended){lastError=this.error(error).message;finish(1);}});
  return {get error(){return lastError;},write:data=>{if(!channel||ended)throw new HttpError(409,'SSH 终端尚未就绪');channel.write(data);},resize:(cols,rows)=>channel?.setWindow(rows,cols,0,0),
   kill:()=>{controller.abort();channel?.close();conn?.destroy();finish(1);},onData:callback=>events.on('data',callback),onExit:callback=>events.once('exit',callback)};
 }
 async sampleDuty(session:string,resource:Resource,signal:AbortSignal,guard:()=>void,expectedPeer?:string) {
  if(resource.kind!=='ssh'||resource.jumpServer)throw new HttpError(400,'值守仅支持直连 SSH 服务器');
  const revision=this.revision(resource);
  const verify=(peer=expectedPeer)=>{
   if(signal.aborted||this.closed)throw new HttpError(409,'SSH 巡检已取消');
   guard();
   if(this.security.host(resource.projectId,resource.id)!=='allow')
    throw new HttpError(403,'主机检查需要人工确认，无法自动值守');
   if(expectedPeer!==undefined&&(!expectedPeer||peer!==expectedPeer))
    throw new HttpError(409,'SSH 主机指纹已变化，请重新核对值守');
   this.revalidate(this.store.require<Resource>('resources',resource.id),revision,peer);
  };
  verify();
  const conn=await this.openConnection(session,resource,signal,{verify,expectedPeer});
  try{
   const peer=this.peerKeys.get(conn);
   if(!peer)throw new HttpError(409,'SSH 巡检缺少已验证的主机身份');
   verify(peer);
   const sample=await readDutySample(conn,signal);
   verify(peer);
   return {...sample,observedAt:new Date().toISOString(),peer};
  }finally{conn.end();}
 }
 async inspect(session:string,resource:Resource,metric:string,signal:AbortSignal,guard:()=>void,processDirectory?:unknown,networkInput?:unknown,observationDirectory?:unknown) {
  const state=metric==="directory_state" ? directoryStateRoot(observationDirectory) : undefined;
  if(observationDirectory!==undefined && !state) throw new HttpError(400,"目录状态参数只适用于 directory_state");
  const network=networkProbe(metric,networkInput);
  if(networkInput!==undefined && !network) throw new HttpError(400,"网络参数只适用于网络诊断");
  if(!state && !network && !Object.hasOwn(profiles,metric))throw new HttpError(400,'不支持的主机读取指标');
  if(processDirectory!==undefined && metric!=='processes') throw new HttpError(400,'进程目录只适用于 processes');
  const scoped=processDirectory===undefined ? undefined : directoryProcessSample(processDirectory);
  const profile=metric as keyof typeof profiles,revision=this.revision(resource),conn=await this.connect(session,resource,signal);
  try{return await new Promise((resolve,reject)=>{
   let channel:ClientChannel|undefined,output=Buffer.alloc(0),done=false;const timer=setTimeout(()=>finish(new HttpError(504,'SSH 只读检查超时')),state?28000:network?27000:20000);
   const finish=(error?:unknown,result?:unknown)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);channel?.close();error?reject(error):resolve(result);};
   const abort=()=>finish(new HttpError(409,'SSH 只读检查已取消'));signal.addEventListener('abort',abort,{once:true});
   try{guard();if(signal.aborted||this.revision(this.store.require<Resource>('resources',resource.id))!==revision)throw new HttpError(409,'SSH 连接配置或任务资格已变化');}
   catch(error){finish(error);return;}
   const shell='/usr/bin/env -i PATH=/usr/bin:/bin LC_ALL=C /bin/sh -c ';
   const authenticatedTarget=state ? this.mutationTarget(resource,conn) : undefined;
   if(state && !authenticatedTarget){ finish(new HttpError(409,"目录状态缺少已认证的 SSH 对端"));return; }
   const command=state ? directoryStateCommand(state) : network ? shell+quote(networkProbeShell)+' lake-network-probe '+quote(networkProbeProgram)+' '+quote(JSON.stringify(network))
     : shell+quote(scoped?.script ?? profiles[profile])+(scoped?' lake-process-sample '+quote(scoped.directory):'');
   conn.exec(command,(error,stream)=>{if(error){finish(new HttpError(502,'SSH 只读命令未启动'));return;}channel=stream;let code:number|undefined;
    const collect=(data:Buffer)=>{if(output.length+data.length>131072){finish(new HttpError(502,'SSH 只读结果超过上限'));return;}output=Buffer.concat([output,data]);};
    stream.on('data',collect);stream.stderr.on('data',collect);stream.on('exit',(value:number)=>{code=value;});
    stream.once('close',()=>{
      if(resource.jumpServer){try{checkKoKoExit(code,output.toString('utf8'),'');}catch(error){finish(error);return;}}
      if(code!==0){finish(new HttpError(502,'SSH 只读检查未取得成功退出回执'));return;}
      try {
        const raw=output.toString('utf8'),data=this.scrub(raw);
        if(state) {
          guard();
          this.revalidate(this.store.require<Resource>('resources',resource.id),revision,this.peerKeys.get(conn));
          if(data!==raw)throw new HttpError(409,'目录状态含需屏蔽的信息，无法取得完整复核回执');
        }
        finish(undefined,{command:state?'inspect_host directory_state '+state:network?'inspect_host '+JSON.stringify(network):command,
          resourceId:resource.id,metric,profileId:state?'lake.host.directory-state':scoped?'lake.host.directory-processes':'lake.host.'+profile,
          profileVersion:1,configurationRevision:revision,...(resource.jumpServer ? {jumpServerAudit:this.gatewayAudit(conn),gatewayFingerprint:this.peerKeys.get(conn)} : {hostFingerprint:this.peerKeys.get(conn)}),...(state && {authenticatedTarget}),
          exitCode:code,output:state?validateDirectoryState(data,state):data,observedAt:new Date().toISOString()});
      } catch(error){finish(error);}
    });
    stream.once('error',()=>finish(new HttpError(502,'SSH 只读检查连接中断')));
   });conn.once('close',()=>finish(new HttpError(502,'SSH 连接中断，读取结果未确认')));
  });}finally{conn.end();}
 }
 async close(){this.closed=true;for(const prompt of this.prompts.values())prompt.resolve(false);for(const client of this.clients)client.destroy();this.clients.clear();}
}
