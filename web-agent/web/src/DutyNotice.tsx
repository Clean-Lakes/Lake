import {useEffect, useId, useRef, useState, type ReactNode} from 'react';
import type {SpecialistReplyAuthor} from '../../shared/contracts';
import {Glyph, ResourceIcon} from './Icons';
import {ReplyIdentity} from './ReplyIdentity';
import {sshMetricName} from './localDutyModel';
import {buildSpecialistDualSummary} from './specialistReportSummary';
import type {DutyChatCard} from './dutyChat';
import {ConversationReadMarker} from './ConversationReadMarker';
import {canAnimateControls} from './controlMotion';
import type {DutyWorkspace} from './useLocalDuties';

function stamp(value:string) {
  const then=new Date(value);
  if (!Number.isFinite(then.getTime())) return '';
  return then.toLocaleString('zh-CN',{
    ...(then.toDateString()!==new Date().toDateString() && {month:'numeric',day:'numeric'}),
    hour:'2-digit',minute:'2-digit',hourCycle:'h23',
  });
}

function elapsed(start:string, end:string) {
  const minutes=Math.floor((Date.parse(end)-Date.parse(start))/60_000);
  if (!Number.isFinite(minutes) || minutes<0) return '';
  if (!minutes) return '不足 1 分钟';
  const hours=Math.floor(minutes/60);
  return [hours && hours+' 小时',minutes%60 && minutes%60+' 分钟'].filter(Boolean).join(' ');
}

function excerpt(report:string) {
  const text=buildSpecialistDualSummary(report)?.concise??report;
  const line=text.split(/\r?\n/).find(s=>s.trim()&&!/^\s*(?:#|\x60\x60\x60|\|)/.test(s));
  const plain=line?.replace(/^\s*[-*>]\s+/,'').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/[*\x60]/g,'').trim();
  return plain && plain.length>90?plain.slice(0,89)+'…':plain;
}

export type DutyRailVisit=Pick<DutyWorkspace,'railTarget'|'onRailTargetHandled'|'onReportSeen'> & {onInspect?:()=>void};

function useDutyJump({railTarget,onRailTargetHandled,onInspect}:DutyRailVisit) {
  const surface=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if (!railTarget) return;
    // Allow the conversation to finish restoring its scroll position first.
    const frame=requestAnimationFrame(()=>{
      if (!surface.current?.isConnected) return;
      onInspect?.();
      const fromNotification='noticeId' in railTarget;
      surface.current.scrollIntoView({block:fromNotification?'center':'start',behavior:'instant'});
      onRailTargetHandled?.(railTarget);
      if (fromNotification && canAnimateControls()) {
        const tint='color-mix(in srgb,var(--info) 16%,var(--surface-subtle))';
        surface.current.querySelector('.duty-notice,.duty-recovered')?.animate?.(
          [{backgroundColor:tint},{backgroundColor:tint,offset:0.35},{}],1400);
      }
    });
    return ()=>cancelAnimationFrame(frame);
  },[railTarget,onInspect,onRailTargetHandled]);
  return surface;
}

// Only the actual report body (or its visible excerpt below) counts as read.
export function DutyReportText({visit,report,children}:{
  visit:DutyRailVisit;report:NonNullable<DutyChatCard['report']>;children:ReactNode;
}) {
  // An expanded report must not intercept a click targeting its parent card.
  const surface=useDutyJump({...visit,railTarget:visit.railTarget?.reportId?visit.railTarget:undefined});
  return <div ref={surface}>
    {children}
    {visit.onReportSeen&&<ConversationReadMarker session={report.sessionId} state={{cursor:report.id,seenCursor:''}}
      surface={surface} onSeen={visit.onReportSeen}/>}
  </div>;
}

export function DutyNotice({card,createdAt,onAsk,onSpecialist,children,visit}:{
  card:DutyChatCard;createdAt:string;onAsk?:()=>void;
  onSpecialist?:(author:SpecialistReplyAuthor)=>void;children?:ReactNode;visit?:DutyRailVisit;
}) {
  const [expanded,setExpanded]=useState(!!visit?.railTarget?.reportId);
  const preview=useRef<HTMLSpanElement>(null);
  const target=visit?.railTarget;
  const surface=useDutyJump({...visit,railTarget:target?.reportId?undefined:target});
  useEffect(()=>{if(target?.reportId)setExpanded(true);},[target]);
  const panelId=useId();
  const {notice:n,author,status,progress,updatedAt,report}=card;
  const metric=n.sshMetric;
  const subject=metric?sshMetricName[metric]+'使用率':n.title;
  const recovered=status==='已恢复';
  const unknown=status==='状态未知';
  const reading=Number.isFinite(n.value)?n.value+'%':undefined;
  const duration=elapsed(n.startsAt,updatedAt);
  const tone=recovered?'good':status==='严重告警'?'critical':
    ['已超限','仍超限','告警中'].includes(status)?'warning':'neutral';
  const summary=report&&!recovered?excerpt(report.text):undefined;
  const ask=onAsk&&<button type="button" className="duty-ask" onClick={onAsk} title={'追问'+author.name}>
    <Glyph name="return" size={15}/>追问专员
  </button>;
  const identity=<ReplyIdentity author={author} identity={{name:'Lake',pilot:true}}
    onSpecialist={author.channelSessionId||author.workerId?onSpecialist:undefined}
    metadata={<><span className="duty-author-tag">自动值守</span><time dateTime={createdAt}>{stamp(createdAt)}</time></>}/>;
  if (n.kind==='recovered') return <div ref={surface} className="ai-chat-message ai-role-assistant duty-chat" data-duty-notice="recovered">
    {identity}
    <div className="duty-recovered">
      <span><Glyph name="check" size={15}/>告警已恢复</span>
      <span>{n.resourceName} · {subject}{reading?' '+reading:''}{n.instance?' · '+n.instance:''}</span>
      {ask}
    </div>
  </div>;
  return <div ref={surface} className="ai-chat-message ai-role-assistant duty-chat" data-duty-notice={n.kind}>
    {identity}
    <article className="duty-notice" data-tone={tone} aria-label={n.resourceName+' · '+subject+' · '+author.name}>
      <header>
        <strong><ResourceIcon kind={metric?'ssh':'grafana'} size={17}/>{n.resourceName}</strong>
        <span className="duty-notice-status" role="status">
          <Glyph name={recovered?'check':tone==='neutral'?'circleAlert':'alert'} size={14}/>{status}
        </span>
      </header>
      <div className="duty-observation">
        <span>{subject}{metric&&<b>{unknown?'未知':reading??'—'}</b>}</span>
        {metric&&n.threshold!==undefined&&<span>阈值 {n.strict?'>' :'≥'} {n.threshold}%</span>}
        {!metric&&n.instance&&<span>{n.instance}</span>}
        {duration&&!unknown&&(recovered||tone==='warning'||tone==='critical')&&
          <span>{recovered?'共持续':'持续'}{duration.startsWith('不足')?'':' '}{duration}</span>}
      </div>
      {unknown&&<p>{metric&&reading?'最后一次采样为 '+stamp(updatedAt)+'，'+subject+' '+reading+'。':'暂时无法确认当前告警状态。'}</p>}
      {(progress||summary)&&<p>
        {progress}
        {report&&summary&&<>{progress?' · ':''}<time dateTime={report.createdAt}>{stamp(report.createdAt)} 报告</time>　<span ref={preview}>{summary}</span>
          {!expanded&&visit?.onReportSeen&&<ConversationReadMarker session={report.sessionId}
            state={{cursor:report.id,seenCursor:''}} surface={preview} onSeen={visit.onReportSeen}/>}
        </>}
      </p>}
      <div className="duty-notice-actions">
        {ask}
        <button type="button" aria-expanded={expanded} aria-controls={panelId} onClick={()=>setExpanded(!expanded)}>
          <Glyph name="document" size={15}/>{expanded?'收起详情':report?'查看报告':progress==='排查中'?'查看进度':'查看记录'}
          <Glyph name="chevron" size={13}/>
        </button>
        <time dateTime={updatedAt}>{metric?(recovered?'恢复采样':unknown?'上次采样':'最近采样'):'更新于'} {stamp(updatedAt)}</time>
      </div>
      <div id={panelId} className="duty-notice-details" hidden={!expanded}>
        {expanded&&<>
          <div>{stamp(n.startsAt)} 触发 · {n.title}{n.critical?' · 严重告警':''}</div>
          {n.resolvedAt&&<div>{stamp(n.resolvedAt)} 告警已恢复</div>}
          {children}
        </>}
      </div>
    </article>
  </div>;
}
