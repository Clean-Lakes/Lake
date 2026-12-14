import {lazy, Suspense, useEffect, useLayoutEffect, useRef, useState} from 'react';
import type {SpecialistChannelInfo,SuperWorkspace} from '../../shared/contracts';
import type {DutyRailEntry} from './dutyRailModel';
import {LakeIslandActivity, LakeIslandDuty} from './LakeIslandActivity';
import {participantPhaseLabel} from './lakeIslandGraphModel';
import type {ExternalAgentStatus} from '../../shared/external-agents';
import {Glyph} from './Icons';
import {LakeIslandQuestionCard} from './LakeIslandQuestionCard';
import type {IslandQuestionTarget, LakeIslandStage} from './lakeIslandStage';
import {SuperRoleAvatar} from './SuperRoleAvatar';
import type {PilotParticipant} from './superPilotActivity';

const activeRunStarts = new Map<string, number>();

function formatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = String(Math.floor(safe / 60)).padStart(2, '0');
  const secs = String(safe % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

/** Tracks live elapsed running time per session without placing conditional hooks inside AppContent. */
export function useIslandElapsed(active: boolean, resetKey = 'default'): string {
  const [elapsedSec, setElapsedSec] = useState(0);
  useEffect(() => {
    if (!active) {
      activeRunStarts.delete(resetKey);
      setElapsedSec(0);
      return;
    }
    const existingStart = activeRunStarts.get(resetKey);
    const startedAt = existingStart ?? Date.now();
    if (existingStart === undefined) activeRunStarts.set(resetKey, startedAt);
    const sync = () => setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    sync();
    const timer = window.setInterval(sync, 1000);
    return () => window.clearInterval(timer);
  }, [active, resetKey]);
  return formatElapsed(elapsedSec);
}

/** Compact pill status widget showing either stage-aware lifecycle copy or legacy dots + elapsed time. */
export function LakeIslandCompactLive({
  active,
  resetKey,
  label,
  stage,
  summary,
}: {
  active: boolean;
  resetKey?: string;
  label: string;
  stage?: Exclude<LakeIslandStage, 'idle'>;
  summary?: string;
}) {
  const elapsed = useIslandElapsed(active && stage !== 'waiting', resetKey);
  if (!stage) {
    return <span className="lake-island-compact-live">
      <span className="lake-island-dots" role="img" aria-label={label}><i/><i/><i/></span>
      <span className="lake-island-elapsed">{elapsed}</span>
    </span>;
  }
  return <span className="lake-island-compact-live" data-stage={stage} title={label}>
    <span className="lake-island-compact-divider" aria-hidden="true"/>
    <span className="lake-island-compact-mask">
      <span key={`${stage}:${summary || label}`} className="lake-island-compact-text" data-shimmer={stage !== 'waiting' && stage !== 'choose' || undefined}>{summary || label}</span>
    </span>
    {stage === 'intake' && <span className="lake-island-elapsed">{elapsed}</span>}
    <span className="lake-island-compact-mark" data-stage={stage} role="img" aria-label={label}>
      {stage === 'waiting'
        ? <Glyph name="shieldOutline" size={14}/>
        : stage === 'choose'
          ? <span className="lake-island-choose-dot" aria-hidden="true"/>
          : <svg className="lake-island-spinner" width={15} height={15} viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.8"/>
            <path d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
          </svg>}
    </span>
  </span>;
}

export type LakeIslandDrawerProps = {
  expanded?: boolean;
  workspace?: SuperWorkspace | null;
  workspaceConnected?: boolean;
  duty?: DutyRailEntry;
  onOpenDuty?: (entry: DutyRailEntry) => void;
  title: string;
  sessionKey?: string;
  projectName?: string;
  statusLabel: string;
  elapsedLabel?: string;
  tone?: string;
  stage?: LakeIslandStage;
  pilot?: boolean;
  showIcon?: boolean;
  running?: boolean;
  waiting?: boolean;
  participants: readonly PilotParticipant[];
  channels?: readonly SpecialistChannelInfo[];
  agentStatuses?: readonly ExternalAgentStatus[];
  checkingExecutors?: boolean;
  guest?: boolean;
  inspectorAvailable?: boolean;
  inspectorOpen?: boolean;
  stoppable?: boolean;
  stopping?: boolean;
  question?: IslandQuestionTarget;
  questionCount?: number;
  questionConnected?: boolean;
  onAnswerQuestion?: () => Promise<unknown>;
  onToggleInspector?: () => void;
  onStop?: () => void;
  onOpenSpecialist?: (roleId: string) => void;
  onOpenApproval?: (workerId: string) => void;
  onConfigureSpecialist?: (channel: SpecialistChannelInfo) => void;
  onClose: () => void;
};

const Process = lazy(() => import('./LakeIslandProcess').then(({LakeIslandProcess}) => ({default: LakeIslandProcess})));

type ProcessSelection = {members: readonly PilotParticipant[]; initialKey?: string};

// Keep the selected assignments available for reading when the live island
// returns to idle or a decision takes priority. App keys the drawer by session.
export function LakeIslandDrawer(props: LakeIslandDrawerProps) {
  const {expanded, workspace, workspaceConnected, sessionKey, participants} = props;
  const [process, setProcess] = useState<ProcessSelection>();
  const previous = useRef<ReadonlySet<string> | undefined>(undefined);
  useLayoutEffect(() => {
    previous.current = expanded && workspaceConnected
      ? new Set(participants.flatMap(p => p.assignment ? [p.assignment.id] : [])) : undefined;
  });
  return <>
    <IslandContent {...props} previousAssignments={previous.current}
      onProcess={(members, initialKey) => setProcess({members, initialKey})}/>
    {process && !props.guest && workspace?.active && sessionKey && workspace.project.routerSessionId === sessionKey &&
      <Suspense fallback={null}>
        <Process workspace={workspace} connected={!!workspaceConnected} members={process.members}
          live={participants} initialKey={process.initialKey} onClose={() => setProcess(undefined)}/>
      </Suspense>}
  </>;
}

function IslandContent({
  previousAssignments,
  onProcess,
  expanded = false,
  workspace,
  workspaceConnected = false,
  duty,
  onOpenDuty,
  title,
  sessionKey,
  projectName,
  statusLabel,
  elapsedLabel,
  tone = 'neutral',
  stage,
  pilot = false,
  showIcon = true,
  running = false,
  waiting = false,
  participants,
  channels = [],
  agentStatuses,
  checkingExecutors = false,
  guest = false,
  inspectorAvailable = false,
  inspectorOpen = false,
  stoppable = false,
  stopping = false,
  question,
  questionCount,
  questionConnected = true,
  onAnswerQuestion,
  onToggleInspector,
  onStop,
  onOpenSpecialist,
  onOpenApproval,
  onConfigureSpecialist,
  onClose,
}: LakeIslandDrawerProps & {
  previousAssignments?: ReadonlySet<string>;
  onProcess: (members: readonly PilotParticipant[], initialKey?: string) => void;
}) {
  const liveElapsed = useIslandElapsed(running, sessionKey);
  const displayElapsed = elapsedLabel ?? (running ? liveElapsed : undefined);
  const executors = channels.map(channel => {
    const execution = channel.execution;
    const status = execution?.kind === 'acp' ? agentStatuses?.find(agent => agent.projectId === channel.projectId &&
      agent.id === execution.agent && (execution.revision === undefined || agent.revision === execution.revision)) : undefined;
    return {channel, status};
  });
  const readyCount = executors.filter(({status}) => status?.assignmentReady === true).length;
  const allReady = channels.length > 0 && readyCount === channels.length;
  const needsSetup = !running && !waiting && !checkingExecutors && executors.find(({status}) => status?.assignmentReady !== true);
  const readinessLabel = checkingExecutors ? '检测中' : !agentStatuses ? '待确认' : `${readyCount}/${channels.length} 就绪`;
  const movingCount = participants.filter(person => person.moving).length;
  const reportedCount = participants.filter(person => person.phase === 'reported').length;
  const incomplete = !running && !waiting && participants.some(person => person.phase === 'incomplete');
  const headline = stage === 'intake' && !guest
    ? (participants.length === 0 && channels.length === 0 ? 'Lake 正在思考并处理' : 'Lake 正在理解需求并分派')
    : stage === 'summarizing' && !guest
      ? (reportedCount > 0 ? `Lake 正在汇总 ${reportedCount} 份专员报告` : 'Lake 正在汇总结果')
      : running && participants.length > 0 && !guest
        ? `${title} · ${movingCount || participants.length} 位专员协作中`
        : waiting
          ? `${title} · ${statusLabel || '等待确认'}`
          : incomplete ? `${title} · 有专员未完成`
          : projectName && projectName !== title
            ? `${title} · ${projectName}`
            : title;
  const subtitle = guest ? statusLabel : stage === 'intake'
    ? (displayElapsed ? `已耗时 ${displayElapsed}` : statusLabel || '正在分析需求并匹配专员')
    : stage === 'summarizing'
      ? (displayElapsed ? `已耗时 ${displayElapsed}` : statusLabel || '正在整理最终回复')
      : running
        ? (displayElapsed ? `本次排查已持续 ${displayElapsed}` : statusLabel || '正在协作处理')
        : waiting
          ? participants.some(person => person.phase === 'waiting_input') && !participants.some(person => person.phase === 'waiting_approval')
            ? '等待你补充信息' : '等待你的操作授权'
          : incomplete || channels.length === 0 ? statusLabel
            : checkingExecutors ? '正在读取专员执行器状态'
              : !agentStatuses ? '暂时无法确认专员连接'
                : allReady ? '所有专员已就绪，随时可发起协作'
                  : readyCount ? `${channels.length-readyCount} 位专员的执行器需要检查` : '专员执行器尚未就绪';
  const headerAvatarMotion = stage === 'intake' || stage === 'summarizing'
    ? 'working'
    : stage === 'working' || stage === 'waiting'
      ? 'still'
      : running ? 'working' : 'still';

  if (question && onAnswerQuestion) {
    return <section className="lake-island-drawer" data-tone={tone} data-lake-island-stage={stage && stage !== 'idle' ? stage : undefined} data-decision="true" aria-label={`${title} 选择决策`}>
      <LakeIslandQuestionCard
        target={question}
        pendingCount={questionCount}
        connected={questionConnected}
        showIcon={showIcon}
        onAnswered={onAnswerQuestion}
        onClose={onClose}
      />
    </section>;
  }

  if (!guest && pilot && duty && stage === 'idle' && onOpenDuty) {
    return <LakeIslandDuty title={title} entry={duty} onClose={onClose} onOpen={onOpenDuty}/>;
  }

  // Only the active conversation can supply execution details. Decisions and
  // tool approvals keep their dedicated controls, even during a handoff.
  if (!guest && pilot && sessionKey && workspace?.active && workspace.project.routerSessionId === sessionKey &&
    stage !== 'waiting' && !waiting && participants.some(person => person.phase && person.key && person.roleId !== 'pilot')) {
    return <LakeIslandActivity {...{title, expanded, previousAssignments, onProcess, participants, stage, stoppable, stopping,
      onStop, onOpenSpecialist, onClose}} connected={workspaceConnected}/>;
  }

  return <section className="lake-island-drawer" data-tone={tone} data-lake-island-stage={stage && stage !== 'idle' ? stage : undefined} aria-label={`${title} 实时协同`}>
    <header className="lake-island-drawer-head">
      <div className="lake-island-drawer-identity">
        {showIcon && <span className="lake-island-drawer-icon" aria-hidden="true">
          <SuperRoleAvatar name={title} pilot={pilot} size={20} motion={headerAvatarMotion}/>
        </span>}
        <div className="lake-island-drawer-titles">
          <strong>{headline}</strong>
          <small>{subtitle}</small>
        </div>
      </div>
      {running ? <span className="lake-island-dots" role="img" aria-label="处理中"><i/><i/><i/></span>
        : waiting || incomplete ? <span className="lake-island-wait-pill"><span className="lake-island-wait-dot" aria-hidden="true"/>{waiting ? '需确认' : '需关注'}</span>
        : <span className="lake-island-idle-pill"><span className="lake-island-idle-dot" data-ready={allReady || undefined} aria-hidden="true"/>{channels.length ? readinessLabel : statusLabel}</span>}
    </header>

    {participants.length > 0 ? <ul className="lake-island-participants" aria-label="协同专员">
      {participants.map(person => {
        const executor = executors.find(({channel}) => channel.roleId === person.roleId);
        const label = person.phase ? participantPhaseLabel[person.phase] : person.moving ? '执行中' : person.detail === '已移除' ? '已移除'
          : guest ? undefined : executor?.status?.assignmentReady ? '就绪'
            : executor?.status ? '待连接' : checkingExecutors ? '检测中' : '待确认';
        const approval = onOpenApproval && person.approvalWorkerId;
        const description = approval ? `处理 ${person.name} 的工具确认` : person.detail ? `${person.name} · ${person.detail}` : person.name;
        const standby = (stage === 'working' || !stage) && !person.moving && !person.phase;
        return <li key={person.key}>
        <button
          type="button"
          className="lake-island-participant-row"
          title={description}
          aria-label={approval ? description : undefined}
          data-standby={standby || undefined}
          disabled={!approval && (!onOpenSpecialist || !person.roleId)}
          onClick={() => {
            if (approval) onOpenApproval?.(approval);
            else if (person.roleId) onOpenSpecialist?.(person.roleId);
            onClose();
          }}
        >
          <SuperRoleAvatar roleId={person.roleId} name={person.name} avatarId={person.avatarId} size={20} motion={person.moving ? 'working' : 'still'}/>
          <strong className="lake-island-participant-name">{person.name}</strong>
          <span className="lake-island-participant-detail">{person.detail}</span>
          {label&&<span className="lake-island-participant-state" data-moving={person.moving || undefined}>{label}</span>}
        </button>
      </li>;
      })}
    </ul> : channels.length > 0 && <div className="lake-island-ready-strip">
      <div className="lake-island-ready-avatars">
        {channels.slice(0, 5).map(channel => <button
          key={channel.roleId}
          type="button"
          className="lake-island-ready-chip"
          title={channel.roleName}
          aria-label={`打开 ${channel.roleName}`}
          disabled={!onOpenSpecialist}
          onClick={() => {
            if (onOpenSpecialist) {
              onOpenSpecialist(channel.roleId);
              onClose();
            }
          }}
        >
          <SuperRoleAvatar roleId={channel.roleId} name={channel.roleName} avatarId={channel.avatarId} size={17} motion="still"/>
        </button>)}
      </div>
      <span className="lake-island-ready-copy">{channels.length} 位专员</span>
    </div>}

    <footer className="lake-island-drawer-actions">
      <button type="button" className="lake-island-collapse-pill" onClick={onClose}>
        收起小岛
      </button>
      <div className="lake-island-footer-right">
        {needsSetup && onConfigureSpecialist && <button type="button" className="lake-island-secondary-pill"
          title={needsSetup.status?.assignmentBlocker}
          aria-label={`配置 ${needsSetup.channel.roleName} 的执行器`}
          onClick={() => {onClose();onConfigureSpecialist(needsSetup.channel);}}>
          连接执行器
        </button>}
        {inspectorAvailable && <button type="button" className="lake-island-secondary-pill" onClick={() => {
          onToggleInspector?.();
          onClose();
        }}>
          {inspectorOpen ? '收起过程' : '查看过程'}
        </button>}
        {stoppable && <button type="button" className="lake-island-stop-btn" disabled={stopping} onClick={() => {
          onStop?.();
          onClose();
        }}>
          {stopping ? '正在停止…' : '停止全部任务'}
        </button>}
      </div>
    </footer>
  </section>;
}
