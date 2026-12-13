import {DutyNotice,DutyReportText,type DutyRailVisit} from './DutyNotice';
import {dutyChat} from './dutyChat';
import type {DutyWorkspace} from './useLocalDuties';
import {SpecialistExecutionProcess} from './CodexActivity';
import {SpecialistStepRecords} from './SpecialistStepRecords';
import {isNativeAgentSource} from '../../shared/runtime-compat';
import {conversationActivity,conversationAvatarMotion,type AvatarMotion} from './superAgentPresentation';
import {ReplyIdentity,type AssistantIdentity} from './ReplyIdentity';
import type {SpecialistReplyAuthor,SuperTask,SuperWorkspace} from '../../shared/contracts';
import {PilotSpecialistConversation} from './PilotSpecialistConversation';
import {LakeUnifiedSpecialistReply} from './LakeUnifiedSpecialistReply';
import type {JointSummaryProgress} from './unifiedSpecialistModel';
import {prepareResourceNicknameResolver,type ResourceNicknameLookup} from './resourceDisplay';
import {pilotWorkerFailure} from './superPilotActivity';
import type {SubscribePilotWorkerEvents} from './PilotWorkspace';
import {PilotReportGroup} from './PilotReportGroup';
import {PilotReportFoldScope} from './PilotReportFold';
import {PilotSummaryReply,PilotTaskConclusion} from './PilotSummaryReply';
import {pilotReportParticipants,pilotSpecialistCount,redundantJointReports,type PilotSpecialistParticipant} from './pilotReportGroups';
import {hasTaskProcess,SpecialistProcessLink} from './SpecialistProcessLink';
import {ReplyExecutionSource,TaskExecutionRecords} from './TaskExecutionRecords';
import {usePilotSpecialistRows} from './usePilotSpecialistRows';
import {useGroupTranscriptHistory} from './useGroupTranscriptHistory';
import {PilotConversationProgress} from './PilotConversationProgress';
import {pendingUserSupplements} from "./messageQueue";
import {canonicalGoalForExecution} from './sessionInspectorModel';
import {MiniBoxCompletionNotice} from './MiniBox';
import {hasMultipleMiniResources,isTerminalCommand} from './miniBoxModel';
import {UserMessageCopy,type UserMessageProcess} from './UserMessageCopy';
import {LakeAIAnswer} from './LakeAIAnswer';
import {BlurCrossfade} from './components/ui/blur-crossfade';
import {buildSpecialistDualSummary,type SpecialistSummaryView} from './specialistReportSummary';
import {SpecialistSummarySwitch} from './SpecialistSummarySwitch';
import {ReplyProcessHeader} from './ReplyFooter';
import {MemoryAccessSummary} from "./MemoryAccessSummary";
import type {MemoryAccess} from "../../shared/contracts";
import {PlanReference,planMarkdown} from './PlanMode';
import {conversationPlanEntry} from './planConversation';
import {workerTranscriptCards,workerConversationTurns,isDeliveredWorkerInterim} from './workerTranscript';
import {completedTurnInterimIds,isAssistantProse,trailingTurnReplyId} from './completedTurnProse';
import {SettledReply} from './SettledReply';
import {pilotReplyContinuations,replyRoleBreaks} from './replyGrouping';
import {isTaskConclusion,pilotDelegationPresentation,pilotHandoffInterimIds,pilotSummarySlots,recoveredRouteFailures,taskAcknowledgements,type PilotSummarySlot} from './routeDispatchPresentation';
import {OperationOutcomes} from './OperationOutcomes';
import {MessageText} from './MessageText';
import {specialistReportMarkdown} from './assistantProse';
import {ExternalMessageBadge} from './ExternalMessageBadge';
import {StrategyCorrectionCard} from './StrategyCorrectionCard';
import {MessageAttachments} from './MessageAttachments';
import {DeferredDisclosure,DisclosureSummary} from './DisclosureSummary';
import type {Components} from 'react-markdown';
import {AttachmentApproval,attachmentApprovalInfo} from './AttachmentApproval';
import {FileOperationApproval,fileApprovalInfo} from './FileOperationApproval';
import {OperationApproval} from './OperationApproval';
import {approvalPresentation} from './approvalPresentation';
import {AppSelect} from "./AppSelect";
import {sreConversationRoles} from './sreConversationRoles';
import {SRERoleMessage} from './SRERoleMessage';
import {SREEventHistory} from './SREEventHistory';
import type {SRETask} from '../../shared/contracts';
import {Glyph} from './Icons';
import type {SREPlanStep} from '../../shared/contracts';
import { AgentQuestion } from "./AgentQuestion";
import { ReplyDuration } from "./ReplyDuration";
import {TurnExecutionDetails} from "./TurnExecutionDetails";
import {turnStatus} from './turnStatus';
import { timingForTurn } from "./replyDurationState";
import {displayAiError,isConversationInterruption,isContextCompactionFailure,isSuperBudgetPause} from "./aiErrors";
import Markdown from "react-markdown";
import {MarkdownCodeBlock} from './MarkdownCodeBlock';
import {replyInfoComponents} from './ReplyInfoElements';
import remarkGfm from "remark-gfm";
import {ReplyDetailsSummary} from './ReplyDetailsSummary';
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { AIImage, AICard, AIView, AIPreset, TextFileAttachment, SessionSnapshot, TerminalSession } from "../../shared/contracts";
import {AssistantMarkdown, ObjectReferencesProvider, ReplyReferenceScope} from './AssistantMarkdown';
import { isCompactionFallbackEntry, isCompactionFailureEntry, orderedTranscript, replySourceMessageId, transcriptGroups, transcriptTurns } from "./timeline";
import { FileChanges } from "./FileChanges";
import { hasCurrentTaskProgress, TaskProgress } from "./TaskProgress";
import { isFileChangeCard } from "./file-changes-model";
import { sameCard } from "./cardEquality";
import { ThinkingTimeline } from "./ThinkingTimeline";
import {conversationDisplayGroups,currentProgressGroupId,type ConversationGroup} from './conversation-progress-model';
import {conversationPreview} from './conversationPreview';
import { PermissionSettings, permissionDefaults } from "./PermissionSettings";
import { api, readableError } from "./api";
import { ImportResourceRows } from "./ResourceImport";
import { AgentTaskList } from "./AgentTaskList";
import { ConversationDirectory, conversationDirectoryItems, conversationTurnId } from "./ConversationDirectory";
import {PilotTaskReferenceChip,type PilotTaskDirectoryData} from "./PilotTaskDirectory";

function Chart({ card }: { card: AICard }) {
  const data = card.data as { type?: string; title?: string; labels: string[]; values?: number[]; series?: Array<{ name?: string; values: number[] }> };
  const series = data.series?.length ? data.series : [{ name: card.title || "数值", values: data.values ?? [] }];
  const values = series.flatMap(series => series.values);
  const max = Math.max(1, ...values.map(Math.abs));
  const colors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)"];
  const count = data.labels.length;
  const pie = data.type === "pie" || data.type === "doughnut";
  const total = series[0]!.values.reduce((sum, value) => sum + Math.max(0, value), 0);
  let angle = -Math.PI / 2;
  return <figure className="ai-chart"><figcaption>{card.title || "数据图表"}</figcaption><svg viewBox="0 0 640 290" role="img" aria-label={card.title || "数据图表"}>
    {pie ? series[0]!.values.map((value, i) => { const start = angle; angle += Math.max(0, value) / (total || 1) * Math.PI * 2; const end = angle; const x = (a: number) => 320 + 112 * Math.cos(a); const y = (a: number) => 140 + 112 * Math.sin(a); return value >= total ? <circle key={i} cx={320} cy={140} r={112} fill={colors[i % colors.length]}><title>{data.labels[i]}：{value}</title></circle> : <path key={i} d={`M320,140 L${x(start)},${y(start)} A112,112 0 ${end - start > Math.PI ? 1 : 0},1 ${x(end)},${y(end)} Z`} fill={colors[i % colors.length]}><title>{data.labels[i]}：{value}</title></path>; }) : <>
      <line x1={35} y1={240} x2={620} y2={240} stroke="var(--border)"/>
      {series.map((item, j) => data.type === "line" ? <polyline key={j} fill="none" stroke={colors[j % colors.length]} strokeWidth={3} points={item.values.map((value, i) => `${40 + i * 570 / Math.max(1, count - 1)},${230 - value / max * 200}`).join(" ")}/> : item.values.map((value, i) => <rect key={`${j}-${i}`} x={38 + i * 578 / count + j * 540 / count / series.length} y={value >= 0 ? 230 - value / max * 190 : 230} width={Math.max(1, 520 / count / series.length - 3)} height={Math.abs(value) / max * 190} fill={colors[j % colors.length]}><title>{data.labels[i]} · {item.name}：{value}</title></rect>))}
      {data.labels.slice(0, 24).map((label, i) => <text key={i} x={40 + i * 570 / Math.max(1, count - 1)} y={268} style={{fontSize:"var(--font-size-caption)"}} textAnchor="middle">{label.slice(0, 10)}</text>)}
    </>}
    {data.type === "doughnut" && <circle cx={320} cy={140} r={65} fill="var(--surface)"/>}
  </svg><details><DisclosureSummary>查看数据</DisclosureSummary><table><thead><tr><th>项目</th>{series.map((item, i) => <th key={i}>{item.name || "数值"}</th>)}</tr></thead><tbody>{data.labels.map((label, i) => <tr key={i}><td>{label}</td>{series.map((item, j) => <td key={j}>{item.values[i]}</td>)}</tr>)}</tbody></table></details></figure>;
}
const cardMarkdownComponents:Components={...replyInfoComponents,pre:MarkdownCodeBlock,summary:ReplyDetailsSummary,table:({node,...props})=><div className="markdown-table-scroll"><table {...props}/></div>};
const InterimReply = memo(function InterimReply({entryId, text}: {entryId: string; text: string}) {
  return <div data-conversation-entry={entryId} className="turn-process-prose reply-process-text">
    <div className="thinking-prose"><Markdown remarkPlugins={[remarkGfm]} skipHtml components={cardMarkdownComponents}>{text}</Markdown></div>
  </div>;
});
function CompactionNotice({message}:{message:string}) {
 return <div className="ai-compaction-notice" role="status"><Glyph name="alert" size={14}/><span>{displayAiError(message)}</span></div>;
}
export const Card = memo(function Card({ card, streaming, animateInitial = false,arrive=false,onOpenPlans,onOpenMemory,replySessionId,replyAt }: { card: AICard; streaming?:boolean; animateInitial?:boolean;arrive?:boolean;onOpenPlans?:()=>void;onOpenMemory?:()=>void;replySessionId?:string;replyAt?:string }) {
  const assistantText = ["text", "message"].includes(card.type);
  const isPlan=!!card.content?.trimStart().startsWith("<proposed_plan>");
  const content = card.type === "error" ? card.status === "cancelled" ? "已停止本轮" : displayAiError(card.content || "") : isPlan ? planMarkdown(card.content||"") : card.content;
  const visibleContent=content??"";
  if(card.type==='error'&&isContextCompactionFailure(card.content||''))return <CompactionNotice message={card.content||''}/>;
  if(card.type==='memory_access'){let entries:MemoryAccess[]=[];try{const parsed:unknown=JSON.parse(card.content||'[]');if(Array.isArray(parsed))entries=parsed.filter((entry):entry is MemoryAccess=>!!entry&&typeof entry.key==='string'&&Number.isInteger(entry.revision)&&['index','read','prepared'].includes(entry.kind))}catch{}return <MemoryAccessSummary entries={entries} onOpen={onOpenMemory}/>}
  if(card.type==='plan_reference')return <PlanReference state={(card.data as {state:'saved'|'writing'|'incomplete'}).state} onOpen={onOpenPlans}/>;
  if (card.type === "image") { const image = card.data as AIImage; return <figure className="ai-image"><img src={`data:${image.mimeType};base64,${image.base64}`} alt={image.name || "模型返回图片"}/><a href={`data:${image.mimeType};base64,${image.base64}`} download={image.name || `lake-image.${image.mimeType.split("/")[1]}`}>保存图片</a></figure>; }
  if (card.type === "thinking") return <details className="ai-thinking"><DisclosureSummary>思考过程 {card.status === "running" ? "· 正在生成" : ""}</DisclosureSummary><div>{card.content}</div></details>;
  if (card.type === 'strategy_correction') return <StrategyCorrectionCard card={card}/>;
  if (card.type === "chart") return <Chart card={card}/>;
  if (card.type === "diff") { const data = card.data as { before: string; after: string }; return <details className="ai-diff"><DisclosureSummary>文件变更 · {card.title}</DisclosureSummary><div className="ai-diff-columns"><pre>{data.before || "（新文件）"}</pre><pre>{data.after || "（空文件或删除）"}</pre></div></details>; }
  if (card.type === "operation") return <details className="ai-operation"><DisclosureSummary><span>{card.title}</span><small>{card.status === "pending" ? "等待确认" : card.status === "running" ? "执行中" : card.status === "failed" ? "未完成" : "已结束"}</small></DisclosureSummary><pre>{JSON.stringify(card.data, null, 2)}</pre>{card.content && <pre>{card.content}</pre>}</details>;
  return <div className={`ai-card ai-${card.type}`}>{assistantText ? <LakeAIAnswer
    sessionId={replySessionId} id={card.id} text={visibleContent} createdAt={replyAt||card.at}
    streaming={streaming!==false&&card.status==='running'}
    showActions={!!replySessionId&&card.status!=='running'}>
    <AssistantMarkdown
      reveal={streaming!==false&&card.status==="running"}
      animateInitial={animateInitial} finishPending={streaming!==false&&card.status==='completed'} arrive={arrive}>
      {visibleContent}
    </AssistantMarkdown>
   </LakeAIAnswer> : <div className="ai-markdown"><Markdown remarkPlugins={[remarkGfm]} skipHtml components={cardMarkdownComponents}>{visibleContent}</Markdown></div>}
   {card.status === "running" && !assistantText && <span className="ai-stream-dot"/>}</div>;
}, (previous, next) => previous.streaming===next.streaming&&previous.arrive===next.arrive&&sameCard(previous.card, next.card)&&previous.onOpenPlans===next.onOpenPlans&&previous.replySessionId===next.replySessionId&&previous.replyAt===next.replyAt);

// Execution rows have their own entrance. Reply prose opens inside this stable wrapper.
function ReplyArrival({entryId,arrive,continued=false,children}:{entryId:string;arrive:boolean;continued?:boolean;children:ReactNode}) {
  const [animate] = useState(arrive);
  return <div data-conversation-entry={entryId} className={`ai-response${continued?' is-reply-continuation':''}${animate?' reply-arrival':''}`}>{children}</div>;
}
function groupDutyTask(message:SessionSnapshot['messages'][number],session:SessionSnapshot['session'],workspace?:SuperWorkspace|null){
 const ref=message.taskReference;
 if(!ref||message.role!=='system'||!message.id.startsWith('duty_notice_')||message.sessionId!==session.id||
    session.workspaceRole!=='group'||!workspace?.active||workspace.project.projectId!==session.projectId||
    workspace.project.routerSessionId!==session.id)return;
 // The notice is historical. Only offer a task still visible in this group's live roster.
 const group=workspace.chatGroups?.find(row=>row.sessionId===session.id&&row.projectId===session.projectId);
 const worker=workspace.workers.find(row=>row.localDuty&&row.pilotSessionId===session.id&&row.task.taskId===ref.taskId);
 if(!worker||worker.parentWorkerId||worker.sessionId!==worker.task.sessionId||
    (message.dutyCard && worker.roleId!==message.dutyCard.roleId)||
    worker.task.projectId&&worker.task.projectId!==session.projectId||['stopped','archived'].includes(worker.assignmentState)||
    !group?.members.some(member=>member.roleId===worker.roleId&&!member.unavailable))return;
 return {taskId:worker.task.taskId,title:worker.task.title};
}

type TranscriptMessageProps = {
 onContinueDuty?:()=>void; dutyTitle?:string; dutyVisit?:DutyRailVisit;
 message: SessionSnapshot["messages"][number]; sessionId: string; resources?: SessionSnapshot["resources"];
 arrive?: boolean; pendingImages?: number; assistantIdentity?: AssistantIdentity;
 onSpecialist?: (author: SpecialistReplyAuthor)=>void; onInspectProcess?: ()=>void;
 hideIdentity?: boolean; compactIdentity?: boolean; continued?: boolean; roleBreak?: boolean;
 motion?: AvatarMotion; nameMotion?: boolean; taskLabel?: string; foldSpecialistProcess?: boolean;
 showReplyActions?:boolean; processHeaderId?:string;
 requestProcess?:UserMessageProcess;
};
export function TranscriptMessage({
 message,sessionId,resources,arrive=false,pendingImages,assistantIdentity,onSpecialist,onInspectProcess,onContinueDuty,dutyTitle,dutyVisit,
 hideIdentity=false,compactIdentity=false,continued=false,roleBreak=false,motion='idle',nameMotion,taskLabel,foldSpecialistProcess=false,showReplyActions=true,processHeaderId=message.id,requestProcess,
}:TranscriptMessageProps) {
 const [animate]=useState(()=>arrive&&message.role==='user'&&!document.hidden&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
 // Handoffs belong to execution records, not the human-facing conversation.
 if(message.dispatch)return null;
 if(message.role==='system'&&isContextCompactionFailure(message.text||''))return <CompactionNotice message={message.text}/>;
 const attachments=<MessageAttachments message={message} sessionId={sessionId}/>;
 const specialistNotice=message.role==='user'?message.external?.specialistNotice:undefined;
 if(specialistNotice){
  const author:SpecialistReplyAuthor={
   kind:'specialist',
   name:specialistNotice.roleName,
   roleId:specialistNotice.roleId,
   avatarId:specialistNotice.avatarId,
   workerId:'',
   sessionId:specialistNotice.channelSessionId??sessionId,
   channelSessionId:specialistNotice.channelSessionId,
   execution:specialistNotice.execution,
  };
  const sourceLabel=message.external?.connectionName||`${specialistNotice.roleName} MCP`;
  const threadLabel=message.external?.threadTitle?` · ${message.external.threadTitle}`:'';
  return <div className={`ai-chat-message ai-role-assistant specialist-mcp-notice${animate?' reply-arrival':''}`}>
   <div className="specialist-mcp-notice-head">
    <ReplyIdentity identity={assistantIdentity??{name:'Lake',pilot:true}} author={author} onSpecialist={onSpecialist} hidden={hideIdentity}/>
    <span className="specialist-mcp-notice-badge" title={`通过 ${sourceLabel}${threadLabel} 收到外部 MCP 消息`}>
     <Glyph name="plug" size={11}/>
     <span>来自 {sourceLabel}</span>
    </span>
   </div>
   <p className="specialist-mcp-notice-lead">我收到一条外部 MCP 消息，已开始在授权范围内处理：</p>
   {!!specialistNotice.resourceNames?.length&&<ul className="specialist-mcp-notice-resources" aria-label="涉及已授权资源">
    {specialistNotice.resourceNames.map(name=><li key={name}>{name}</li>)}
   </ul>}
   <blockquote className="specialist-mcp-notice-quote">
    <MessageText text={message.text} mentions={message.mentions} resources={resources}/>
   </blockquote>
   {attachments}
  </div>;
 }
 const activity=message.role==='assistant'&&message.author?.kind==='specialist'&&
  message.codexActivity?.length?message.codexActivity:undefined;
 const replyText=message.role==='assistant'&&message.text?planMarkdown(message.text):'';
 const reportText=message.author?.kind==='specialist'&&!message.conversation?specialistReportMarkdown(replyText):replyText;
 const dualSummary=message.role==='assistant'&&message.author?.kind==='specialist'&&!message.conversation?buildSpecialistDualSummary(reportText):undefined;
 const [summaryViewState,setSummaryViewState]=useState<{messageId:string;view:SpecialistSummaryView}>({messageId:message.id,view:'concise'});
 const summaryView:SpecialistSummaryView=summaryViewState.messageId===message.id?summaryViewState.view:'concise';
 const summarySwitch=dualSummary
  ?<SpecialistSummarySwitch value={summaryView} onChange={view=>setSummaryViewState({messageId:message.id,view})}/>
  :undefined;
 const collapseProcess=!!activity&&foldSpecialistProcess&&!!reportText.trim();
 const steps=message.author?.rootTurnId&&message.specialistSteps?.rootTurnId===message.author.rootTurnId?message.specialistSteps:undefined;
 const renderHeader=(metadata?:ReactNode,mergedBackend=false)=>message.role==='assistant'&&<ReplyProcessHeader id={processHeaderId}
  inline={!message.author&&!hideIdentity&&!continued} renderIdentity={timing=><>
   <ReplyIdentity identity={assistantIdentity} author={message.author} showBackendName={!mergedBackend&&message.codexActivity?.some(item=>item.kind!=='text')} hideBackend={mergedBackend} onSpecialist={onSpecialist}
    hidden={hideIdentity} compact={compactIdentity} continued={continued} motion={motion} nameMotion={nameMotion} metadata={metadata??timing} trailing={summarySwitch}/>
   {taskLabel&&<small className="pilot-specialist-task-label">{taskLabel}</small>}
  </>}/>;
 const specialistHeader=message.role==='assistant'&&message.author?.kind==='specialist'&&!hideIdentity&&!continued?renderHeader:undefined;
 const process=activity&&<SpecialistExecutionProcess key="process" items={activity} report={message} collapse={collapseProcess} onInspect={onInspectProcess} renderHeader={specialistHeader}>
   {steps?.steps.length?<SpecialistStepRecords progress={steps} activity={activity} reportText={message.text} chronological={collapseProcess}/>:undefined}
 </SpecialistExecutionProcess>;
 const answerNode=dualSummary
  ?<BlurCrossfade id={summaryView} morph="height" inlineStyles={false} className="lake-reply-crossfade"><AssistantMarkdown arrive={arrive}>{summaryView==='concise'?dualSummary.concise:dualSummary.detailed}</AssistantMarkdown></BlurCrossfade>
  :<AssistantMarkdown arrive={arrive}>{reportText}</AssistantMarkdown>;
 const reply=<Fragment key="reply">
  {message.text ? (message.role === 'assistant' ? (
   <LakeAIAnswer sessionId={sessionId} id={message.id} text={reportText} createdAt={message.createdAt} showActions={showReplyActions}>
    {dutyVisit?<DutyReportText visit={dutyVisit} report={message}>{answerNode}</DutyReportText>:answerNode}
    {attachments}
   </LakeAIAnswer>
  ) : (
   <>
    <div className={message.role==='user'?'user-message-text':undefined}>{message.role === "system" ? displayAiError(message.text) : <MessageText text={message.text} mentions={message.mentions} resources={resources}/>}</div>
    {attachments}
   </>
  )) : attachments}
 </Fragment>;
   return <div data-duty-notice={message.role==='system'?message.dutyNotice:undefined} className={`ai-chat-message ai-role-${message.role}${roleBreak?' is-role-break':''}${continued?' is-reply-continuation':''}${message.images?.length?" has-message-images":""}${animate?" user-message-arrival":""}`}>
          {message.role==='system'&&<small>系统</small>}
          {message.role==='user'&&message.external&&<ExternalMessageBadge origin={message.external}/>}
          {!specialistHeader&&renderHeader()}
          {message.role==='user'&&message.taskReference&&<div className="message-task-context"><PilotTaskReferenceChip task={message.taskReference} specialistTitle={dutyTitle}/></div>}
          {message.role==='assistant'&&!activity&&<SpecialistProcessLink author={message.author} reportId={message.id} reportText={message.text} progress={steps} onInspect={onInspectProcess} renderHeader={specialistHeader} chronological={foldSpecialistProcess}/>}
          {process}{reply}
          {onContinueDuty&&<div className="conversation-directory-actions conversation-task-actions">
           <button type="button" className="conversation-task-continue" onClick={onContinueDuty}>
            <Glyph name="return" size={14}/>接着问
           </button>
          </div>}
          {pendingImages!==undefined&&<small className="supplement-delivery-status" role="status">补充已发送 · 等待接入{pendingImages>0?` · ${pendingImages} 张图片`:''}</small>}
          {message.role==='user'&&(!!message.text||requestProcess)&&<UserMessageCopy text={message.text} process={requestProcess}/>}
        </div>;
}
type TranscriptProps = {dutyWorkspace?:DutyWorkspace;connected?:boolean;history?:{loadOlder?:()=>void;loading:boolean};windowGroupHistory?:boolean;proseInChannel?:boolean;pilotWorkspace?:SuperWorkspace|null;pilotTaskDirectory?:Pick<PilotTaskDirectoryData,'currentTaskId'|'error'|'onContinue'>;pilotConnected?:boolean;subscribeWorkerEvents?:SubscribePilotWorkerEvents;workerSnapshots?:ReadonlyMap<string,SessionSnapshot>;presentedPilotReports?:ReadonlySet<string>;onPilotReportsPresented?:(sessionId:string,ids:readonly string[])=>void;superTask?:SuperTask;onSpecialist?:(author:SpecialistReplyAuthor)=>void;assistantIdentity?:AssistantIdentity;onOpenMemory?:()=>void;onOpenPlans?:()=>void; refresh?: () => Promise<unknown>; mode?: "conversation" | "activity" | "evidence"; snapshot: SessionSnapshot; renderAction?: (action: SessionSnapshot["actions"][number]) => ReactNode; onInspect?: () => void; onFollowLatest?: () => void; onStopTurn?: () => void; stopping?: boolean; disabled?: boolean};
export function AITranscript(props: TranscriptProps) {
  const {snapshot} = props;
  const resources = useMemo(() => (snapshot.resources ?? []).filter(resource => !resource.projectId || resource.projectId === snapshot.session.projectId), [snapshot.resources, snapshot.session.projectId]);
  const isPilotConversation=props.assistantIdentity?.pilot&&(!props.mode||props.mode==='conversation');
  const resourceNicknames=useMemo(()=>isPilotConversation?prepareResourceNicknameResolver(resources,snapshot.messages):undefined,
    [isPilotConversation,resources,snapshot.messages]);
  return <ObjectReferencesProvider key={snapshot.session.id} resources={resources} tasks={snapshot.ai?.agentRuns}>
    <ReplyExecutionSource.Provider value={{
      projectId:snapshot.session.projectId,connected:props.connected??!props.disabled,
      workspace:props.pilotWorkspace,workerSnapshots:props.workerSnapshots
    }}>
      <PilotReportFoldScope><AITranscriptContent {...props} resourceNicknames={resourceNicknames}/></PilotReportFoldScope>
    </ReplyExecutionSource.Provider>
  </ObjectReferencesProvider>;
}
function AITranscriptContent({ dutyWorkspace,history,windowGroupHistory,proseInChannel=false,pilotWorkspace,pilotTaskDirectory,subscribeWorkerEvents,workerSnapshots,presentedPilotReports,onPilotReportsPresented,superTask,onSpecialist,assistantIdentity,onOpenMemory,snapshot, renderAction, onInspect, onFollowLatest, onStopTurn, stopping = false, disabled = false, connected = !disabled, pilotConnected = connected, mode = "conversation", refresh, onOpenPlans,resourceNicknames }: TranscriptProps&{resourceNicknames?:ResourceNicknameLookup}) {
  const {rows:dispatchRows,arriving:arrivingSpecialists,onObservedTurn}=usePilotSpecialistRows(
    mode==='conversation'&&assistantIdentity?.pilot?pilotWorkspace:undefined,snapshot.session.id,snapshot.messages,connected&&pilotConnected);
  const dispatchesBySource=new Map<string,PilotSpecialistParticipant[]>();
  for(const {dispatch} of snapshot.messages){
    if(!dispatch)continue;
    const dispatches=dispatchesBySource.get(dispatch.sourceMessageId)??[];
    dispatches.push(dispatch);
    dispatchesBySource.set(dispatch.sourceMessageId,dispatches);
  }
  const foldSpecialistProcess=mode==='conversation'&&!!assistantIdentity?.pilot;
  // Restoring a session shows existing text immediately. Replies first observed
  // after mount reveal their first packet too (cards mount only once nonempty).
  const restoredMessageIds=useRef(new Set(snapshot.messages.map(message=>message.id)));
  const replyArrives=useCallback((id:string)=>connected&&mode==='conversation'&&!restoredMessageIds.current.has(id)&&!presentedPilotReports?.has(id),[connected,mode,presentedPilotReports]);
  const restoredCardIds=useRef(new Set((snapshot.ai?.cards??[]).map(card=>card.id)));
  const restoredText=useRef(new Set([...(snapshot.ai?.cards??[]).filter(c=>!!c.content).map(c=>c.id),...(snapshot.ai?.agentRuns??[]).filter(r=>!!r.liveText).map(r=>r.liveTextId)]));
  const [sreTaskFilter,setSRETaskFilter]=useState('');
  const [olderSRE,setOlderSRE]=useState<SRETask[]>([]),[sreCursor,setSRECursor]=useState<string|undefined>(),[loadingSRE,setLoadingSRE]=useState(false);
  const selectedSession=useRef(snapshot.session.id);selectedSession.current=snapshot.session.id;
  useEffect(()=>{setOlderSRE([]);setSRECursor(undefined);setSRETaskFilter('')},[snapshot.session.id]);
  const mergedSRE=[...new Map([...olderSRE,...(snapshot.sre?.tasks??[])].map(t=>[t.id,t])).values()];
  const displaySnapshot=snapshot.sre?{...snapshot,sre:{...snapshot.sre,tasks:mergedSRE}}:snapshot;
  const [older, setOlder] = useState<AICard[]>([]); const [offset, setOffset] = useState<number | null>(null); const [loading, setLoading] = useState(false); const [error, setError] = useState("");
  const transcript = useRef<HTMLDivElement>(null);
  useEffect(() => { setOlder([]); setOffset(null); setError(""); }, [snapshot.session.id]);
  const cards = [...older.filter(c => !snapshot.ai?.cards.some(current => current.id === c.id)), ...(snapshot.ai?.cards ?? [])];
  const before = offset ?? snapshot.ai?.cardsOffset ?? 0;
  const loadOlder = async () => { onInspect?.(); setLoading(true); try { const page = await api.aiCards(snapshot.session.id, before); setOlder(current => [...page.cards, ...current]); setOffset(page.cardsOffset); } catch (error) { setError(readableError(error)); } finally { setLoading(false); } };
  // Native children are task execution records. Their independent sessions and
  // tool results belong in the task inspector, not another chat participant.
  const projected=mode==='conversation'&&!proseInChannel?workerTranscriptCards(snapshot,cards,before):{cards,reported:new Map<string,AICard>()};
  // A proven report replaces its observed live slot in the original user turn.
  // Exclude it from the timestamp-ordered transcript in the same render, so a
  // later user message cannot pull the conclusion into a different turn.
  const ordered=orderedTranscript(displaySnapshot, projected.cards, before);
  const visibleSources=new Set(ordered.flatMap(entry=>entry.message?.role==='user'?[entry.id]:[]));
  const slottedReports=new Set(dispatchRows.flatMap(row=>row.finalReport&&visibleSources.has(row.sourceMessageId)?[row.finalReport.id]:[]));
  const onReportPresented=useCallback((id:string)=>onPilotReportsPresented?.(snapshot.session.id,[id]),[onPilotReportsPresented,snapshot.session.id]);
  const jointCopies=useMemo(()=>redundantJointReports(snapshot.messages),[snapshot.messages]);
  const duty=mode==='conversation'?dutyChat(snapshot.session,
    ordered.flatMap(entry=>entry.message?[entry.message]:[]),dutyWorkspace,pilotWorkspace,slottedReports):undefined;
  const entries = ordered.filter(entry=>!slottedReports.has(entry.id)&&!duty?.folded.has(entry.id)).filter(entry=>mode!=='conversation'||!isNativeAgentSource(entry.agentRun?.source)&&!(assistantIdentity?.pilot&&jointCopies.has(entry.id))&&!(entry.message?.conversation?.kind==='summary'&&entry.message.conversation.summaryRequested!==true)).map(entry=>mode==='conversation'?conversationPlanEntry(entry,{planMode:snapshot.conversationMode==='plan',live:snapshot.ai?.status==='running',currentPlanId:snapshot.ai?.proposedPlan?.id}):entry);
  const loadOlderSRE=async()=>{onInspect?.();const session=snapshot.session.id;setLoadingSRE(true);try{const page=await api.sreTasks(session,sreCursor??snapshot.sre?.tasks.at(-1)?.id??'');if(selectedSession.current===session){setOlderSRE(old=>[...old,...page.items]);setSRECursor(page.nextCursor)}}catch(e){setError(readableError(e))}finally{setLoadingSRE(false)}};
  const visibleEntries = entries.filter(entry => !isFileChangeCard(entry.card));
  const lastBudgetCard=cards.filter(card=>!!card.content).at(-1);
  const budgetPause=lastBudgetCard?.type==='error'&&isSuperBudgetPause(lastBudgetCard.content||'')&&!['running','waiting_approval'].includes(snapshot.ai?.status||'')?lastBudgetCard:undefined;
  const budgetNotice=['token_limit_removed','round_limit_removed'].includes(superTask?.reason??'')?superTask?.summary:budgetPause?(superTask?.summary||displayAiError(budgetPause.content||'')):undefined;
  const groups = transcriptGroups(visibleEntries);
  const activityEntry = (entry: (typeof entries)[number]) => !!(isCompactionFallbackEntry(entry)||entry.sre||entry.agentRun || entry.action || entry.card && ["thinking", "operation", "shell", "diff", "error", "strategy_correction"].includes(entry.card.type));
  const filteredEntries=mode==='activity'&&sreTaskFilter?entries.filter(entry=>entry.sre&&(entry.sre.task.id===sreTaskFilter||entry.sre.task.status==='waiting_approval'||entry.sre.task.attempts.some(a=>a.operations?.some(o=>['unknown','dispatched'].includes(o.status))))):entries;
  const turns = workerConversationTurns(transcriptTurns(filteredEntries),projected.reported).filter(turn => mode !== "activity" || turn.some(activityEntry));
  const directoryItems = conversationDirectoryItems(snapshot.messages, new Set(turns.flatMap(turn => turn.filter(entry => entry.message?.role === "user").map(entry => entry.id))),new Map(turns.flatMap(turn=>{const user=turn.find(entry=>entry.message?.role==='user');return user?[[user.id,conversationPreview(turn)] as const]:[]})));
  function scrollToTurn(entryId?: string) {
    onInspect?.();
    const container = transcript.current?.closest<HTMLElement>(".conversation");
    const target = entryId ? document.getElementById(conversationTurnId(snapshot.session.id, entryId)) : null;
    if (!container || entryId && !target) return;
    const top = target ? container.scrollTop + target.getBoundingClientRect().top - container.getBoundingClientRect().top - 16 : container.scrollHeight;
    container.scrollTo({top: Math.max(0, top), behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"});
  }
  const tail = groups.at(-1);
  const thinkingVisible = !!tail?.some(entry => entry.agentRun || entry.card && ["thinking", "operation", "shell"].includes(entry.card.type)) && ["running", "waiting_approval"].includes(snapshot.ai?.status || "");
  const latestUser = snapshot.messages.filter(message => message.role === "user").at(-1);
  const replyUser=snapshot.messages.find(message=>message.id===replySourceMessageId(snapshot));
  const latestUserAt = replyUser?.createdAt || "";
  const currentTurn=replyUser?turns.find(turn=>turn.some(entry=>entry.message?.id===replyUser.id))??[]:[];
  const currentTiming=timingForTurn(currentTurn,snapshot);
  const groupDialogue=mode==='conversation'&&assistantIdentity?.pilot&&snapshot.session.workspaceRole==='group';
  const groupDispatchEnabled=groupDialogue&&connected&&!stopping;
  const groupRoutingSources=groupDispatchEnabled&&snapshot.groupRoutingMessageIds?.length
    ? new Set(snapshot.groupRoutingMessageIds) : undefined;
  const routingSource=snapshot.ai?.sourceMessageIds?.[0];
  const liveConversation=['running','waiting_approval'].includes(snapshot.ai?.status||'')&&(!currentTiming||currentTiming.status==='running');
  const groupHistoryEnabled = mode === 'conversation' && snapshot.session.workspaceRole === 'group';
  const dutyVisit=(id:string):DutyRailVisit|undefined=>{
    if (!groupHistoryEnabled || !dutyWorkspace || dutyWorkspace.projectId!==snapshot.session.projectId) return;
    return {
      railTarget:duty?.railTargetId===id?dutyWorkspace.railTarget:undefined,
      onRailTargetHandled:dutyWorkspace.onRailTargetHandled,
      onReportSeen:connected&&dutyWorkspace.unreadReports?.has(duty?.cards.get(id)?.report?.id??id)
        ?dutyWorkspace.onReportSeen:undefined,
      onInspect,
    };
  };
  // Follow-up reports can occupy a unified specialist slot instead of a
  // standalone message. Keep the exact task reachable in that case.
  const requestedDuty=groupHistoryEnabled&&dutyWorkspace?.railTarget?.sessionId===snapshot.session.id
    ?dutyWorkspace.railTarget:undefined;
  const missingDuty=requestedDuty?.reportId&&!duty?.railTargetId&&slottedReports.has(requestedDuty.reportId)
    ?requestedDuty:undefined;
  useEffect(()=>{
    if(missingDuty)dutyWorkspace?.onRailTargetMissing?.(missingDuty);
  },[missingDuty,dutyWorkspace?.onRailTargetMissing]);
  const activeHistorySources = new Set<string>();
  if (groupHistoryEnabled) {
    if (duty?.railTargetId) activeHistorySources.add(duty.railTargetId);
    if (liveConversation && replyUser) activeHistorySources.add(replyUser.id);
    for (const row of dispatchRows) {
      if (row.continuity === 'updating' || ['queued','running','waiting_external','waiting_user'].includes(row.worker.task.state)) {
        activeHistorySources.add(row.sourceMessageId);
      }
    }
    for (const round of pilotWorkspace?.conversations ?? snapshot.chatGroupRounds ?? []) {
      if (round.sessionId === snapshot.session.id && ['queued','running','summarizing'].includes(round.state)) {
        activeHistorySources.add(round.sourceMessageId);
      }
    }
  }
  const groupHistory = useGroupTranscriptHistory({
    turns,enabled:groupHistoryEnabled,limitOnMount:!!windowGroupHistory,activeSources:activeHistorySources,transcript,onInspect,
    centeredSource:requestedDuty&&'noticeId' in requestedDuty?duty?.railTargetId:undefined,
  });
  const firstVisibleTurn = groupHistory.start;
  const displayedTurns = firstVisibleTurn > 0 ? turns.slice(firstVisibleTurn) : turns;
  function jumpTo(entryId?:string) {
    const index = entryId ? turns.findIndex(turn => turn[0]?.id === entryId) : -1;
    if (firstVisibleTurn && groupHistory.revealFrom(index,() => scrollToTurn(entryId))) return;
    scrollToTurn(entryId);
  }
  // Saved standalone reports are available in history even outside the
  // mounted group page. Live slots acknowledge when their handoff finishes.
  const standaloneReportIds=JSON.stringify(onPilotReportsPresented&&mode==='conversation'?snapshot.messages.flatMap(message=>
    message.role==='assistant'&&message.author?.kind==='specialist'&&!slottedReports.has(message.id)?[message.id]:[]):[]);
  useLayoutEffect(()=>{
    if(standaloneReportIds!=='[]')onPilotReportsPresented?.(snapshot.session.id,JSON.parse(standaloneReportIds));
  },[onPilotReportsPresented,snapshot.session.id,standaloneReportIds]);
  const conversationTurnEntries=(turn:typeof entries)=>turn.filter(entry=>!isFileChangeCard(entry.card)
    &&(!isCompactionFailureEntry(entry)||entry===turn.find(isCompactionFailureEntry))
    &&!isCompactionFallbackEntry(entry)
    &&!(entry.card&&['message','text'].includes(entry.card.type)&&!entry.card.content?.trim())
    &&!(entry.message?.role==='system'&&isConversationInterruption(entry.message.text||''))
    &&!(entry.card?.type==='error'&&(['cancelled','interrupted'].includes(entry.card.status)||isConversationInterruption(entry.card.content||''))));
  const progressingId=currentProgressGroupId(currentTurn.filter(entry=>!isFileChangeCard(entry.card)),snapshot.ai?.status==='running'&&!snapshot.ai.question&&(!currentTiming||currentTiming.status==='running'),snapshot.resources);
  if (mode === "evidence") {
    const evidence = [...new Map([...(snapshot.evidence || []), ...(snapshot.ai?.agentRuns || []).flatMap(run => run.evidence || []),...mergedSRE.flatMap(t=>t.attempts.flatMap(a=>a.evidence??[]))].filter(item => item.sessionId === snapshot.session.id).map(item => [item.id,item])).values()];
    const reports = cards.filter(card => ["chart", "image"].includes(card.type));
    return <div className="ai-transcript evidence-view">{before > 0 && <button type="button" disabled={loading} onClick={() => void loadOlder()}>{loading ? "正在加载…" : "加载更早记录"}</button>}{error && <p role="alert">{error}</p>}{!evidence.length && !reports.length && <div className="record-empty"><h2>暂无已记录证据</h2><p>调查中的图表、图片和取证结果会保留在这里。</p></div>}{reports.map(card => <Card key={card.id} card={card}/>)}{evidence.map(item => <section key={item.id} className="evidence-record"><header><strong>{item.title}</strong><small>{snapshot.resources.find(resource => resource.id===item.resourceId)?.name || "调查证据"}</small></header>{"command" in item && item.command && <pre>{item.command}</pre>}<pre>{item.excerpt}</pre><small>{item.exitCode !== null ? `退出码 ${item.exitCode} · ` : ""}{new Date(item.collectedAt).toLocaleString("zh-CN")}</small></section>)}</div>;
  }
  const hideReplyIdentity=snapshot.session.workspaceRole==='worker'||!!assistantIdentity&&!assistantIdentity.pilot;
  const compactLakeReplies=mode==='conversation'&&!!assistantIdentity?.pilot;
  const channelBodyIds=new Set(proseInChannel?cards.filter(card=>['message','text'].includes(card.type)).map(card=>card.id):[]);
  const channelBody=(entry:typeof entries[number])=>isAssistantProse(entry)||entry.card?.type==='plan_reference'&&channelBodyIds.has(entry.id);
  return <div className="ai-transcript" data-transcript-mode={mode}
    data-reply-avatar={hideReplyIdentity?"hidden":compactLakeReplies?"inline":undefined} ref={transcript}>
    {(snapshot.sre?.tasks.length??0)>=20&&sreCursor!==''&&<button type="button" disabled={loadingSRE} onClick={()=>void loadOlderSRE()}>{loadingSRE?'正在加载…':'加载更早的 SRE 任务'}</button>}
    {mode==='activity'&&mergedSRE.length>1&&<label className="sre-task-filter">任务<AppSelect label="筛选 SRE 任务" value={sreTaskFilter} onChange={event=>setSRETaskFilter(event.target.value)}><option value="">全部任务</option>{mergedSRE.map(task=><option key={task.id} value={task.id}>{task.goal}</option>)}</AppSelect></label>}
    <ConversationDirectory key={snapshot.session.id} sessionId={snapshot.session.id} items={directoryItems} onJump={jumpTo} onLatest={onFollowLatest??(() => jumpTo())} onLoadOlder={firstVisibleTurn?groupHistory.revealEarlier:history?history.loadOlder:before > 0 ? () => void loadOlder() : undefined} loading={history?.loading??loading}
      runningNow={mode==='conversation'&&pilotWorkspace?.active?{workspace:pilotWorkspace,projectId:snapshot.session.projectId,workerSnapshots,
        onOpenTask:workerId=>{
          const worker=pilotWorkspace.workers.find(item=>item.id===workerId);
          if(!worker)return;
          if(worker.pilotSourceMessageId&&turns.some(turn=>turn.some(entry=>entry.message?.id===worker.pilotSourceMessageId))){
            jumpTo(worker.pilotSourceMessageId);
            return;
          }
          onSpecialist?.({kind:'specialist',name:worker.roleName,roleId:worker.roleId,workerId:worker.id,sessionId:worker.sessionId,taskId:worker.task.taskId});
        }}:undefined}
      taskDirectory={mode==='conversation'&&pilotTaskDirectory?{...pilotTaskDirectory,workspace:pilotWorkspace??null,session:snapshot.session,messages:snapshot.messages,resources:snapshot.resources}:undefined}/>
    {mode === 'activity' && <OperationOutcomes session={snapshot.session.id} operations={snapshot.ai?.operationOutcomes ?? []} running={['running', 'waiting_approval'].includes(snapshot.ai?.status ?? '')} disabled={disabled} refresh={refresh}/>}
    {mode === "activity" && !turns.length && !snapshot.ai?.operationOutcomes?.some(operation => operation.status === "unknown") && <div className="record-empty"><h2>暂无执行记录</h2><p>工具调用、子 Agent 任务和文件变更会按轮次保留在这里。</p></div>}
    {error && <p role="alert">{error}</p>}
    {firstVisibleTurn > 0&&<button type="button" className="button secondary group-history-older" onClick={groupHistory.revealEarlier}>查看更早消息</button>}
    {displayedTurns.map((turn, offset) => {
      const index = firstVisibleTurn + offset;
      const canFoldPilotProcess=mode==='conversation'&&assistantIdentity?.pilot&&!(index===0&&before>0)&&!(turn===currentTurn&&(snapshot.ai?.pending||snapshot.ai?.question));
      const turnRounds=mode==='conversation'&&assistantIdentity?.pilot&&turn[0]?.message?.role==='user'
        ?(pilotWorkspace?.conversations??snapshot.chatGroupRounds)?.filter(round=>round.projectId===snapshot.session.projectId&&round.sessionId===snapshot.session.id&&round.sourceMessageId===turn[0]!.id)??[]:[];
      const turnConversations=turnRounds.filter(round=>round.kind!=='task-summary');
      const taskSummaryRounds=turnRounds.filter(round=>round.kind==='task-summary');
      const handoffInterim=canFoldPilotProcess?pilotHandoffInterimIds(turn):new Set<string>();
      const delegation=canFoldPilotProcess?pilotDelegationPresentation(turn,turnConversations):undefined;
      const groups=mode==='conversation'?conversationDisplayGroups(sreConversationRoles(conversationTurnEntries(turn)),turn===currentTurn&&liveConversation,snapshot.resources):transcriptGroups(turn.filter(entry=>!isFileChangeCard(entry.card)&&activityEntry(entry))).map(entries=>({progress:false,entries}));
      const processGroups=mode==='conversation'?groups.filter(group=>group.progress):[];
      const activeReply=turn===currentTurn&&(!currentTiming||currentTiming.status==='running')?turn.filter(isAssistantProse).at(-1)?.id:undefined;
      const timing=timingForTurn(turn,snapshot);
      const completed=timing?.status??(turn===currentTurn?snapshot.ai?.status:undefined);
      const executionEnded=['completed','failed','cancelled','interrupted'].includes(completed??'');
      const turnDispatchRows=dispatchRows.filter(row=>turn.some(entry=>entry.message?.id===row.sourceMessageId));
      const summarySlots=mode==='conversation'&&assistantIdentity?.pilot?pilotSummarySlots(turn,turnRounds,!!canFoldPilotProcess):[];
      const dialogueSummaries=summarySlots.filter(slot=>!isTaskConclusion(slot));
      const taskSummaries=summarySlots.filter(isTaskConclusion);
      const taskSummaryIds=new Set(taskSummaries.map(slot=>slot.id));
      const jointConclusionSlot=taskSummaries.find(slot=>slot.final?.jointReport?.kind==='summary');
      const jointSummaryNotice=taskSummaries.some(slot=>slot.final?.jointReport?.kind==='notice');
      // The worker reports and the summary round can reach this view in
      // different snapshots, even though they belong to the same user turn.
      let jointSummaryProgress:JointSummaryProgress|undefined;
      if(!jointConclusionSlot&&!jointSummaryNotice){
        if(taskSummaryRounds.some(round=>['queued','running','summarizing'].includes(round.state)||
          round.state==='completed'&&!!round.summaryMessageId&&turnDispatchRows.length>0)){
          jointSummaryProgress='summarizing';
        }else if(!taskSummaryRounds.length&&!turn[0]?.message?.external&&turnDispatchRows.some(({worker})=>{
          const participants=worker.task.collaboration?.participants;
          return !!participants&&participants.length>1&&participants.every(member=>!['failed','cancelled','blocked'].includes(member.state));
        })){
          jointSummaryProgress='awaiting';
        }
      }
      const specialistRowsSettled=turnDispatchRows.every(row=>row.finalReport&&(['completed','failed','cancelled'].includes(row.worker.task.state)||pilotWorkerFailure(row.worker))&&
        row.worker.pilotReport?.executionSettled!==false);
      const unifiedRowsSettled=turnDispatchRows.every(row=>!!row.finalReport&&(['completed','failed','cancelled','paused'].includes(row.worker.task.state)||!!pilotWorkerFailure(row.worker))&&
        row.worker.pilotReport?.executionSettled!==false);
      const sourceUser=turn[0]?.message?.role==='user'?turn[0]!.id:undefined;
      const knownSpecialists: PilotSpecialistParticipant[]=[
        ...(sourceUser?dispatchesBySource.get(sourceUser)??[]:[]),
        ...turnDispatchRows.map(row=>row.author),
      ];
      for(const {message} of turn){
        if(message?.author?.kind==='specialist')knownSpecialists.push(message.author);
      }
      for(const round of turnConversations){
        for(const member of round.members)knownSpecialists.push({roleId:member.roleId,workerId:member.id});
      }
      const singleSpecialist=!!sourceUser&&pilotSpecialistCount(knownSpecialists)===1;
      const turnSpecialistReports=mode==='conversation'&&assistantIdentity?.pilot&&turn.some(entry=>entry.message?.role==='user')
        ?turn.flatMap(entry=>entry.message?.role==='assistant'&&entry.message.author?.kind==='specialist'&&entry.message.conversation?.kind!=='reply'?[entry.message]:[]):[];
      const hasSettledMultiSpecialist=!singleSpecialist&&!jointSummaryProgress&&
        (turnDispatchRows.length>=2?unifiedRowsSettled:turnSpecialistReports.length>=2);
      const summaryById=new Map(dialogueSummaries.map(slot=>[slot.id,slot]));
      const summaryByAnchor=new Map(dialogueSummaries.flatMap(slot=>slot.acknowledgement?[[slot.acknowledgement.id,slot] as const]:[]));
      const presentedReply=mode==='conversation'?trailingTurnReplyId(turn):undefined;
      const presentingReply=!!presentedReply&&(!completed||['running','completed'].includes(completed));
      const interimProse=mode==='conversation'&&!(index===0&&before>0)&&!(turn===currentTurn&&(snapshot.ai?.pending||snapshot.ai?.question))
        ?completedTurnInterimIds(turn,completed==='completed',presentedReply,executionEnded):new Set<string>();
      for(const id of handoffInterim)interimProse.add(id);
      for(const id of delegation?.acknowledgements??[])interimProse.add(id);
      let retiredUnifiedAck=false;
      for(const slot of taskSummaries)if(slot.acknowledgement&&(slot.final||!jointSummaryProgress)){
        interimProse.add(slot.acknowledgement.id);
        if(hasSettledMultiSpecialist)retiredUnifiedAck=true;
      }
      for(const slot of summarySlots)for(const card of slot.acknowledgements?.slice(0,-1)??[])interimProse.add(card.id);
      if(canFoldPilotProcess&&hasSettledMultiSpecialist){
        const settledTaskIds=new Set([
          ...turnDispatchRows.flatMap(row=>row.finalReport?.author?.taskId?[row.finalReport.author.taskId]:[]),
          ...turnSpecialistReports.flatMap(msg=>msg.author?.taskId?[msg.author.taskId]:[]),
        ]);
        for(const taskId of settledTaskIds){
          for(const card of taskAcknowledgements(turn,taskId,{requireMatchingForwards:true})??[]){
            interimProse.add(card.id);
            retiredUnifiedAck=true;
          }
        }
      }
      for(const entry of turn)if(isDeliveredWorkerInterim(entry,projected.reported))interimProse.add(entry.id);
      const fallbackDiagnostic=turn.find(isCompactionFallbackEntry);
      const compactionDiagnostics=turn.flatMap(entry=>entry.card?.type==='error'&&isContextCompactionFailure(entry.card.content||'')?[<details className="compaction-diagnostic" key={`diagnostic-${entry.id}`}><DisclosureSummary>整理请求诊断</DisclosureSummary><pre>{entry.card.content}</pre></details>]:[]);
      if(fallbackDiagnostic)compactionDiagnostics.push(<details className="compaction-diagnostic" key={`diagnostic-${fallbackDiagnostic.id}`}><DisclosureSummary>整理请求诊断</DisclosureSummary><pre>{fallbackDiagnostic.card?.content??fallbackDiagnostic.message?.text}</pre></details>);
      const recoveredRouting=recoveredRouteFailures(turn.flatMap(entry=>entry.card?[entry.card]:[]));
      const processEntries=processGroups.flatMap(group=>group.entries);
      const notices=[
        ['recovered','项派单重试后已恢复'],['failed','项失败'],['pending','项待确认'],
        ['unknown','项结果待核查'],['background_running','项后台执行中'],['not_executed','项未执行'],
        ['interrupted','项已停止'],['cancelled','项已停止'],
      ].flatMap(([status,label])=>{
        const count=status==='recovered'?recoveredRouting.size:
          processEntries.filter(entry=>entry.card?.status===status&&!(status==='failed'&&recoveredRouting.has(entry.id))).length;
        return count?[{status,label:`${count} ${label}`}]:[];
      });
      const hasSpecialistProcess = mode === 'conversation' && assistantIdentity?.pilot &&
        (turnDispatchRows.length > 0 || turn.some(({message}) => hasTaskProcess(message?.author)));
      const timingProps={connected,current:turn===currentTurn,timing,view:turn===currentTurn?snapshot.ai:undefined,cards:turn.flatMap(entry=>entry.card?[entry.card]:[]),latestUserAt:turn.find(entry=>entry.message?.role==='user')?.at??'',
        processLabel:hasSpecialistProcess ? 'Pilot 执行过程' : undefined};
      const pilotTurnStatus=turn===currentTurn?turnStatus(timingProps.timing,timingProps.view,timingProps.cards,timingProps.latestUserAt,Date.now()):undefined;
      const pilotTurnLive=!!pilotTurnStatus?.live;
      const collaborationLive=turnConversations.some(round=>['queued','running','summarizing'].includes(round.state));
      const miniStartedAt=timingProps.timing?.startedAt||timingProps.latestUserAt||turn[0]!.at;
      const miniEndedAt=timingProps.timing?(timingProps.timing.finishedAt||undefined):turns[index+1]?.find(entry=>entry.message?.role==='user')?.at;
      const miniScope={session:snapshot.session.id,taskId:snapshot.superagent?.task.executionGoalId??snapshot.superagent?.task.taskId,executions:snapshot.commandExecutions,terminals:snapshot.terminals??[],startedAt:miniStartedAt,endedAt:miniEndedAt,live:turn===currentTurn&&liveConversation,waiting:snapshot.ai?.status==='waiting_approval',connected:!disabled,multiResource:hasMultipleMiniResources(processGroups)};
      const hiddenProcess=new Set(processGroups.flatMap(group=>group.entries).filter(entry=>entry.card?.title!=='ask_user_question'&&!!entry.card&&(['running','completed','succeeded','success'].includes(entry.card.status)||recoveredRouting.has(entry.id))).map(entry=>entry.id));
      for(const entry of turn){
        if(entry.message?.dispatch&&!hideReplyIdentity)hiddenProcess.add(entry.id);
        if(entry.card?.type==='thinking'&&!entry.card.content?.trim()&&['running','completed','succeeded','success'].includes(entry.card.status))hiddenProcess.add(entry.id);
      }
      const hiddenProse=new Set(turn.filter(entry=>isAssistantProse(entry)&&!(entry.message?.text.trim()||entry.card?.content?.trim())).map(entry=>entry.id));
      for(const id of interimProse)hiddenProse.add(id);
      for(const slot of summarySlots)hiddenProse.add(slot.id);
      const continuations=mode==='conversation'&&assistantIdentity?.pilot?pilotReplyContinuations(turn,hiddenProse,hiddenProcess):new Set<string>();
      const roleBreaks=mode==='conversation'&&!hideReplyIdentity?replyRoleBreaks(turn,hiddenProse,hiddenProcess):new Set<string>();
      const replyIdentityAnchor=(id:string)=>continuations.has(id)?turn.slice(0,turn.findIndex(entry=>entry.id===id))
        .filter(entry=>isAssistantProse(entry)&&!hiddenProse.has(entry.id)&&!continuations.has(entry.id)).at(-1)?.id??id:id;
      const activeIdentity=activeReply&&replyIdentityAnchor(activeReply);
      const activity=conversationActivity(snapshot.ai);
      const replyMotion=(id:string)=>id===activeIdentity?conversationAvatarMotion(activity):'idle';
      const renderGroup=({entries:group,progress,resource}:ConversationGroup,settledReply=false,hideActions=false)=>{
        const entry = group[0]!;
        if(mode==='conversation'&&entry.message?.jointReport?.kind==='notice')
          return <p key={entry.id} className="execution-detail-note" role="status">{entry.message.text}</p>;
        if(group.every(item=>interimProse.has(item.id)))return <InterimReply key={entry.id} entryId={entry.id} text={entry.card?.content??entry.message?.text??''}/>;
        // A Pilot router can own a task and still have separate per-turn dispatch records.
        if(mode==='conversation'&&progress&&snapshot.superagent?.task&&snapshot.session.workspaceRole!=='router'&&snapshot.session.workspaceRole!=='group')return null;
        if(proseInChannel&&mode==='conversation'&&group.every(channelBody))return null;
        if(progress)return <ReplyArrival key={entry.id} entryId={entry.id} arrive={!restoredCardIds.current.has(entry.id)&&turn.some(item=>item.message?.id===latestUser?.id)&&!(miniScope.live&&(resource?.kind==='ssh'||resource?.kind==='local')&&group.some(item=>item.card&&isTerminalCommand(item.card)))}><ThinkingTimeline cards={group.map(item=>item.card!)} live={snapshot.ai?.status==='running'&&(group.some(item=>item.card?.status==='running')||entry.id===progressingId)} continuing={entry.id===progressingId} miniScope={mode==='conversation'?miniScope:undefined} resource={resource} resourceRow onInspect={onInspect}/></ReplyArrival>;
        if(mode==='conversation'&&entry.card?.type==='thinking'&&!entry.card.content)return null;
        if(entry.sre){const {task}=entry.sre;const stepForRun=(runId:string)=>{const attempt=task.attempts?.find(a=>a.roleRunId===runId);const plan=task.plans?.find(p=>p.id===task.runs?.find(r=>r.id===attempt?.planRunId)?.planRevisionId);return plan?.steps.find(s=>s.id===attempt?.stepId);};return <SRERoleMessage inlineExecution={mode==='conversation'} connected={!disabled} key={entry.id} task={task} entry={entry.sre.entry} thread={entry.sre.thread} snapshot={snapshot} animateInitial={!restoredText.current.has(snapshot.ai?.agentRuns?.find(r=>r.id===entry.sre!.entry.roleRunId)?.liveTextId)} onUpdated={()=>void api.snapshot(snapshot.session.id)} renderApproval={run=>snapshot.ai?<><AIPending attachments={snapshot.messages.flatMap(message=>message.files??[])} session={snapshot.session.id} runId={run.id} agentName={run.name} sreStep={stepForRun(run.id)} view={{...snapshot.ai,pending:run.pending}} refresh={()=>api.aiView(snapshot.session.id)}/>{run.question&&<AgentQuestion session={snapshot.session.id} runId={run.id} request={run.question} refresh={()=>api.aiView(snapshot.session.id)}/>}</>:null}/>;}
        const runs = group.flatMap(item => item.agentRun ? [item.agentRun] : []);
        if (runs.length) {
          const tools = group.flatMap(item => item.card ? [item.card] : []);
          const live = ["running", "waiting_approval"].includes(snapshot.ai?.status || "") && runs.some(run => run.rootTurnId && snapshot.ai?.rootTurnId ? run.rootTurnId === snapshot.ai.rootTurnId : !latestUserAt || Date.parse(run.createdAt) >= Date.parse(latestUserAt));
          return <AgentTaskList compact key={entry.id} runs={runs} resources={snapshot.resources || []} evidence={[...(snapshot.evidence || []), ...(snapshot.ai?.agentRuns || []).flatMap(run => (run.evidence || []).map(item => ({...item, specialistId:null, command:null})))]} live={live} disabled={disabled} stopping={stopping} onInspect={onInspect} onStopTurn={onStopTurn} onCancelRun={run => api.aiOperation(snapshot.session.id,"cancelAgent",{runId:run.id})} renderApproval={run => snapshot.ai && <AIPending attachments={snapshot.messages.flatMap(message=>message.files??[])} session={snapshot.session.id} runId={run.id} agentName={run.name} view={{...snapshot.ai,pending:run.pending}} refresh={() => api.aiView(snapshot.session.id)}/>}>{tools.length ? <ThinkingTimeline cards={tools} live={false} onInspect={onInspect}/> : null}</AgentTaskList>;
        }
        if (entry.card && ["thinking", "operation", "shell"].includes(entry.card.type)) return <ThinkingTimeline key={entry.id} cards={group.map(item => item.card!)} live={thinkingVisible && group.at(-1)?.id === visibleEntries.at(-1)?.id} onInspect={onInspect}/>;
        if (entry.message) {
          if(entry.message.role==='user')return null;
          const task=mode==='conversation'&&connected&&pilotConnected&&pilotTaskDirectory&&!pilotTaskDirectory.error
            ?groupDutyTask(entry.message,snapshot.session,pilotWorkspace):undefined;
          const card=duty?.cards.get(entry.message.id);
          const ask=task?()=>pilotTaskDirectory?.onContinue(task):undefined;
          if(card)return <DutyNotice key={entry.id} card={card} createdAt={entry.message.createdAt} visit={dutyVisit(entry.id)}
            onSpecialist={onSpecialist} onAsk={ask}>
            {card.report&&<TranscriptMessage sessionId={snapshot.session.id} message={card.report} dutyVisit={dutyVisit(entry.id)}
              assistantIdentity={assistantIdentity} onSpecialist={onSpecialist} foldSpecialistProcess
              onInspectProcess={onInspect} showReplyActions={!hideActions}/>}
          </DutyNotice>;
          return <TranscriptMessage key={entry.id} onContinueDuty={ask} sessionId={snapshot.session.id} message={entry.message} arrive={entry.message.role==='assistant'&&replyArrives(entry.id)} roleBreak={!!entry.message.author&&roleBreaks.has(entry.id)} assistantIdentity={assistantIdentity} onSpecialist={onSpecialist} hideIdentity={hideReplyIdentity} continued={continuations.has(entry.id)} motion={replyMotion(entry.id)}
            compactIdentity={compactLakeReplies} foldSpecialistProcess={foldSpecialistProcess} onInspectProcess={onInspect} showReplyActions={mode==='conversation'&&!hideActions&&(settledReply||!!entry.message.author)} processHeaderId={entry.id}
            dutyVisit={duty?.separateReports.has(entry.id)?dutyVisit(entry.id):undefined}/>;
        }
        if (entry.action) return <div key={entry.id}>{renderAction?.(entry.action)}</div>;
        const card=entry.card!;
        const freshText=connected&&turn===currentTurn&&!restoredText.current.has(card.id);
        const arrive=mode==='conversation'&&freshText&&isAssistantProse(entry)&&(completed==='running'||completed==='completed');
        return <ReplyArrival key={entry.id} entryId={entry.id} continued={continuations.has(entry.id)} arrive={false}>
          {['text','message'].includes(card.type)&&<ReplyProcessHeader id={entry.id} inline={!hideReplyIdentity&&!continuations.has(entry.id)}
            renderIdentity={timing=><ReplyIdentity identity={assistantIdentity} hidden={hideReplyIdentity} compact={compactLakeReplies} continued={continuations.has(entry.id)}
              motion={replyMotion(entry.id)} metadata={timing}/>}/>}
          <Card card={card} animateInitial={freshText} arrive={arrive} onOpenPlans={onOpenPlans} onOpenMemory={onOpenMemory}
          replySessionId={settledReply&&!hideActions?snapshot.session.id:undefined} replyAt={settledReply?timing?.finishedAt:undefined}/></ReplyArrival>;
      };
      const pilotLive=miniScope.live&&turn.some(entry=>entry.sre?.task.pilot);
      // The actual post-tool reply keeps its key from its first chunk onward;
      // proven pre-tool narration remains available only in execution details.
      const interimGroups=groups.filter(group=>group.entries.every(entry=>interimProse.has(entry.id)));
      const detailGroups=groups.filter(group=>processGroups.includes(group)||interimGroups.includes(group));
      const canonicalGoalId=canonicalGoalForExecution(snapshot,timingProps.cards,pilotWorkspace?.workers.map(worker=>worker.task));
      const executionDetails=[...detailGroups.map(group=>renderGroup(group)).filter(node=>node!=null),...compactionDiagnostics];
      for(const {acknowledgement} of summarySlots){
        if(!acknowledgement||interimProse.has(acknowledgement.id))continue;
        executionDetails.push(<InterimReply key={acknowledgement.id} entryId={acknowledgement.id} text={acknowledgement.content??''}/>);
      }
      if(canonicalGoalId){
        const projectId=snapshot.session.projectId;
        const records=<TaskExecutionRecords target={{
          sessionId:snapshot.session.id,projectId,taskId:canonicalGoalId,
          roleId:snapshot.superagent?.roleId??`pilot:${projectId}`,
        }} live={pilotTurnLive}/>;
        executionDetails.push(executionDetails.length
          ?<DeferredDisclosure key={canonicalGoalId} className="reply-coordination-records" summary="任务步骤与原始记录">{records}</DeferredDisclosure>
          :<Fragment key={canonicalGoalId}>{records}</Fragment>);
      }
      const hasPilotProcess=executionDetails.length>0||notices.length>0;
      const hideDialogueStatus=turnConversations.length>0&&!turnDispatchRows.length&&!canonicalGoalId&&!pilotTurnLive&&!hasPilotProcess;
      const visibleGroups=groups.filter(group=>!detailGroups.includes(group)&&!(proseInChannel&&group.entries.every(channelBody)));
      const dialogueGroups=new Set<ConversationGroup>();
      const dialogueReplies=new Map<string,SessionSnapshot['messages']>();
      for(const group of visibleGroups){
        const message=group.entries[0]?.message,reference=message?.conversation;
        if(group.entries.length!==1||reference?.kind!=='reply'||message?.author?.kind!=='specialist')continue;
        const round=turnConversations.find(round=>round.id===reference.id&&round.sourceMessageId===reference.sourceMessageId);
        if(!round)continue;
        dialogueGroups.add(group);
        const replies=dialogueReplies.get(round.id)??[];
        replies.push(message);
        dialogueReplies.set(round.id,replies);
      }
      const candidateReports=mode==='conversation'&&assistantIdentity?.pilot&&turn.some(entry=>entry.message?.role==='user')
        ?visibleGroups.filter(group=>!dialogueGroups.has(group)&&group.entries.length===1&&group.entries[0]?.message?.role==='assistant'&&group.entries[0].message.author?.kind==='specialist'):[];
      const groupedReports=turnDispatchRows.length||candidateReports.length>1?candidateReports:[];
      const savedReports=groupedReports.map(group=>group.entries[0]!.message!);
      const reports=[...turnDispatchRows.flatMap(row=>row.finalReport?[row.finalReport]:[]),...savedReports];
      const participants=pilotReportParticipants(reports.map(report=>report.author!).filter(Boolean));
      const roleWorkers=new Map<string,Set<string>>();
      for(const author of [...turnDispatchRows.map(row=>row.author),...savedReports.map(report=>report.author!)]){
        if(!author.roleId)continue;
        const workers=roleWorkers.get(author.roleId)??new Set<string>();
        workers.add(author.workerId);roleWorkers.set(author.roleId,workers);
      }
      const taskLabels=new Map((pilotWorkspace?.workers??[]).flatMap(worker=>
        (roleWorkers.get(worker.roleId)?.size??0)>1?[[worker.id,worker.task.title] as const]:[]));
      const fold=reports.length>1&&!singleSpecialist&&!pilotTurnLive&&!collaborationLive&&specialistRowsSettled&&
        (!onPilotReportsPresented||turnDispatchRows.every(row=>row.finalReport&&presentedPilotReports?.has(row.finalReport.id)));
      const lastMessage=reports.at(-1)??visibleGroups.filter(group=>!taskSummaryIds.has(group.entries[0]!.id)).at(-1)?.entries.at(-1)?.message;
      const footerReport=lastMessage?.role==='assistant'&&snapshot.session.projectId&&hasTaskProcess(lastMessage.author)?lastMessage:undefined;
      const specialistWorkers=new Set([
        ...turnDispatchRows.map(row=>row.worker.id),
        ...savedReports.map(report=>report.author!.workerId),
      ]);
      const unifiedTurn=mode==='conversation'&&assistantIdentity?.pilot&&
        (turnDispatchRows.length>=2||!singleSpecialist&&specialistWorkers.size>=2);
      const replyGroups=visibleGroups.filter(group=>!dialogueGroups.has(group)&&!groupedReports.includes(group)&&!taskSummaryIds.has(group.entries[0]!.id));
      const finalEntry=replyGroups.flatMap(group=>group.entries).filter(isAssistantProse).at(-1);
      const dispatchText=finalEntry?.message?.text??finalEntry?.card?.content;
      const hasLakeReplyBody=!hideReplyIdentity&&(dialogueSummaries.length>0||replyGroups.some(({entries:[entry]})=>
        entry&&isAssistantProse(entry)&&!continuations.has(entry.id)));
      const specialistReplies=unifiedTurn
        ?<LakeUnifiedSpecialistReply rows={turnDispatchRows} savedReports={savedReports} jointSummaryText={jointConclusionSlot?.final?.text} jointSummaryProgress={jointSummaryProgress}
            conclusionEntryId={jointConclusionSlot?.final?.id} footerReportId={footerReport?.id}
            embeddedInLakeReply={hasLakeReplyBody} assistantIdentity={assistantIdentity} resourceNicknames={resourceNicknames} dispatchText={dispatchText}
            sessionId={snapshot.session.id} connected={pilotConnected&&connected} subscribeWorkerEvents={subscribeWorkerEvents} workerSnapshots={workerSnapshots}
            onObservedTurn={onObservedTurn} onReportPresented={onPilotReportsPresented?onReportPresented:undefined} onSpecialist={onSpecialist} onInspectProcess={onInspect} taskLabels={taskLabels}/>
        :(turnDispatchRows.length>0||savedReports.length>0)&&
            <PilotReportGroup members={participants} count={reports.length} fold={fold} connected={pilotConnected&&connected}>
              <PilotSpecialistConversation rows={turnDispatchRows} arriving={arrivingSpecialists} onSpecialist={onSpecialist} connected={pilotConnected} subscribeWorkerEvents={subscribeWorkerEvents} workerSnapshots={workerSnapshots} onObservedTurn={onObservedTurn} onReportPresented={onPilotReportsPresented?onReportPresented:undefined} reportArrives={replyArrives} taskLabels={taskLabels} onInspectProcess={onInspect}/>
              {savedReports.map(message=><TranscriptMessage key={message.id} message={message} sessionId={snapshot.session.id} arrive={replyArrives(message.id)} assistantIdentity={assistantIdentity} onSpecialist={onSpecialist} hideIdentity={hideReplyIdentity} taskLabel={taskLabels.get(message.author!.workerId)}
                foldSpecialistProcess={foldSpecialistProcess} onInspectProcess={onInspect}
                dutyVisit={duty?.separateReports.has(message.id)?dutyVisit(message.id):undefined}/>)}
            </PilotReportGroup>;
      const collaboration=turnConversations.length?(footer:ReactNode)=>turnConversations.map((round,index)=>{
        const messages=dialogueReplies.get(round.id)??[];
        const summaryDelivered=summarySlots.some(slot=>slot.final?.conversation?.id===round.id);
        return <PilotConversationProgress key={round.id} round={round} connected={pilotConnected}
          process={index===0?footer:undefined} onSpecialist={onSpecialist}
          summaryDelivered={summaryDelivered} replyMemberIds={summaryDelivered?new Set(messages.map(message=>message.author!.workerId)):undefined}
          replies={messages.map(message=><TranscriptMessage key={message.id} message={message} sessionId={snapshot.session.id} arrive={replyArrives(message.id)}
            assistantIdentity={assistantIdentity} onSpecialist={onSpecialist}
            foldSpecialistProcess={foldSpecialistProcess} onInspectProcess={onInspect}/>)}/>;
      }):undefined;
      const headerSlot=finalEntry?(summaryByAnchor.get(finalEntry.id)??summaryById.get(finalEntry.id)):dialogueSummaries.at(-1);
      const replyHeaderId=headerSlot?.acknowledgement?.id??headerSlot?.id??finalEntry?.id;
      const pilotRoot=timingProps.view?.rootTurnId;
      const delegated=pilotRoot?delegation?.roots.has(pilotRoot):!pilotTurnLive&&!!delegation?.roots.size;
      const dispatchOnly=!!(delegated||retiredUnifiedAck)&&!replyHeaderId;
      const pilotNeedsAttention=pilotTurnStatus?.waiting||
        pilotTurnStatus?.phase==='settled'&&pilotTurnStatus.state&&pilotTurnStatus.state!=='回复结束';
      const hideDelegationStatus=dispatchOnly&&!pilotNeedsAttention&&
        (pilotTurnLive||turn===currentTurn&&!!snapshot.pilotWorkPending||turnDispatchRows.length>0||turnConversations.length>0||!!footerReport);
      // Group routing has its own pending indicator and an on-demand process entry.
      const quietGroupRouting=snapshot.session.workspaceRole==='group'&&!!assistantIdentity?.pilot&&!!sourceUser&&!replyHeaderId&&
        (pilotTurnStatus?.phase==='thinking'||pilotTurnStatus?.phase==='compacting'||
         pilotTurnStatus?.phase==='settled'&&pilotTurnStatus.state==='回复结束');
      const routingPhase=sourceUser===routingSource?pilotTurnStatus?.phase:undefined;
      const routingInProgress=routingPhase==='thinking'||routingPhase==='compacting';
      const pendingGroupInput=!!sourceUser&&groupRoutingSources?.has(sourceUser);
      const confirmedDispatch=!!sourceUser&&dispatchesBySource.has(sourceUser);
      const awaitingGroupDispatch=pendingGroupInput&&(!timing||timing.status==='running')&&
        (!routingPhase||routingInProgress)&&!replyHeaderId&&!delegated&&!confirmedDispatch&&
        !turnDispatchRows.length&&!turnRounds.length;
      const awaitingSpecialistProgress=groupDispatchEnabled&&confirmedDispatch&&!replyHeaderId&&!pilotNeedsAttention&&
        (!routingPhase||routingInProgress||routingPhase==='settled'&&pilotTurnStatus?.state==='回复结束')&&
        (!timing||timing.status==='running'||timing.status==='completed')&&
        (pendingGroupInput||sourceUser===routingSource&&!!snapshot.pilotWorkPending);
      const placedSummaries=new Set<string>();
      const renderSummary=(slot:PilotSummarySlot)=>{
        placedSummaries.add(slot.id);
        const anchor=slot.acknowledgement?.id??slot.id,continued=continuations.has(anchor);
        const summarizing=!slot.final&&slot.round?.state==='summarizing';
        const working=summarizing&&connected&&pilotConnected;
        const arrive=slot.final?replyArrives(slot.final.id):connected&&!!slot.acknowledgement&&!restoredText.current.has(anchor);
        return <SettledReply key={slot.id} continued={continued} roleBreak={roleBreaks.has(anchor)}>
          <ReplyArrival entryId={anchor} arrive={false} continued={continued}>
            <ReplyProcessHeader id={anchor} inline={!hideReplyIdentity&&!continued}
              renderIdentity={timing=><ReplyIdentity identity={assistantIdentity} hidden={hideReplyIdentity} compact={compactLakeReplies} continued={continued}
                motion={working?'working':summarizing?'still':'idle'} nameMotion={working} metadata={timing}/>}/>
            <PilotSummaryReply slot={slot} connected={connected&&pilotConnected} subscribe={subscribeWorkerEvents} arrive={arrive} showReplyActions={replyHeaderId===anchor}/>
          </ReplyArrival>
        </SettledReply>;
      };
      const replyContent=replyGroups.flatMap(group=>{
        const entryId=group.entries[0]!.id;
        const slot=summaryByAnchor.get(entryId)??summaryById.get(entryId);
        if(slot)return slot.acknowledgement&&slot.acknowledgement.id!==entryId?[]:[renderSummary(slot)];
        const settledReply=entryId===finalEntry?.id&&(!!finalEntry.message||executionEnded||finalEntry.card?.status!=='running'&&!(turn===currentTurn&&liveConversation));
        return [mode==='conversation'&&group.entries.every(isAssistantProse)?<SettledReply key={entryId} roleBreak={roleBreaks.has(entryId)} continued={continuations.has(entryId)}>{renderGroup(group,settledReply,unifiedTurn)}</SettledReply>:renderGroup(group,false,unifiedTurn)];
      });
      for(const slot of dialogueSummaries)if(!placedSummaries.has(slot.id))replyContent.push(renderSummary(slot));
      const conclusions=taskSummaries
        .filter(slot=>!unifiedTurn||slot.final?.jointReport?.kind==='notice')
        .filter(slot=>slot.final||specialistRowsSettled)
        .map(slot=>
        <PilotTaskConclusion key={slot.id} slot={slot} connected={connected&&pilotConnected} subscribe={subscribeWorkerEvents}
          arrive={!!slot.final&&replyArrives(slot.final.id)} renderReply={(body,working)=>
            <SettledReply roleBreak={!!(specialistReplies||collaboration)}>
              <ReplyArrival entryId={slot.id} arrive={false}>
                <ReplyIdentity identity={assistantIdentity} hidden={hideReplyIdentity} compact={compactLakeReplies}
                  motion={working?'working':!slot.final&&slot.round?.state==='summarizing'?'still':'idle'} nameMotion={working}/>
                {body}
              </ReplyArrival>
            </SettledReply>}/>);
      return <ReplyReferenceScope key={turn[0]!.id} cards={turn.flatMap(entry => entry.card ? [entry.card] : [])}><div className="ai-turn" id={conversationTurnId(snapshot.session.id, turn[0]!.id)}>
      {mode==='activity'&&<ReplyDuration assistantIdentity={assistantIdentity} {...timingProps}/>}
      {mode==='conversation'?<TurnExecutionDetails {...timingProps}
        delegated={dispatchOnly} quietGroupRouting={quietGroupRouting} renderUser={requestProcess=>turn.filter(entry=>entry.message?.role==='user').map(entry=><TranscriptMessage
          key={entry.id} sessionId={snapshot.session.id} message={entry.message!}
          dutyTitle={duty?.titles.get(entry.message?.taskReference?.taskId??'')} resources={snapshot.resources} assistantIdentity={assistantIdentity}
          onSpecialist={onSpecialist} hideIdentity={hideReplyIdentity} requestProcess={requestProcess}
          arrive={entry.id===latestUser?.id&&!restoredMessageIds.current.has(entry.id)}/>)}
        groupDispatch={groupDialogue&&sourceUser?{
          stage:awaitingGroupDispatch?(routingInProgress?'thinking':'queued'):awaitingSpecialistProgress?'dispatched':undefined,
          animate:!!(groupDispatchEnabled&&pilotConnected&&!pilotNeedsAttention),
        }:undefined}
        assistantIdentity={assistantIdentity} compactIdentity={compactLakeReplies} showThinkingAvatar={!compactLakeReplies}
        presentingReply={presentingReply} hideStatus={hideDialogueStatus||hideDelegationStatus} hideLive={turn.some(entry=>entry.sre?.task.pilot)}
        processNotices={pilotLive?undefined:notices} details={pilotLive?[]:executionDetails} onInspect={onInspect}
        footerReportId={footerReport?.id} coordinationWorkerId={hideDelegationStatus&&turnDispatchRows.length===1?turnDispatchRows[0]!.worker.id:undefined}
        replyHeaderId={replyHeaderId&&replyIdentityAnchor(replyHeaderId)} specialistReplies={specialistReplies}
        collaboration={collaboration} conclusions={conclusions}
      >{replyContent}</TurnExecutionDetails>:replyContent}
      <FileChanges live={turn===currentTurn&&(currentTiming?currentTiming.status==='running':liveConversation)} deferUntilEnd={mode==='conversation'} cards={turn.flatMap(entry => entry.card && (entry.card.type === "diff" || entry.card.type === "operation" && ["write", "edit", "multi_edit", "append", "delete"].includes(entry.card.title || "")) ? [entry.card] : [])} resources={snapshot.resources ?? []} partial={index === 0 && before > 0}/>
      <TaskProgress cards={turn.flatMap(entry => entry.card ? [entry.card] : [])} executionId={snapshot.superagent?.task.executionGoalId??snapshot.superagent?.task.taskId} legacyTurn historical={!liveConversation || (!!snapshot.superagent?.task && !hasCurrentTaskProgress(snapshot.superagent.task.state)) || turn!==(latestUser?currentTurn:turns.at(-1))}/>
      {mode==='conversation'&&!(turn===currentTurn&&liveConversation)&&<MiniBoxCompletionNotice notices={snapshot.commandStopNotices??[]} startedAt={miniStartedAt} endedAt={miniEndedAt}/>}
    </div></ReplyReferenceScope>;})}

    {mode==='conversation'&&budgetNotice&&<div className="ai-response" role="status"><ReplyIdentity identity={assistantIdentity} hidden={hideReplyIdentity} compact={compactLakeReplies}/><div className="ai-card ai-message"><AssistantMarkdown>{budgetNotice}</AssistantMarkdown></div></div>}
    {mode==='conversation'&&pendingUserSupplements(snapshot).map(item=><TranscriptMessage key={`supplement:${item.id}`} sessionId={snapshot.session.id} resources={snapshot.resources} pendingImages={item.images.length} message={{...item,images:[],sessionId:snapshot.session.id,role:'user'}}/>)}
    {mode==='activity'&&mergedSRE.filter(task=>!sreTaskFilter||task.id===sreTaskFilter).map(task=><SREEventHistory key={task.id} task={task}/>)}
  </div>;
}
export function AIPending({ session, view, refresh, runId, agentName,sreStep,attachments }: { attachments?:TextFileAttachment[]; session: string; view: AIView; refresh: () => Promise<unknown>; runId?: string; agentName?: string;sreStep?:SREPlanStep }) {
  const [confirmation, setConfirmation] = useState(""); const [requestBusy, setBusy] = useState(false); const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState<string>(); const decisionFlight = useRef<string | undefined>(undefined);
  const currentApproval = useRef(view.pending?.id); currentApproval.current = view.pending?.id;
  useEffect(() => { setConfirmation(""); setError(""); setSubmitted(undefined); decisionFlight.current = undefined; }, [view.pending?.id]);
  const p = view.pending; if (!p) return null;
  const busy = requestBusy || submitted === p.id;
  const {title,note} = approvalPresentation(p);
  const opening = p.kind === "terminal_open";
  const description = p.kind === "mcp" ? p.target : p.kind === "resource_import" ? `${p.target}。下列连接会立即加入资源列表；已有连接会跳过。` : p.kind === "resource_select" ? `当前会话有多个主机资源。请确认本次使用 ${p.target}${p.needsTerminal ? "，并创建该资源的终端" : ""}；也可以拒绝后在设置的会话配置中选择目标。` : opening && p.call.name === "inspect_host" ? `为 ${p.target} 创建持续终端，并读取系统、内存和进程状态。授权只覆盖本次创建；手动关闭后会重新申请。` : p.needsTerminal ? `为 ${p.target} 创建持续终端，并执行下面这一次操作。` : `${p.target} · ${p.call.name}`;
  const decide = async (accept: boolean) => {
    if (decisionFlight.current === p.id) return;
    decisionFlight.current = p.id; setBusy(true); setError("");
    try {
      await api.aiOperation(session, runId ? "agentDecision" : "decision", { id: p.id, accept, confirmation, ...(runId ? {runId} : {}) });
      setSubmitted(p.id); await refresh();
    } catch (error) {
      if (decisionFlight.current === p.id) decisionFlight.current = undefined;
      try { await refresh(); } catch { /* Preserve the original decision error. */ }
      if (currentApproval.current === p.id) setError(readableError(error));
    } finally { setBusy(false); }
  };
  let args: unknown = p.call.arguments; try { args = JSON.parse(p.call.arguments); } catch {}
  if(p.kind==="mcp"&&args&&typeof args==="object"&&"arguments" in args)args=(args as {arguments:unknown}).arguments;
  if(runId && args && typeof args === "object") args=Object.fromEntries(Object.entries(args).filter(([key])=>!["asset_ref","terminal_id","runtime"].includes(key)));
  if(p.call.name==='stage_attachment'&&p.kind==='file_write'&&!sreStep?.action&&attachmentApprovalInfo(p,attachments))return <AttachmentApproval approval={p} attachments={attachments} confirmation={confirmation} onConfirmation={setConfirmation} busy={busy} error={error} remaining={!runId?view.pendingApprovals?.length:0} onDecide={accept=>void decide(accept)}/>;
  if(!sreStep?.action&&fileApprovalInfo(p))return <FileOperationApproval key={p.id} approval={p} agentName={agentName} confirmation={confirmation} onConfirmation={setConfirmation} busy={busy} error={error} remaining={!runId?view.pendingApprovals?.length:0} onDecide={accept=>void decide(accept)}/>;
  if(sreStep?.action)return <section className="ai-pending sre-confirm" aria-label="专员操作确认"><header><span><Glyph name={opening?'terminal':'return'} size={17}/><strong>{opening?title:sreStep.description}</strong></span><span className="sre-state state-waiting_approval">待确认</span></header><p>{description}</p><dl className="sre-confirm-meta"><div><dt>目标</dt><dd>{p.target}</dd></div><div><dt>影响</dt><dd>{sreStep.action.impact}</dd></div></dl><p className="sre-confirm-stop"><Glyph name="shield" size={13}/>{sreStep.action.stopCondition}</p><details className="sre-confirm-details"><DisclosureSummary>查看执行详情</DisclosureSummary><pre>{JSON.stringify(args,null,2)}</pre><p>依据：{sreStep.action.reason}</p><p>回退：{sreStep.action.rollback}</p>{p.preview&&<div className="ai-diff-columns"><pre>{p.preview.before}</pre><pre>{p.preview.after}</pre></div>}</details>{p.confirmation&&<label>请输入「{p.confirmation}」<input value={confirmation} onChange={event=>setConfirmation(event.target.value)} autoComplete="off"/></label>}{error&&<p role="alert">{error}</p>}<footer className="sre-confirm-footer"><small>尚未执行变更</small><div className="ai-pending-actions"><button type="button" disabled={busy} onClick={()=>void decide(false)}>拒绝</button><button type="button" disabled={busy||!!p.confirmation&&confirmation!==p.confirmation} onClick={()=>void decide(true)}>{busy?'处理中…':opening?'允许创建并继续':'确认并执行'}</button></div></footer></section>;
  return <OperationApproval key={p.id} approval={p} title={title} note={note} description={description} args={args} agentName={agentName} confirmation={confirmation} onConfirmation={setConfirmation} busy={busy} error={error} remaining={!runId?view.pendingApprovals?.length:0} onDecide={accept=>void decide(accept)}>
    {p.preview?.resources ? <ImportResourceRows rows={p.preview.resources}/> : p.preview && <div className="ai-diff-columns"><pre>{p.preview.before}</pre><pre>{p.preview.after}</pre></div>}
  </OperationApproval>;
}
export function AIControls({ snapshot, refresh, optionsOpen, onCloseOptions, permissionsOpen, permissionAnchor, onClosePermissions, hideQuestion = false }: { snapshot: SessionSnapshot; refresh: () => Promise<unknown>; optionsOpen: boolean; onCloseOptions: () => void; permissionsOpen: boolean; permissionAnchor: RefObject<HTMLButtonElement | null>; onClosePermissions: () => void; hideQuestion?: boolean }) {
  const open = optionsOpen;
  const session = snapshot.session.id; const view = snapshot.ai!;
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [options, setOptions] = useState<Record<string, unknown>>({ profile: "core", runtime: "local", asset_ref: "", terminal_id: "", container_id: "", userPrompt: "", contextBudgetMode: "auto", contextWindow: 64000, maxSteps: 500 });
  const [selectedPreset, setSelectedPreset] = useState(""); const [presets, setPresets] = useState<AIPreset[]>([]); const [presetTitle, setPresetTitle] = useState("");
  const running = view.status === "running" || view.status === "waiting_approval";
  useEffect(() => { let cancelled = false; setOptions({ profile: "core", runtime: "local", asset_ref: "", terminal_id: "", container_id: "", userPrompt: "", contextBudgetMode: "auto", contextWindow: 64000, maxSteps: 500, ...permissionDefaults }); void Promise.all([api.aiOptions(session), api.aiPresets()]).then(([data, list]) => { if (!cancelled) { setOptions({ profile: "core", runtime: "local", asset_ref: "", terminal_id: "", container_id: "", userPrompt: "", contextBudgetMode: "auto", contextWindow: 64000, maxSteps: 500, ...permissionDefaults, ...data }); setPresets(list); } }).catch(error => { if (!cancelled) setError(readableError(error)); }); return () => { cancelled = true; }; }, [session]);
  const work = async (fn: () => Promise<unknown>) => { setBusy(true); setError(""); try { await fn(); await refresh(); } catch (error) { setError(readableError(error)); } finally { setBusy(false); } };
  const selectTarget = (id: string) => { const resource = snapshot.resources.find(r => r.id === id); setOptions({ ...options, asset_ref: id, terminal_id: "", runtime: resource?.kind === "ssh" ? "ssh" : resource?.kind === "docker" ? "container" : "local" }); };
  return <>{error && <p className="form-error" role="alert">{error}</p>}<PermissionSettings open={permissionsOpen && snapshot.session.workspaceRole!=="role" && snapshot.session.workspaceRole!=="worker"} anchor={permissionAnchor} options={options} error={error} disabled={running} saving={busy} onClose={onClosePermissions} onChange={(key, value) => void work(async () => { const saved = await api.aiOperation<Record<string, unknown>>(session, "configure", {[key]: value}); setOptions(current => ({...current, ...saved})); })}/> {open && <div className="modal-scrim"><section className="ai-options modal" role="dialog" aria-modal="true" aria-label="会话配置"><div className="modal-header"><h2>会话配置</h2><button type="button" onClick={onCloseOptions} aria-label="关闭会话配置">关闭</button></div><ResourceMemory snapshot={snapshot} disabled={busy || running}/><AdoptTerminalPicker snapshot={snapshot} refresh={refresh} disabled={busy || running}/><label>场景<AppSelect value={String(options.profile)} onChange={event => setOptions({ ...options, profile: event.target.value })}><option value="core">通用运维</option><option value="terminal2">当前终端</option><option value="db-query-editor">数据库查询</option></AppSelect></label><label>Shell / 文件目标<AppSelect value={String(options.asset_ref || "")} onChange={event => selectTarget(event.target.value)}><option value="">运行服务的本机</option>{snapshot.resources.filter(r => ["local", "ssh", "docker"].includes(r.kind)).map(resource => <option key={resource.id} value={resource.id}>{resource.name}</option>)}</AppSelect></label>{options.runtime === "container" && <label>容器名称或 ID<input value={String(options.container_id || "")} onChange={event => setOptions({ ...options, container_id: event.target.value })}/></label>}<label>当前终端<AppSelect value={String(options.terminal_id || "")} onChange={event => { const t = snapshot.terminals.find(t => t.id === event.target.value); const r = snapshot.resources.find(r => r.id === t?.resourceId); setOptions({ ...options, terminal_id: event.target.value, ...(r ? { asset_ref: r.id, runtime: r.kind === "ssh" ? "ssh" : "local" } : {}) }); }}><option value="">未选择</option>{snapshot.terminals.filter(t => t.status !== "disconnected").map((t: TerminalSession) => <option value={t.id} key={t.id}>{snapshot.resources.find(r => r.id === t.resourceId)?.name} · 终端 {t.id.slice(0, 8)} · {t.holder === "agent" ? "Agent 持有" : "用户持有"}</option>)}</AppSelect></label><label>提示词预设<AppSelect defaultValue="" onChange={event => { setSelectedPreset(event.target.value); const p = presets.find(p => p.id === event.target.value); if (p) { setOptions({ ...options, userPrompt: p.content }); setPresetTitle(p.title); } }}><option value="">自定义</option>{presets.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</AppSelect></label><label>附加任务提示词<textarea rows={4} value={String(options.userPrompt || "")} onChange={event => setOptions({ ...options, userPrompt: event.target.value })}/></label><label>预设名称<input value={presetTitle} onChange={event => setPresetTitle(event.target.value)}/></label><label>上下文预算<AppSelect value={String(options.contextBudgetMode || "auto")} onChange={event => setOptions({ ...options, contextBudgetMode: event.target.value })}><option value="auto">自动 · 跟随模型容量</option><option value="manual">手动设置</option></AppSelect></label><div className="ai-option-row"><label>{options.contextBudgetMode === "manual" ? "手动预算（tokens）" : "自动预算（tokens）"}<input type="number" min={2048} max={2000000} disabled={options.contextBudgetMode !== "manual"} value={Number(options.contextWindow)} onChange={event => setOptions({ ...options, contextWindow: Number(event.target.value) })}/></label>{options.agentRuntime!=='typescript'&&<label>工具循环上限<input type="number" min={1} max={500} value={Number(options.maxSteps)} onChange={event => setOptions({ ...options, maxSteps: Number(event.target.value) })}/></label>}</div><div className="ai-option-buttons"><button disabled={busy || running} onClick={() => void work(() => api.aiOperation(session, "configure", options))}>保存会话配置</button><button disabled={busy || !presetTitle || !options.userPrompt} onClick={() => void work(async () => { await api.saveAIPreset({ title: presetTitle, content: String(options.userPrompt) }); setPresets(await api.aiPresets()); })}>保存为预设</button><button disabled={busy || !selectedPreset} onClick={() => void work(async () => { await api.deleteAIPreset(selectedPreset); setSelectedPreset(""); setPresets(await api.aiPresets()); })}>删除所选预设</button><button disabled={busy || running || !view.turns} onClick={() => void work(async () => { await api.aiOperation(session, "extractPreset"); setPresets(await api.aiPresets()); })}>从会话提取预设</button><button disabled={busy || running} onClick={() => void work(() => api.aiOperation(session, "compact"))}>压缩上下文</button><button disabled={busy || running || !view.turns} onClick={() => void work(() => api.aiOperation(session, "rollback"))}>回退一轮模型历史</button><button disabled={busy || running} onClick={() => void work(() => api.aiOperation(session, "undoFile"))}>恢复最近文件变更</button><button disabled={busy || running} onClick={() => void work(() => api.aiOperation(session, "clear"))}>清空模型上下文</button></div><p>自动预算使用已知模型容量的 90%，另预留单次输出；容量未知时使用 64K。压缩只整理模型上下文，历史消息和原始操作记录保留。</p><p>回退历史不会撤销已执行命令。恢复文件前会检查内容是否被其他操作修改。</p></section></div>}{!hideQuestion && view.question && <AgentQuestion session={session} request={view.question} refresh={refresh}/>} {view.pending && <AIPending attachments={snapshot.messages.flatMap(message=>message.files??[])} session={session} view={view} refresh={refresh}/>}</>;
}

export function ContextReferencePicker({ snapshot, onAdd }: { snapshot: SessionSnapshot; onAdd: (reference: Record<string, unknown>) => void }) {
 const [open, setOpen] = useState(false), [kind,setKind] = useState("file"), [resource,setResource] = useState(""), [path,setPath] = useState(""), [container,setContainer] = useState(""), [schema,setSchema] = useState("public"), [table,setTable] = useState(""), [terminal,setTerminal] = useState(""), [block,setBlock] = useState("");
 const [entries,setEntries] = useState<Array<{id:string;command:string}>>([]), [error,setError] = useState("");
 useEffect(() => { let cancelled=false; if(kind==="block"&&terminal) void api.terminalHistory(snapshot.session.id,terminal).then(history=>{if(!cancelled)setEntries(history.entries)}).catch(error=>{if(!cancelled)setError(readableError(error))});return()=>{cancelled=true}; },[kind,terminal,snapshot.session.id]);
 const selected = snapshot.resources.find(r=>r.id===resource);
 const add = () => { setError("");let ref:Record<string,unknown>;
   if(kind==="file"){if(!selected||!path.startsWith("/")||selected.kind==="docker"&&!container){setError("选择文件目标并填写绝对路径；容器目标还需要名称");return;}ref={kind:`file-${selected.kind==="docker"?"container":selected.kind}`,asset_ref:resource,path,container_id:container,label:path}}
   else if(kind==="db"){if(!selected||!schema||!table){setError("选择数据库并填写 schema / 表名");return;}ref={kind:"db-object",asset_ref:resource,schema,table,db:selected.settings?.database||"",label:`${selected.name} · ${schema}.${table}`}}
   else{if(!terminal||kind==="block"&&!block){setError("选择终端和命令记录");return;}ref={kind:kind==="block"?"terminal-command-block":"terminal-tab",terminal_id:terminal,block_id:block,label:kind==="block"?entries.find(e=>e.id===block)?.command||"命令记录":"当前终端"}}
   onAdd(ref);setOpen(false);
 };
 return <><button className="image-attach-button" type="button" onClick={()=>setOpen(true)}>引用上下文</button>{open&&<div className="modal-scrim"><section className="modal" role="dialog" aria-modal="true" aria-label="引用上下文"><h2>引用上下文</h2><label className="field-label">类型<AppSelect value={kind} onChange={e=>{setKind(e.target.value);setResource("")}}><option value="file">文件</option><option value="db">数据库表</option><option value="terminal">终端</option><option value="block">命令记录</option></AppSelect></label>{kind==="file"||kind==="db"?<><label className="field-label">资源<AppSelect value={resource} onChange={e=>setResource(e.target.value)}><option value="">选择会话资源</option>{snapshot.resources.filter(r=>kind==="db"?r.kind==="database":["local","ssh","docker"].includes(r.kind)).map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</AppSelect></label>{kind==="file"?<><label className="field-label">文件绝对路径<input value={path} onChange={e=>setPath(e.target.value)} placeholder="/etc/nginx/nginx.conf"/></label>{selected?.kind==="docker"&&<label className="field-label">容器名称<input value={container} onChange={e=>setContainer(e.target.value)}/></label>}</>:<><label className="field-label">Schema / 命名空间<input value={schema} onChange={e=>setSchema(e.target.value)}/></label><label className="field-label">表名<input value={table} onChange={e=>setTable(e.target.value)}/></label></>}</>:<><label className="field-label">终端<AppSelect value={terminal} onChange={e=>{setTerminal(e.target.value);setBlock("")}}><option value="">选择终端</option>{snapshot.terminals.map(t=><option key={t.id} value={t.id}>{snapshot.resources.find(r=>r.id===t.resourceId)?.name} · 终端 {t.id.slice(0,8)} · {t.status}</option>)}</AppSelect></label>{kind==="block"&&<label className="field-label">命令记录<AppSelect value={block} onChange={e=>setBlock(e.target.value)}><option value="">选择命令</option>{entries.map(e=><option key={e.id} value={e.id}>{e.command}</option>)}</AppSelect></label>}</>}{error&&<p className="form-error">{error}</p>}<div className="modal-actions"><button type="button" className="button secondary" onClick={()=>setOpen(false)}>取消</button><button type="button" className="button primary" onClick={add}>添加引用</button></div></section></div>}</>;
}

function ResourceMemory({snapshot,disabled}:{snapshot:SessionSnapshot;disabled:boolean}) {
 const [ids,setIds]=useState<string[]>([]),[error,setError]=useState("");
 useEffect(()=>{let cancelled=false;void api.referenceMemory(snapshot.session.id).then(ids=>{if(!cancelled)setIds(ids)}).catch(e=>{if(!cancelled)setError(readableError(e))});return()=>{cancelled=true}},[snapshot.session.id,snapshot.ai?.turns]);
 return <div><p>已记住的资源：{ids.map(id=>snapshot.resources.find(r=>r.id===id)?.name).filter(Boolean).join("、") || "无"}</p><button type="button" disabled={disabled||!ids.length} onClick={()=>void api.aiOperation(snapshot.session.id,"clearReferences").then(()=>setIds([])).catch(e=>setError(readableError(e)))}>清除资源访问记忆</button>{error&&<p role="alert">{error}</p>}</div>
}
function AdoptTerminalPicker({snapshot,refresh,disabled}:{snapshot:SessionSnapshot;refresh:()=>Promise<unknown>;disabled:boolean}) {
 const [list,setList]=useState<Array<TerminalSession & {ownerTitle:string}>>([]),[selected,setSelected]=useState(""),[error,setError]=useState("");
 useEffect(()=>{let cancelled=false;void api.availableTerminals(snapshot.session.id).then(value=>{if(!cancelled)setList(value.filter(t=>t.sessionId!==snapshot.session.id))}).catch(e=>{if(!cancelled)setError(readableError(e))});return()=>{cancelled=true}},[snapshot.session.id]);
 const term=list.find(t=>t.id===selected);
 return list.length ? <div><label>采用同项目其他会话的终端<AppSelect value={selected} onChange={e=>setSelected(e.target.value)}><option value="">选择明确终端</option>{list.map(t=><option key={t.id} value={t.id}>{t.ownerTitle} · {snapshot.resources.find(r=>r.id===t.resourceId)?.name} · {t.id.slice(0,8)} · {t.holder}</option>)}</AppSelect></label><p>授权允许访问选中终端，所有权和历史记录仍属于原会话。执行前须明确交给当前 Agent。</p><button type="button" disabled={disabled||!term} onClick={()=>void api.adoptTerminal(snapshot.session.id,term!.id,term!.generation,true).then(refresh).catch(e=>setError(readableError(e)))}>允许访问并绑定选中终端</button>{term&&<button type="button" disabled={disabled||term.status!=="ready"} onClick={()=>void api.terminalControl(snapshot.session.id,term.id,"agent").then(refresh).catch(e=>setError(readableError(e)))}>将选中终端交给当前 Agent</button>}{error&&<p role="alert">{error}</p>}</div> : null
}
