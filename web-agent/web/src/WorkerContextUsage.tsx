import {externalAgentName,type AgentExecutionSummary,type WorkerContextUsage} from '../../shared/external-agents';
import type {WorkSession} from '../../shared/contracts';
import {ContextUsageRing} from './ContextUsageRing';
import {DisclosureSummary} from './DisclosureSummary';

const fullCount=new Intl.NumberFormat('zh-CN');
const compactCount=new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1});
const percentFormat=new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:1});
const tokenText=(count:number)=>`${fullCount.format(count)} tokens`;
const measurementLabel=(usage:WorkerContextUsage)=>usage.basis==='window'?'窗口已用':'最近请求输入';
const occupancyRatio=(usage?:WorkerContextUsage)=>usage?.windowTokens?usage.usedTokens/usage.windowTokens:undefined;
const measuredAt=(at:string)=>new Date(at).toLocaleString('zh-CN',{hour12:false});

function formatOccupancy(usage:WorkerContextUsage){
 const ratio=occupancyRatio(usage);
 if(ratio===undefined)return `${compactCount.format(usage.usedTokens)} tokens`;
 return ratio>0&&ratio<0.001?'<0.1%':percentFormat.format(ratio);
}

export function WorkerContextIndicator({usage,id,status}:{usage?:WorkerContextUsage;id:string;status?:WorkSession['status']}){
 const ratio=occupancyRatio(usage);
 let label='上下文 暂无实测';
 if(usage){
  const measurement=measurementLabel(usage);
  label=usage.windowTokens
   ? `上下文 ${formatOccupancy(usage)} · ${measurement} ${fullCount.format(usage.usedTokens)} / ${tokenText(usage.windowTokens)}`
   : `上下文 · ${measurement} ${tokenText(usage.usedTokens)} · 窗口未回传`;
 }
 return <span className="worker-context-indicator ai-context-usage" data-session-status={status} title={label}>
  <ContextUsageRing percent={ratio===undefined?undefined:ratio*100} size={18}/>
  <span className="visually-hidden" id={id}>{label}</span>
 </span>;
}

export function WorkerContextDetails({execution}:{execution?:AgentExecutionSummary}){
 const usage=execution?.context,history=execution?.contextHistory??[];
 if(!usage&&!history.length)return <div className="worker-context-details worker-context-unmeasured">模型上下文 <span>暂无实测</span></div>;
 const fraction=occupancyRatio(usage);
 const meter=fraction===undefined?undefined:Math.min(100,fraction*100);
 const windowLabel=execution?.backend.kind==='native'?'配置窗口':'模型窗口';
 const summary=usage?formatOccupancy(usage):'暂无实测';
 return <details className="worker-context-details">
  <DisclosureSummary className="worker-context-heading">模型上下文 <span>{summary}</span></DisclosureSummary>
  {meter!==undefined&&<div className="worker-context-meter" role="progressbar" aria-label="任务上下文占用" aria-valuemin={0} aria-valuemax={100}
   aria-valuenow={meter} aria-valuetext={summary}><span style={{width:`${meter}%`}}/></div>}
  {usage&&<dl className="worker-context-metrics">
   <div><dt>{measurementLabel(usage)}</dt><dd>{tokenText(usage.usedTokens)}</dd></div>
   <div><dt>{windowLabel}</dt><dd>{usage.windowTokens?tokenText(usage.windowTokens):'窗口未回传'}</dd></div>
   {usage.windowTokens&&<div><dt>{usage.basis==='window'?'窗口余量':'按输入计算的余量'}</dt><dd>{tokenText(Math.max(0,usage.windowTokens-usage.usedTokens))}</dd></div>}
   {usage.outputTokens!==undefined&&<div><dt>最近请求输出</dt><dd>{tokenText(usage.outputTokens)}</dd></div>}
  </dl>}
  {usage?.measuredAt&&<time className="worker-context-time" dateTime={usage.measuredAt}>测量于 {measuredAt(usage.measuredAt)}</time>}
  {!!history.length&&<section className="worker-context-history" aria-label="历史上下文">
   <h4>历史上下文</h4>
   <ul>{[...history].reverse().map(({id,agent,model,context})=><li key={id}>
    <span>{externalAgentName(agent)}{model&&<> · {model}</>}</span>
    <span>{measurementLabel(context)} {fullCount.format(context.usedTokens)}
     {context.windowTokens?` / ${tokenText(context.windowTokens)}`:' tokens'}</span>
    {context.measuredAt&&<time dateTime={context.measuredAt}>{measuredAt(context.measuredAt)}</time>}
   </li>)}</ul>
  </section>}
 </details>;
}
