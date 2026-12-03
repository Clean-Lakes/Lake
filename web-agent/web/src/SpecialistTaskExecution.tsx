import {DeferredDisclosure} from './DisclosureSummary';
import {Glyph, type GlyphName} from './Icons';
import {specialistTaskSteps} from './specialistTaskListModel';
import {conversationActivity} from './superAgentPresentation';
import {workerBusinessReceipts} from './workerExecutionModel';
import {WorkerExecutionTree} from './WorkerExecutionTree';
import type {SessionSnapshot, SuperWorker} from '../../shared/contracts';

const stepPresentation: Readonly<Record<string, {label: string; icon: GlyphName}>> = {
  completed: {label: '已完成', icon: 'check'},
  running: {label: '执行中', icon: 'loader'},
  recorded_running: {label: '上次进行至此', icon: 'clock'},
  pending: {label: '待执行', icon: 'clock'},
  queued: {label: '排队中', icon: 'clock'},
  waiting_user: {label: '待确认', icon: 'alert'},
  waiting_external: {label: '等待外部结果', icon: 'clock'},
  blocked: {label: '未完成', icon: 'alert'},
  unknown: {label: '结果不确定', icon: 'alert'},
  failed: {label: '执行失败', icon: 'alert'},
  cancelled: {label: '已停止', icon: 'stop'},
  paused: {label: '已暂停', icon: 'pause'},
};
const unreportedStep = {label: '状态未报告', icon: 'clock'} as const;

export function SpecialistTaskExecution({snapshot, worker, connected, onUpdated}: {
  snapshot: SessionSnapshot;
  worker?: SuperWorker;
  connected: boolean;
  onUpdated?: () => void;
}) {
  const candidate = snapshot.superagent?.task;
  const task = candidate?.sessionId === snapshot.session.id &&
    (!candidate.projectId || candidate.projectId === snapshot.session.projectId) ? candidate : undefined;
  const owner = task && worker?.sessionId === task.sessionId && worker.task.taskId === task.taskId
    ? worker : undefined;
  const activity = owner?.activity;
  const view = snapshot.ai;
  const state = conversationActivity(view);
  const live = connected && !!task && !['completed', 'failed', 'cancelled'].includes(task.state);
  const waitingForInput = live && (!!view?.question || view?.status === 'waiting_input');
  const waitingForUser = live && (state === 'waiting' || task.state === 'waiting_user' || !!snapshot.hostKeyTrust);
  const waitingForExternal = live && task.state === 'waiting_external';
  const waiting = waitingForUser || waitingForExternal;
  const working = live && !waiting && state === 'running';
  const reported = task?.state === 'completed' && task.reportedOutcome;

  let actionTitle = '最新进展';
  let actionText = activity?.label?.trim();
  let actionIcon: GlyphName = 'clock';
  let actionTone = 'neutral';
  let updatedAt = activity?.updatedAt;
  if (reported) {
    actionTitle = '交付结果';
    actionText = reported === 'partial' ? '已提交部分报告' : '已提交报告';
    actionIcon = 'document';
    updatedAt = task?.updatedAt;
  } else if (waiting) {
    actionTitle = waitingForUser ? '待确认' : '等待外部结果';
    if (waitingForInput) actionTitle = '等待补充';
    actionIcon = 'alert';
    actionTone = 'attention';
    if (!activity || !['waiting_approval', 'waiting_input', 'waiting_external'].includes(activity.phase)) {
      actionText = undefined;
      updatedAt = undefined;
    }
  } else if (working) {
    actionTitle = '当前行动';
    actionText ||= '正在执行';
    actionIcon = 'lakeActivity';
    actionTone = 'active';
  }
  const date = updatedAt ? new Date(updatedAt) : undefined;
  const time = date && Number.isFinite(date.getTime())
    ? date.toLocaleTimeString('zh-CN', {hour12: false}) : undefined;
  const steps = task ? specialistTaskSteps(snapshot) : [];
  const completed = steps.filter(step => step.status === 'completed').length;
  const receipts = task ? workerBusinessReceipts(snapshot) : [];
  const uncertain = receipts.filter(receipt => receipt.status === 'unknown').length;

  return <>
    <section className="specialist-inspector-steps" aria-label="任务步骤">
      {(actionText || waiting) && <div className="specialist-task-action" data-tone={actionTone} role="status">
        <span className="specialist-task-action-icon"><Glyph name={actionIcon} size={15}/></span>
        <span className="specialist-task-action-label">{actionTitle}</span>
        {time && <time dateTime={updatedAt}>{time}</time>}
        {actionText && actionText !== actionTitle && <p>{actionText}</p>}
      </div>}
      <header className="specialist-steps-heading">
        <h3>任务步骤</h3>
        {steps.length > 0 && <span className="specialist-step-progress">
          <span className="specialist-step-meter" aria-hidden="true" style={{gap: Math.min(3, 18 / steps.length)}}>
            {steps.map(step => <span key={step.id} data-complete={step.status === 'completed' || undefined}/>)}
          </span>
          <span><strong>{completed}</strong> / {steps.length} 已完成</span>
        </span>}
      </header>
      {steps.length > 0 ? <ol>
        {steps.map(step => {
          const status = step.status === 'running' && !working ? 'recorded_running' : step.status;
          const presentation = Object.hasOwn(stepPresentation, status) ? stepPresentation[status]! : unreportedStep;
          const current = status === 'running' ||
            waiting && (status === 'waiting_user' || status === 'waiting_external');
          return <li key={step.id} data-state={status} aria-current={current ? 'step' : undefined}>
            <span className="specialist-step-mark"><Glyph name={presentation.icon} size={14}/></span>
            <strong>{step.title}</strong>
            <small>{presentation.label}</small>
          </li>;
        })}
      </ol> : <p className="inspector-empty">尚无已记录的执行步骤。</p>}
    </section>
    {task && <DeferredDisclosure key={task.taskId} className="specialist-inspector-records" summary={<>
      <Glyph name="listTasks" size={15}/>
      <span>执行记录</span>
      {receipts.length > 0 && <small>{receipts.length} 条工具回执{uncertain > 0 && <> · <span>{uncertain} 条结果不确定</span></>}</small>}
    </>}>
      <WorkerExecutionTree snapshot={snapshot} worker={owner} connected={connected} onUpdated={onUpdated}/>
    </DeferredDisclosure>}
  </>;
}
