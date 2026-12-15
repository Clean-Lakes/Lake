import type {MCPServerConfig} from '../../shared/contracts';
export type MCPInput={name:string;transport:MCPServerConfig['transport'];enabled:boolean;url:string;command:string;args:string[];timeoutMs:number;protocolVersion:string;headers?:Record<string,string>;env?:Record<string,string>};
export const mcpProtocols=['2026-07-28','2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const fields=new Set(['type','transport','enabled','url','command','args','timeoutMs','protocolVersion','headers','env']);
function record(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
export function mcpSecretMap(text:string,label:string):Record<string,string>|undefined{
 if(!text.trim())return undefined;
 let value:unknown;try{value=JSON.parse(text);}catch{throw new Error(`${label}须为有效的 JSON 字符串对象`);}
 if(!record(value)||Object.values(value).some(item=>typeof item!=='string'))throw new Error(`${label}须为 JSON 对象，所有值均为字符串`);
 return value as Record<string,string>;
}
export function parseMCPArgs(text:string):string[]{
 if(text.trim().startsWith('[')){
  let value:unknown;try{value=JSON.parse(text);}catch{throw new Error('参数 JSON 数组格式无效');}
  if(!Array.isArray(value)||value.some(arg=>typeof arg!=='string'))throw new Error('参数须为 JSON 字符串数组');return value;
 }
 const result:string[]=[];let token='',quote='',started=false;
 for(let i=0;i<text.length;i++){
  const char=text[i]!;
  if(char==='\\'&&quote!=="'"&&i+1<text.length&&(text[i+1]===quote||text[i+1]==='\\'||(!quote&&/[\s"']/.test(text[i+1]!)))){token+=text[++i];started=true;continue;}
  if(quote){if(char===quote)quote='';else token+=char;started=true;continue;}
  if(char==='"'||char==="'"){quote=char;started=true;continue;}
  if(/\s/.test(char)){if(started){result.push(token);token='';started=false;}continue;}
  token+=char;started=true;
 }
 if(quote)throw new Error('参数中的引号未闭合');
 if(started)result.push(token);
 return result;
}
export function formatMCPArgs(args:string[]){if(args.some(arg=>/[\u0000-\u001f\u007f]/.test(arg)))return JSON.stringify(args);return args.map(arg=>arg&&/^[^\s"'\\[]+$/.test(arg)?arg:JSON.stringify(arg)).join(' ');}
export function validateMCPInput(value:MCPInput){
 if(!value.name.trim())throw new Error('请填写服务名称');
 if(!Number.isInteger(value.timeoutMs)||value.timeoutMs<1000||value.timeoutMs>300000)throw new Error('超时时间须为 1000～300000 毫秒');
 if(value.protocolVersion&&!mcpProtocols.includes(value.protocolVersion))throw new Error('请选择支持的 MCP 协议版本');
 if(value.transport==='stdio'){
  if(!value.command.trim()||/[\0\r\n]/.test(value.command))throw new Error('请填写可执行命令，不要使用多行命令');
 }else{
  let url:URL;try{url=new URL(value.url);}catch{throw new Error('请填写完整的 HTTP(S) 服务地址');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw new Error('地址须为 HTTP(S)，认证信息请放在请求头中');
 }
}
function readMCPMap(text:string){
 if(new TextEncoder().encode(text).length>100000)throw new Error('JSON 配置不能超过 100 KB');
 let value:unknown;try{value=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw new Error('JSON 格式无效，请检查引号、逗号和括号');}
 if(!record(value)||!Object.keys(value).length)throw new Error('请输入服务器名称与配置组成的 JSON 对象');
 const wrapped=Object.hasOwn(value,'mcpServers');
 if(wrapped){
  if(Object.keys(value).length!==1||!record(value.mcpServers))throw new Error('mcpServers 须为服务器配置对象');
  value=value.mcpServers;
 }
 if(!record(value)||!Object.keys(value).length||Object.keys(value).length>50)throw new Error('一次可导入 1～50 个 MCP 服务');
 return {servers:value,wrapped};
}
export function parseMCPJSON(text:string):MCPInput[]{
 return parseMCPMap(readMCPMap(text).servers);
}
function parseMCPMap(servers:Record<string,unknown>):MCPInput[]{
 const names=new Set<string>();
 return Object.entries(servers).map(([name,config])=>{
  if(record(config)&&Object.hasOwn(config,'isolation'))throw new Error('Lake 不支持 isolation 字段。本机 MCP 服务不会按工作区隔离进程。');
  if(!record(config)||!Object.keys(config).length||Object.entries(config).some(([key,item])=>!fields.has(key)||item===null))throw new Error('服务器包含不支持的字段或空值');
  const normalized=name.trim().toLowerCase();if(!normalized||names.has(normalized))throw new Error('服务名称不能为空或重复');names.add(normalized);
  for(const key of ['type','transport','url','command','protocolVersion'])if(config[key]!==undefined&&typeof config[key]!=='string')throw new Error('连接类型、地址、命令和协议版本须为字符串');
  const normalize=(type:unknown)=>String(type??'').trim().toLowerCase().replace(/^streamable-http$/,'http');
  const type=normalize(config.type),transport=normalize(config.transport);
  if(type&&transport&&type!==transport)throw new Error('type 与 transport 连接类型不一致');
  const kind=type||transport||(config.command!==undefined?'stdio':config.url!==undefined?'http':'');
  if(!['stdio','http','sse'].includes(kind))throw new Error('连接类型须为 stdio、http 或 sse');
  if(config.enabled!==undefined&&typeof config.enabled!=='boolean')throw new Error('enabled 须为布尔值');
  if(config.timeoutMs!==undefined&&(!Number.isInteger(config.timeoutMs)||typeof config.timeoutMs!=='number'))throw new Error('timeoutMs 须为整数毫秒');
  if(config.args!==undefined&&(!Array.isArray(config.args)||config.args.some(arg=>typeof arg!=='string')))throw new Error('args 须为 JSON 字符串数组');
  for(const key of ['env','headers'])if(config[key]!==undefined&&(!record(config[key])||Object.values(config[key]).some(item=>typeof item!=='string')))throw new Error('环境变量和请求头须为字符串对象');
  return {name:name.trim(),transport:kind as MCPInput['transport'],enabled:config.enabled!==false,url:String(config.url??''),command:String(config.command??''),args:(config.args??[]) as string[],timeoutMs:(config.timeoutMs??30000) as number,protocolVersion:config.protocolVersion==='auto'?'':String(config.protocolVersion??''),...(config.env!==undefined?{env:config.env as Record<string,string>}:{}),...(config.headers!==undefined?{headers:config.headers as Record<string,string>}: {})};
 });
}
// Saved environment variables are intentionally absent from the editor.
export function suggestMottyArgs(row:Pick<MCPInput,'transport'|'command'|'args'|'env'>,dir?:string,envConfigured=false){
 if(!dir||envConfigured||row.env!==undefined||row.transport!=='stdio'||row.command!=='/Applications/Motty.app/Contents/MacOS/motty')return;
 if(row.args.length===1&&row.args[0]==='mcp-serve')return [...row.args,'-data-dir',dir];
}
// A suggestion edits the visible draft only. Saving and switching modes always
// go through the strict parser, including when the suggestion is not applied.
export function mcpJSONPreview(text:string,existing:ReadonlyArray<Pick<MCPServerConfig,'name'>>,mottyDataDir?:string,draft?:Pick<MCPServerConfig,'id'|'envConfigured'>|null){
 const {servers,wrapped}=readMCPMap(text);
 const entries=Object.entries(servers);
 const unchanged=()=>({count:parseMCPMap(servers).length,suggestion:undefined});
 if(entries.length!==1)return unchanged();
 const [name,config]=entries[0]!;
 if(!record(config))return unchanged();

 const taken=new Set(existing.map(row=>row.name.trim().toLowerCase()));
 const rename=!draft?.id&&taken.has(name.trim().toLowerCase());
 const removeIsolation=config.isolation==='workspace';
 const next={...config};
 if(removeIsolation)delete next.isolation;
 const row=parseMCPMap({[name]:next})[0]!;
 if(row.transport!=='stdio')return unchanged();
 const mottyArgs=suggestMottyArgs(row,mottyDataDir,draft?.envConfigured);
 if(!rename&&!removeIsolation&&!mottyArgs)return {count:1,suggestion:undefined};
 validateMCPInput(row);
 if(mottyArgs)next.args=mottyArgs;
 let target=name;
 if(rename){
  const base=row.name+'-stdio';
  target=base;
  for(let i=2;taken.has(target.toLowerCase());i++)target=base+'-'+i;
  if(new TextEncoder().encode(target).length>120)return unchanged();
 }
 const map={[target]:next};
 const source=JSON.stringify(wrapped?{mcpServers:map}:map,null,2);
 if(new TextEncoder().encode(source).length>100000)return unchanged();
 return {count:1,suggestion:{source,removeIsolation,newName:rename?target:'',useMottyDir:!!mottyArgs}};
}
export function mcpJSON(rows:MCPInput[]):string{
 const named=Object.fromEntries(rows.map(row=>[row.name||'my-mcp-server',{
  type:row.transport,...(row.transport==='stdio'?{command:row.command,args:row.args}:{url:row.url}),
  ...(row.timeoutMs!==30000?{timeoutMs:row.timeoutMs}:{}),...(row.protocolVersion?{protocolVersion:row.protocolVersion}:{}),...(!row.enabled?{enabled:false}:{}),
  ...(row.env!==undefined?{env:row.env}:{}),...(row.headers!==undefined?{headers:row.headers}:{})
 }]));
 return JSON.stringify(Object.hasOwn(named,'mcpServers')?{mcpServers:named}:named,null,2);
}
