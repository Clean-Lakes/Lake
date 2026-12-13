import type {SuperWorker} from '../../shared/contracts';
import type {LocalDuty, LocalDutyCase} from '../../shared/local-duty';
import {AgentActivityLog, type ActivityEntry} from './components/ui/agent-activity-log-clean';
import {AgentTrail, type TrailStep} from './components/ui/agent-trail-clean';
import {lakeTrailLabels} from './LakeAgentTrail';
import {dutyScopeName, sshMetricName, sshSampleText} from './localDutyModel';

type InvestigationProps = {
  item: LocalDutyCase;
  worker?: SuperWorker;
  scope: LocalDuty['scope'];
  roleName: string;
  enabled: boolean;
};

const eventTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const waiting: Partial<Record<string, string>> = {
  paused:'已暂停', blocked:'受阻', waiting_external:'等待外部结果',
  waiting_user:'待确认', waiting_approval:'待确认', waiting_input:'等待补充信息',
};

function reportLabel(task: SuperWorker['task']) {
  return task.reportedOutcome === 'partial' ? '已提交部分排查结果' : '排查任务已完成';
}

// Task progress and the monitored condition are independent.
function investigationSteps(item: LocalDutyCase, worker: SuperWorker | undefined, current: boolean) {
  const steps: TrailStep[] = [
    {id:'receipt', title:item.sshMetric ? 'SSH 巡检确认指标超限' : item.deliveries ? '收到 Grafana 告警' : '补查发现活动告警', state:'done'},
  ];
  const labels = {...lakeTrailLabels, declined:'已停止'};
  const stopped = !current || !!item.takenAt;
  if (!item.taskId) {
    const skipped = stopped || !!item.resolvedAt;
    labels.declined = '未启动';
    steps.push({id:'assignment', title:'分配只读排查任务',
      state:item.error ? 'failed' : skipped ? 'declined' : 'pending'});
    return {steps, labels};
  }
  steps.push({id:'assignment', title:'已分配只读排查任务', state:'done'});
  const execution: TrailStep = {id:'execution', title:'专员排查', state:'pending'};
  if (worker?.task.state === 'completed') {
    execution.title = reportLabel(worker.task);
    execution.state = 'done';
  } else if (worker?.task.state === 'failed') execution.state = 'failed';
  else if (stopped || worker?.task.state === 'cancelled') execution.state = 'declined';
  else if (!worker) {
    if (item.error) execution.state = 'failed';
    else {
      labels.pending = '状态未知';
      execution.title = '暂无任务进度';
    }
  } else {
    const state = worker.task.state;
    const phase = worker.activity?.phase;
    const reason = waiting[state] ?? (phase && waiting[phase]);
    if (reason) {
      execution.state = 'waiting';
      labels.waiting = reason;
    } else if (state === 'queued' || phase === 'queued' || worker.assignmentState === 'queued') execution.title = '等待专员排查';
    else {
      execution.state = 'running';
      execution.status = worker.activity?.label || '排查中';
    }
  }
  steps.push(execution);
  return {steps, labels};
}

function investigationEvents(item: LocalDutyCase, scope: LocalDuty['scope'], current: boolean, worker?: SuperWorker) {
  const events: ActivityEntry[] = [];
  function add(id: string, at: string | undefined, action: string, extra?: Partial<ActivityEntry>) {
    const timestamp = at && Date.parse(at);
    if (typeof timestamp === 'number' && Number.isFinite(timestamp))
      events.push({id, at:timestamp, kind:'message', action, ...extra});
  }
  if (item.sshMetric) {
    const metric=sshMetricName[item.sshMetric];
    if (!item.sshImmediate) add('start', item.startsAt, metric+'使用率'+(item.sshStrict?'超过':'达到')+'阈值');
    add('receipt', item.receivedAt, item.sshImmediate?'首次满足条件，触发排查':'持续超限，触发排查');
    if (item.sshSample) add('sample', item.sshSample.observedAt, '最近一次巡检', {
      quote:sshSampleText(item.sshSample),
    });
  } else {
    add('start', item.startsAt, 'Grafana 告警开始');
    const prefix = scope.kind === 'group' ? '规则分组 · ' : scope.kind === 'label' ? '告警标签 · ' : '';
    add('receipt', item.receivedAt, item.deliveries ? '首次收件' : '活动告警补查', {
      chip:current ? {label:'命中范围 · ' + prefix + dutyScopeName(scope)} : undefined,
      quote:item.deliveries && item.deliveryId ? '投递编号 ' + item.deliveryId : undefined,
    });
  }
  if (worker) {
    const {task} = worker;
    add('assignment', worker.createdAt, '已委托只读排查', {chip:{label:worker.roleName}});
    if (task.state === 'completed') {
      add('result', task.updatedAt, reportLabel(task), {kind:'done'});
    } else if (task.state === 'failed') add('result', task.updatedAt, '排查任务失败', {kind:'error', status:'failed'});
    else if (task.state === 'cancelled') add('result', task.updatedAt, '排查任务已停止');
  }
  if (!item.sshMetric && item.lastSeenAt !== item.receivedAt && item.lastSeenAt !== item.resolvedAt)
    add('latest', item.lastSeenAt, '最近一次收到告警');
  add('notice', item.notifiedAt, '已提醒');
  add('observe', item.acknowledgedAt, '你选择了继续观察');
  add('takeover', item.takenAt, '已由你接手');
  add('recovery', item.resolvedAt, item.sshMetric?(item.sshStrict?'巡检确认已回落至阈值或以下':'巡检确认已低于阈值'):'Grafana 告警已恢复', {kind:'done'});
  return events.sort((a, b) => Number(a.at) - Number(b.at));
}

export function DutyInvestigation({item, worker, scope, roleName, enabled}: InvestigationProps) {
  const current = enabled && !item.inactive;
  const owner = item.taskId && worker?.task.taskId === item.taskId ? worker : undefined;
  return <>
    <AgentTrail key={'trail-'+item.id} title="排查进度" agent={{name:owner?.roleName || roleName}}
      {...investigationSteps(item, owner, current)} inlineStyles={false}/>
    <AgentActivityLog key={'log-'+item.id} title="调查记录" empty="暂无调查记录"
      task={item.sshMetric?'SSH 巡检':item.deliveries ? '收件 ' + item.deliveries + ' 次' : undefined}
      entries={investigationEvents(item, scope, current, owner)} formatTime={eventTime.format}/>
  </>;
}
