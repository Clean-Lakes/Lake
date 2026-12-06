import {useContext,useId,useLayoutEffect,useRef,useState,type ComponentProps,type ReactNode} from 'react';
import type {CodexActivityItem,CodexAction} from '../../shared/codex-activity';
import type {Message} from '../../shared/contracts';
import {AssistantMarkdown} from './AssistantMarkdown';
import {Glyph,type GlyphName} from './Icons';
import {bindConversationFollow} from './followScroll';
import type {LakeAvatarName} from './lakeAvatarCatalog';
import {PilotReportFold} from './PilotReportFold';
import {PilotCoordinationRecords,ReplyFooter,ReplyProcessContext} from './ReplyFooter';
import {ExecutionDetailsOpen} from './InlineExecutionRecords';
import {StatusText} from './StatusText';
import {SpecialistReplyCursor} from './SpecialistReplyCursor';
import {specialistElapsed} from './replyDurationState';
import {shellDescription,toolLabels} from './activity';

type Call=Exclude<CodexActivityItem,{kind:'text'}>;
type ActionPresentation={verb:string;unit:string;glyph:GlyphName;fallback:string;stage:string};
const actions:Record<CodexAction,ActionPresentation>={
  command:{verb:'运行',unit:'条命令',glyph:'lakeCommandRun',fallback:'运行命令',stage:'运行命令'},
  read:{verb:'读取',unit:'个文件',glyph:'lakeDocumentRead',fallback:'读取文件',stage:'查阅资料'},
  edit:{verb:'编辑',unit:'个文件',glyph:'lakeDocumentEdit',fallback:'编辑文件',stage:'调整内容'},
  integration:{verb:'调用',unit:'个工具',glyph:'lakeServiceCall',fallback:'调用工具',stage:'处理服务请求'},
  task:{verb:'更新',unit:'项任务',glyph:'listTasks',fallback:'更新任务',stage:'更新进度'},
};
const desktop:ActionPresentation={verb:'执行',unit:'次桌面操作',glyph:'lakeDesktopScan',fallback:'执行桌面操作',stage:'处理界面'};
const actionFor=(call:Call)=>call.kind==='integration'&&call.displayTarget==='desktop'?desktop:actions[call.kind];
export const codexOperationGlyph=(call:Call)=>actionFor(call).glyph;
const integrationStages=[
  [/^(get|list|query|search|find|fetch|read|lookup|describe)(?:[_-]|$)/i,'查询信息'],
  [/^(check|inspect|verify|validate|observe|compare)(?:[_-]|$)/i,'核对结果'],
  [/^(create|update|write|edit|save|append|patch|delete|remove|set|insert|replace|modify|upsert)(?:[_-]|$)/i,'变更内容'],
] as const;

function callPrefix(call:Call,live:boolean){
  return call.status==='running'?(live?'正在':'待确认 · '):call.status==='completed'?'已':
    call.status==='failed'?'失败 · ':call.status==='stopped'?'已停止 · ':'待确认 · ';
}

function callVerb(call:Call,live:boolean){
  return callPrefix(call,live)+actionFor(call).verb;
}

function liveCallLabel(call:Call){
  const action=actionFor(call),prefix=callPrefix(call,true);
  if(call.kind==='command')return prefix+(shellDescription(call.text)??action.fallback);
  if(action===desktop)return prefix+action.fallback;
  const target=call.text.trim().split(/\r?\n/,1)[0]?.trim();
  if(!target||target==='内容已隐藏'||target===action.fallback)return prefix+action.fallback;
  const known=call.kind==='integration'&&Object.hasOwn(toolLabels,target)?toolLabels[target]:undefined;
  if(known)return prefix+known;
  const name=call.kind==='read'||call.kind==='edit'?target.split(/[/\\]/).filter(Boolean).at(-1)??target:target;
  return `${prefix}${action.verb} ${name}`;
}

export function callSubstepLabel(call: Call, live: boolean): string {
  if (call.status === 'completed') return completedCallPhrase(call);
  return live && call.status === 'running' ? runningStageLabel(call) : completedCallPhrase(call);
}

function groupLabel(calls:Call[],live:boolean){
  const counts=new Map<string,number>();
  for(const call of calls){
    const key=callVerb(call,live)+'|'+actionFor(call).unit;
    counts.set(key,(counts.get(key)??0)+1);
  }
  return [...counts].map(([key,count])=>{const [action,unit]=key.split('|');return action+' '+count+' '+unit;}).join('，');
}

function operationStage(call:Call){
  const action=actionFor(call);
  if(call.kind!=='integration'||action===desktop)return action.stage;
  // Classify identifier verbs across integrations without displaying tool or resource names.
  const tool=/^(?:mcp__[a-z0-9_-]+?__|[a-z0-9_.-]+\s+\/\s+)?([a-z][a-z0-9_-]*)$/i.exec(call.text.trim())?.[1];
  return (tool&&integrationStages.find(([pattern])=>pattern.test(tool))?.[1])||action.stage;
}

const completedIntegrationLabels:Record<string,string>={
  WebSearch:'已搜索网页',web_search:'已搜索网页',search_web:'已搜索网页',
  WebFetch:'读取了网页',web_fetch:'读取了网页',fetch_url:'读取了网页',
  list_assets:'查找了资源',
  inspect_host:'检查了主机状态',observe_host:'检查了主机状态',
  inspect_postgres:'检查了 PostgreSQL 状态',
  query_kubernetes:'查询了集群状态',observe_cluster:'查询了集群状态',
  query_grafana:'查询了监控指标',
};

function externalIntegrationName(raw:string){
  return /^mcp__(?!lake__)([a-z0-9_-]+)__/i.exec(raw)?.[1]
    ??/^([A-Za-z0-9_.-]+)\s+\/\s+/.exec(raw)?.[1];
}

export function completedCallPhrase(call:Call):string{
  if(call.kind==='command')return '运行了命令';
  if(call.kind==='read')return '读取了文件';
  if(call.kind==='edit')return '编辑了文件';
  if(call.kind==='integration'){
    if(call.displayTarget==='desktop')return '执行了桌面操作';
    const raw=call.text.trim().split(/\r?\n/,1)[0]?.trim()??'';
    const integration=externalIntegrationName(raw);
    if(integration)return `已使用 ${integration} 集成`;
    const normalized=raw.startsWith('mcp__lake__')?raw.slice('mcp__lake__'.length):raw;
    if(normalized&&Object.hasOwn(completedIntegrationLabels,normalized))return completedIntegrationLabels[normalized]!;
    if(normalized&&Object.hasOwn(toolLabels,normalized))return `已${toolLabels[normalized]!}`;
    return `已${operationStage(call)}`;
  }
  return `已${actionFor(call).stage}`;
}

export function completedStageSummary(calls:Call[]):string{
  const phrases:string[]=[];
  for(const call of calls){
    const phrase=completedCallPhrase(call);
    if(!phrases.includes(phrase))phrases.push(phrase);
    if(phrases.length>=3)break;
  }
  let text='';
  for(let i=0;i<phrases.length;i++){
    const phrase=phrases[i]!;
    if(/^已使用 .+ 集成$/.test(phrase)&&phrases[i+1]==='运行了命令'){
      text+=(text?'，':'')+`${phrase}运行了命令`;
      i++;
      continue;
    }
    if(text.endsWith('运行了命令')&&phrase.startsWith('已'))text+=phrase;
    else text+=(text?'，':'')+phrase;
  }
  return text||'运行了命令';
}

export function runningStageLabel(call:Call):string{
  if(call.kind==='command'){
    const cmd=call.text.trim().split(/\r?\n/,1)[0]?.trim()??'';
    if(cmd&&!['内容已隐藏','运行命令','Bash','shell','terminal_execute_command'].includes(cmd))return `正在运行 ${cmd}`;
    return `正在${shellDescription(call.text)??'运行命令'}`;
  }
  if(call.kind==='read'){
    const target=call.text.trim().split(/\r?\n/,1)[0]?.trim()??'';
    const leaf=target.split(/[/\\]/).filter(Boolean).at(-1);
    if(leaf&&!['内容已隐藏','读取文件','Read','read','read_file'].includes(leaf))return `正在读取 ${leaf}`;
    return '正在查阅资料';
  }
  if(call.kind==='edit'){
    const target=call.text.trim().split(/\r?\n/,1)[0]?.trim()??'';
    const leaf=target.split(/[/\\]/).filter(Boolean).at(-1);
    if(leaf&&!['内容已隐藏','编辑文件','Edit','edit','edit_file','Write','write','write_file'].includes(leaf))return `正在编辑 ${leaf}`;
    return '正在调整内容';
  }
  if(call.kind==='integration'){
    if(call.displayTarget==='desktop')return '正在执行桌面操作';
    const raw=call.text.trim().split(/\r?\n/,1)[0]?.trim()??'';
    const integration=externalIntegrationName(raw);
    if(integration)return `正在使用 ${integration} 集成`;
    const normalized=raw.startsWith('mcp__lake__')?raw.slice('mcp__lake__'.length):raw;
    if(normalized&&Object.hasOwn(toolLabels,normalized))return `正在${toolLabels[normalized]!}`;
    return `正在${operationStage(call)}`;
  }
  return `正在${actionFor(call).stage}`;
}

function OperationIcon({call,active=false}:{call:Call;active?:boolean}){
  return <CodexOperationIcon glyph={codexOperationGlyph(call)} active={active}/>;
}

export function CodexOperationIcon({glyph,active=false}:{glyph:GlyphName;active?:boolean}){
  return <span className="codex-operation-icon" data-glyph={glyph} data-active={active||undefined} aria-hidden="true">
    <Glyph name={glyph} size={18}/>
  </span>;
}

function ToolGroup({calls,live,activeId,motionId,stageSummary,animateStageChange,trailingCursor}:{calls:Call[];live:boolean;activeId?:string;motionId?:string;stageSummary:boolean;animateStageChange:boolean;trailingCursor?:LakeAvatarName}){
  const featured=calls.find(call=>call.id===activeId)??calls.filter(call=>call.status==='running').at(-1)??calls.at(-1)!;
  const [details,setDetails]=useState<'closed'|'live'|'saved'>('closed');
  const open=details!=='closed';
  const bodyId=useId();
  const list=useRef<HTMLUListElement>(null);
  useLayoutEffect(()=>{
    const body=list.current;
    if(!body||details!=='live')return;
    // Keep subsequent streamed rows inside the viewport the reader opened.
    body.style.blockSize=body.getBoundingClientRect().height+'px';
    const scroll=bindConversationFollow(body,{following:true});
    scroll.follower.jump();
    return ()=>{scroll.dispose();body.style.removeProperty('block-size');};
  },[details]);
  const isRunning=stageSummary&&featured.id===activeId;
  const label=stageSummary?(isRunning?runningStageLabel(featured):completedStageSummary(calls)):live?liveCallLabel(featured):groupLabel(calls,false);
  const fadeLabel=stageSummary&&isRunning&&label.length>16;
  return <div className="codex-tool-group">
    <button type="button" title={label} aria-expanded={open} aria-controls={bodyId} className="codex-group-toggle" data-summary={stageSummary?'stage':undefined}
      data-running={isRunning?'true':undefined} data-fade={fadeLabel||undefined}
      data-stage-transition={animateStageChange||undefined} onClick={()=>setDetails(open?'closed':live?'live':'saved')}>
      <OperationIcon key={stageSummary?actionFor(featured).glyph:undefined} call={featured} active={featured.id===motionId}/>
      <span key={stageSummary?label:undefined} className="codex-group-label">{isRunning?<StatusText active={featured.id===motionId} text={label}/>:label}</span>{trailingCursor&&<SpecialistReplyCursor avatar={trailingCursor}/>}<Glyph name="chevron" size={13} className="codex-group-chevron"/>
    </button>
    <ul ref={list} id={bodyId} hidden={!open} aria-label="调用明细" tabIndex={details==='live'?0:undefined} className={details==='live'?'codex-live-details':undefined}>{open&&calls.map(call=>{
      const body=call.text==='内容已隐藏'?'旧记录未保存可展示的正文':call.text;
      const verb=callVerb(call,live);
      const multiline=body.includes('\n');
      const active=call.id===activeId;
      return <li key={call.id} data-kind={call.kind} data-status={call.status} aria-current={active?'step':undefined}>
        <OperationIcon call={call} active={active&&call.id===motionId}/>
        <div className="codex-call-body">
          <span className="codex-call-label" title={multiline?undefined:`${verb} ${body}`}>{verb}{!multiline&&` ${body}`}</span>
          {multiline&&<pre className="codex-call-script" tabIndex={0} aria-label="执行记录正文">{body}</pre>}
          {call.output&&<pre className="codex-call-output">{call.output}</pre>}
        </div>
      </li>;
    })}</ul>
  </div>;
}
function TaskEvent({call}:{call:Call}){
  const {taskState,createdTask,status,text}=call;
  let prefix:string,suffix:string|undefined;
  if(taskState==='completed'){
    prefix='将';
    suffix='标记为已完成';
  }else if(taskState==='removed'){
    prefix='移除了';
  }else if(taskState){
    prefix=createdTask?'添加了':'将';
    if(!createdTask)suffix=taskState==='in_progress'?'标记为进行中':'标记为待处理';
  }else{
    prefix={failed:'任务更新失败',running:'正在更新任务',stopped:'任务更新已停止',unknown:'任务状态待确认',
      completed:createdTask?'添加了任务':'更新了任务'}[status];
  }
  return <div className="codex-task-event"><Glyph name={actions.task.glyph} size={15}/><span>{prefix}</span>
    <span className="codex-task-chip">{taskState&&<span className="codex-task-mark" data-state={taskState} aria-hidden="true">
      {taskState==='completed'&&<Glyph name="check" size={8}/>}
    </span>}{text}</span>{suffix&&<span>{suffix}</span>}
  </div>;
}

export function CodexActivity({items,live=false,animateInitial,finishPending=false,reportText,cursorAvatar,stageTextFirst=false,stageSummary=false,animateOperations=true}:{items:CodexActivityItem[];live?:boolean;animateInitial?:boolean;finishPending?:boolean;reportText?:string;cursorAvatar?:LakeAvatarName;stageTextFirst?:boolean;stageSummary?:boolean;animateOperations?:boolean}){
  const groups:(CodexActivityItem|Call[])[]=[];
  let latestProse:CodexActivityItem|undefined;
  let currentCall:Call|undefined;
  let lastCallGroup:Call[]|undefined;
  let activeId:string|undefined;
  for(const item of items){
    if(item.kind==='text'){
      if(!item.text.trim()||item.text.trim()===reportText?.trim())continue;
      groups.push(item);
      latestProse=item;
      // Public prose takes over the live stage. A later call can start it again.
      if(stageSummary){currentCall=undefined;activeId=undefined;}
    }else if(item.kind==='task')groups.push(item);
    else {
      currentCall=item;
      if(live&&item.status==='running')activeId=item.id;
      const last=groups.at(-1);
      if(Array.isArray(last)){last.push(item);lastCallGroup=last;}
      else{lastCallGroup=[item];groups.push(lastCallGroup);}
    }
  }
  // The bounded transcript can evict the first call of a still-visible group.
  // Keep its disclosure mounted while any of that group's calls remain.
  const previousGroups=useRef(new Map<string,string>());
  const keys=new Map<string,string>();
  for(const group of groups){
    if(!Array.isArray(group))continue;
    const first=group[0]!.id;
    const key=group===groups[0]?(previousGroups.current.get(first)??first):first;
    for(const call of group)keys.set(call.id,key);
  }
  useLayoutEffect(()=>{previousGroups.current=keys;});
  if(!groups.length)return null;

  // Keep the latest successful stage in motion until public prose resumes.
  // Only an in-flight call is current inside the expanded operation list.
  const motionId=live&&animateOperations?activeId??(stageSummary&&currentCall?.status==='completed'?currentCall.id:undefined):undefined;
  const transitionStage=stageSummary&&live&&animateOperations;

  // Some adapters send a stage's calls before its public text. Put the late
  // text above that block without changing the call groups or their keys.
  let rows=groups;
  const first=groups[0]!;
  if(stageTextFirst&&latestProse&&(Array.isArray(first)||first.kind!=='text')){
    rows=[];
    let start=0;
    groups.forEach((group,index)=>{
      if(Array.isArray(group)||group.kind!=='text')return;
      rows.push(group,...groups.slice(start,index));
      start=index+1;
    });
    rows.push(...groups.slice(start));
  }
  return <div className="codex-activity" aria-label="专员执行记录">{rows.map(group=>{
    if(Array.isArray(group)){
      return <ToolGroup key={keys.get(group[0]!.id)} calls={group} live={live} activeId={activeId} motionId={motionId} stageSummary={stageSummary}
        animateStageChange={transitionStage&&group===lastCallGroup} trailingCursor={live&&!latestProse&&group===lastCallGroup?cursorAvatar:undefined}/>;
    }
    // The caller owns the current cursor. Tool timers can pause separately.
    if(group.kind==='text'){
      const current=group===latestProse;
      return <AssistantMarkdown key={group.id} reveal={live&&current} animateInitial={current&&animateInitial} finishPending={current&&finishPending} paceBursts cursorAvatar={current?cursorAvatar:undefined}>{group.text}</AssistantMarkdown>;
    }
    return <TaskEvent key={group.id} call={group}/>;
  })}</div>;
}

/** Keep the same recorded calls as the live process becomes a report. */
export function SpecialistExecutionProcess({collapse=false,connected=true,onInspect,report,renderHeader,children,...activity}:Omit<ComponentProps<typeof CodexActivity>,'reportText'|'stageSummary'>&{
  collapse?: boolean;
  connected?: boolean;
  onInspect?: ()=>void;
  report?: Pick<Message,'id'|'text'|'author'>;
  renderHeader?:(metadata?:ReactNode,mergedBackend?:boolean)=>ReactNode;
  children?:ReactNode;
}){
  const id=useId(),body=useRef<HTMLDivElement>(null);
  const [expandedReport,setExpandedReport]=useState<string>();
  const {footer}=useContext(ReplyProcessContext);
  const open=!collapse||!!report&&expandedReport===report.id;

  const inline=!!renderHeader;
  const metadata=collapse&&<ReplyFooter inline={inline} duration={specialistElapsed(report?.author?.durationMs)}
    status={report&&footer?.reportId===report.id?footer.status:undefined}
    backend={inline?report?.author?.execution:undefined}
    action={{controls:id,expanded:open,taskId:report?.author?.taskId,sessionId:report?.author?.sessionId,
      label:report?.author?.name?`查看${report.author.name}的执行过程`:undefined,
      onClick:()=>{onInspect?.();setExpandedReport(open?undefined:report?.id);}}}/>;
  return <>
    {renderHeader?.(metadata,collapse&&inline&&!!report?.author?.execution)}
    <PilotReportFold id={id} bodyRef={body} open={open} automatic={false}
      connected={connected} immediate={collapse} stripHidden={!collapse||inline} strip={inline?undefined:metadata}>
      <ExecutionDetailsOpen.Provider value={open}>
        {children??<CodexActivity {...activity} reportText={report?.text} stageSummary/>}
        <PilotCoordinationRecords reportId={report?.id}/>
      </ExecutionDetailsOpen.Provider>
    </PilotReportFold>
  </>;
}
