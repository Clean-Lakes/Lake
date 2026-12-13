import type {DutyNoticeCard, Message, SpecialistReplyAuthor, SuperWorkspace, WorkSession} from '../../shared/contracts';
import type {LocalDuty, LocalDutyCase} from '../../shared/local-duty';
import type {DutyWorkspace} from './useLocalDuties';
import {boundDutyGroup} from './localDutyModel';

export function dutyPreviewStatus(duty:LocalDuty, item:LocalDutyCase, workspace:DutyWorkspace) {
  if (item.resolvedAt) return '已恢复';
  if (item.takenAt) return '已接手';
  if (!duty.enabled) return '已暂停';
  if (item.inactive) return '已停止跟踪';
  if (duty.blocker) return '待核对';
  if (!workspace.connected || workspace.error || duty.checkError) return '状态未知';
  if (item.sshMetric) {
    // One sample per minute. Do not call an old reading current after sleep or a lost connection.
    const at=Date.parse(item.sshSample?.observedAt??'');
    if (!Number.isFinite(at) || Date.now()-at>150_000) return '状态未知';
    return item.deliveries>1?'仍超限':'已超限';
  }
  if (duty.receiverReady===false) return '状态未知';
  return item.critical?'严重告警':'告警中';
}

type Session=Pick<WorkSession,'id'|'projectId'|'workspaceRole'>;
type Match={duty:LocalDuty;item:LocalDutyCase};
export type DutyChatCard={
  notice:DutyNoticeCard;
  author:SpecialistReplyAuthor;
  status:string;
  progress:string;
  updatedAt:string;
  report?:Message;
};

function legacyNotice(message:Message, match:Match|undefined, local:DutyWorkspace|undefined, roleName:string):DutyNoticeCard|undefined {
  if (!match || !local || !message.dutyNotice || !message.taskReference) return;
  const {duty,item}=match;
  if (!boundDutyGroup(local.groups,duty.roleId,item)) return;
  const resource=local.resources.find(r=>r.id===duty.resourceId && r.projectId===local.projectId);
  if (!resource) return;
  return {
    dutyId:duty.id,caseId:item.id,kind:message.dutyNotice,roleId:duty.roleId,roleName,resourceName:resource.name,
    title:item.title,instance:item.instance,startsAt:item.startsAt,critical:item.critical,sshMetric:item.sshMetric,
  };
}

// This is a presentation-only join. Never infer a binding from the human-readable alert text.
export function dutyChat(
  session:Session, messages:readonly Message[], workspace:DutyWorkspace|undefined,
  pilot:SuperWorkspace|null|undefined, slotted:ReadonlySet<string>,
) {
  const cards=new Map<string,DutyChatCard>();
  const folded=new Set<string>();
  const titles=new Map<string,string>();
  const separateReports=new Set<string>();
  let railTargetId:string|undefined;
  const notices=messages.filter(m=>m.sessionId===session.id && m.role==='system' && m.id.startsWith('duty_notice_'));
  if (!notices.length) return {cards,folded,titles,separateReports,railTargetId};
  const local=workspace?.projectId===session.projectId?workspace:undefined;
  const target=session.workspaceRole==='group'&&local?.railTarget?.sessionId===session.id?local.railTarget:undefined;
  const byCase=new Map<string,Match>(), byTask=new Map<string,Match>();
  for (const duty of local?.duties??[]) {
    for (const item of duty.cases) {
      if (item.groupSessionId ? item.groupSessionId!==session.id || session.workspaceRole!=='group'
        : session.workspaceRole!=='router' && !local?.channels.some(c=>c.roleId===duty.roleId&&c.sessionId===session.id)) continue;
      byCase.set(item.id,{duty,item});
      if (item.taskId) byTask.set(item.taskId,{duty,item});
    }
  }
  const workers=new Map((pilot?.project.projectId===session.projectId?pilot.workers:[])
    .filter(w=>w.localDuty&&!w.parentWorkerId&&w.pilotSessionId===session.id&&
      w.sessionId===w.task.sessionId&&(!w.task.projectId||w.task.projectId===session.projectId))
    .map(w=>[w.task.taskId,w]));
  // The message stream can deliver recovery before the next duty poll.
  const recoveries=new Map(notices.flatMap(m=>m.dutyCard?.kind==='recovered'?
    [[m.dutyCard.caseId,m.dutyCard] as const]:[]));
  const byReport=new Map<string,Message>();
  for (const m of messages) {
    if (m.sessionId!==session.id || m.role!=='assistant' || !m.author?.taskId || m.conversation ||
        m.author.conversationId || m.jointReport || m.dispatch || slotted.has(m.id) || !m.id.startsWith('report_')) continue;
    // A later revision (for example after a follow-up) can have its own reply.
    // Keep it in place and use only the host-confirmed delivery for this worker.
    const worker=workers.get(m.author.taskId);
    if (worker?.pilotReport?.messageId===m.id && worker.id===m.author.workerId &&
        worker.roleId===m.author.roleId && worker.sessionId===m.author.sessionId) separateReports.add(m.id);
    if (m.replyToMessageId && !m.replyToMessageId.startsWith('duty_notice_')) continue;
    if (!byReport.has(m.author.taskId)) byReport.set(m.author.taskId,m);
  }
  for (const message of notices) {
    const saved=message.dutyCard, ref=message.taskReference?.taskId;
    const match=saved?byCase.get(saved.caseId):ref?byTask.get(ref):undefined;
    const {item,duty}=match??{};
    if (match && ((saved && (saved.dutyId!==match.duty.id || saved.roleId!==match.duty.roleId)) ||
        (ref && ref!==match.item.taskId))) continue;
    const taskId=ref??item?.taskId;
    const worker=taskId?workers.get(taskId):undefined;
    const roleId=saved?.roleId??duty?.roleId;
    if (!roleId || (worker && worker.roleId!==roleId)) continue;
    const channel=local?.channels.find(c=>c.roleId===roleId && c.projectId===session.projectId);
    const roleName=saved?.roleName??worker?.roleName??channel?.roleName;
    if (!roleName) continue;
    // Prior group reminders have a host task reference, but no snapshot. Keep the
    // original text if the corresponding case is no longer available.
    const notice=saved?{...saved}:legacyNotice(message,match,local,roleName);
    if (!notice) continue;
    const recovery=notice.kind==='recovered';
    const closed=recoveries.get(notice.caseId);
    let status=recovery?'已恢复':'状态未知';
    let updatedAt=notice.observedAt??notice.resolvedAt??message.createdAt;
    if (closed && closed.dutyId===notice.dutyId && closed.roleId===roleId && closed.resolvedAt) {
      status='已恢复';
      notice.resolvedAt=closed.resolvedAt;
      notice.value=closed.value;
      notice.observedAt=closed.observedAt;
      updatedAt=closed.observedAt??closed.resolvedAt;
    } else if (local && duty && item) {
      const valid=!item.groupSessionId || !!boundDutyGroup(local.groups,roleId,item);
      if (valid) {
        if (!recovery) status=dutyPreviewStatus(duty,item,local);
        notice.resolvedAt=item.resolvedAt??notice.resolvedAt;
        updatedAt=item.resolvedAt??item.lastSeenAt;
        if (item.sshMetric && item.sshSample) {
          notice.value=item.sshSample[item.sshMetric];
          notice.observedAt=updatedAt=item.sshSample.observedAt;
          if (!item.inactive && duty.scope.kind==='ssh') {
            notice.threshold??=duty.scope.thresholds[item.sshMetric];
            notice.strict??=item.sshStrict;
          }
        }
      }
    }
    const linked=taskId?byReport.get(taskId):undefined;
    const report=!recovery && linked && !folded.has(linked.id) && linked.author?.roleId===roleId &&
      (!worker || linked.author.workerId===worker.id) && (!linked.replyToMessageId || linked.replyToMessageId===message.id)
      ?linked:undefined;
    if (report) {
      folded.add(report.id);
      separateReports.delete(report.id);
    }
    // A case can have both an initial alert and a recovery in this group.
    // Desktop notifications always identify one specific system message.
    if (target && 'noticeId' in target) {
      if (target.projectId===session.projectId && target.noticeId===message.id && message.dutyNotice===notice.kind) railTargetId=message.id;
    } else if (!recovery && target && target.roleId===roleId && target.caseId===notice.caseId && target.dutyId===notice.dutyId) {
      if (!target.reportId || target.reportId===report?.id) railTargetId=message.id;
      else if (target.reportId===worker?.pilotReport?.messageId && separateReports.has(target.reportId)) railTargetId=target.reportId;
    }
    if (ref) titles.set(ref,roleName);
    const author:SpecialistReplyAuthor={
      kind:'specialist',name:roleName,roleId,taskId,workerId:worker?.id??report?.author?.workerId??'',
      sessionId:worker?.sessionId??report?.author?.sessionId??channel?.sessionId??session.id,
      channelSessionId:channel?.sessionId??report?.author?.channelSessionId,
      avatarId:notice.avatarId??worker?.avatarId??channel?.avatarId,
      execution:notice.execution??report?.author?.execution??channel?.execution,
    };
    const state=worker?.task.state;
    const progress=notice.kind==='failed'||item?.error?'自动排查暂不可用'
      :item?.takenAt?'已由你接手'
      :worker?.task.reportedOutcome==='partial'?'已提交部分结果'
      :report || state==='completed'?'排查已完成'
      :state==='waiting_user'?'等待确认'
      :state==='queued'?'等待排查'
      :state==='running'||state==='waiting_external'?'排查中'
      :state?'排查已中止':taskId?'已委托排查':'';
    cards.set(message.id,{notice,author,status,progress,updatedAt,report});
  }
  return {cards,folded,titles,separateReports,railTargetId};
}
