import {useRef, useState} from 'react';
import type {SuperWorker} from '../../shared/contracts';
import type {LocalDuty, LocalDutyCase} from '../../shared/local-duty';
import {AgentRecap, type RecapEvent, type RecapKind} from './components/ui/agent-recap-clean';
import {AppSelect} from './AppSelect';
import {Glyph, ResourceIcon} from './Icons';
import {DutyInvestigation} from './DutyInvestigation';
import type {DutyWorkspace} from './useLocalDuties';
import {boundDutyGroup, dutyCaseStatus, dutyPending} from './localDutyModel';

export type CaseAction = 'takeover' | 'observe';

function timestamp(value: string) {
  return new Date(value).toLocaleString('zh-CN', {month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
}

// Only confirmed recovery, takeover or a prior duty can close an investigation.
function lane(item: LocalDutyCase): RecapKind {
  if (item.inactive || item.resolvedAt || item.takenAt) return 'done';
  return dutyPending(item) ? 'needs' : 'failed';
}

function updated(item: LocalDutyCase) {
  return Math.max(...[item.lastSeenAt, item.notifiedAt, item.acknowledgedAt, item.takenAt, item.resolvedAt]
    .filter((stamp): stamp is string => !!stamp).map(Date.parse));
}

function name(item: LocalDutyCase) {
  return item.instance ? item.title + ' · ' + item.instance : item.title;
}

export function DutyRecap({duty, workspace, workers, roleName, busy, onTask, onAction}:{
  workspace: Pick<DutyWorkspace,'groups'|'openGroup'>;
  duty: LocalDuty;
  workers: SuperWorker[];
  roleName: string;
  busy: boolean;
  onTask: (worker: SuperWorker) => void;
  onAction: (action: CaseAction, item: LocalDutyCase) => void;
}) {
  const [selected, setSelected] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const cases = duty.cases.slice().sort((a,b) => updated(b) - updated(a));
  const item = cases.find(row => row.id === selected) ?? cases.find(dutyPending) ?? cases[0];
  const byTask = new Map(workers.filter(worker => worker.roleId === duty.roleId && worker.localDuty)
    .map(worker => [worker.task.taskId,worker]));
  const worker = item?.taskId ? byTask.get(item.taskId) : undefined;
  const enabled = duty.enabled && !item?.inactive;
  const active = enabled && !item?.resolvedAt && !item?.takenAt;

  const inspect = (id:string) => {
    setSelected(id);
    requestAnimationFrame(() => {
      heading.current?.focus({preventScroll:true});
      heading.current?.scrollIntoView({block:'start'});
    });
  };

  if (!item) return <p className="duty-meta">
    {!duty.enabled?'这份值守已暂停，恢复后将接手新异常。':duty.scope.kind==='ssh'
      ?'暂无调查。满足触发条件后，这里会显示专员的排查记录。':'暂无调查。请确认 Grafana 通知策略覆盖值守范围。'}
  </p>;

  const group = boundDutyGroup(workspace.groups,duty.roleId,item);
  const taskId = item.taskId;
  const decide = (action: CaseAction) => {
    // A refresh may move an acknowledged alert to another lane. Keep its detail open.
    setSelected(item.id);
    onAction(action,item);
  };
  const sizes = {needs:0, failed:0, done:0};
  let since = Date.parse(duty.enabledAt);
  const events: RecapEvent[] = cases.map(row => {
    const kind = lane(row);
    sizes[kind]++;
    since = Math.min(since, Date.parse(row.receivedAt));
    const task = row.taskId ? byTask.get(row.taskId) : undefined;
    const detail = [row.critical && '严重', dutyCaseStatus(row), row.sshMetric?'SSH 巡检':row.deliveries ? '收件 ' + row.deliveries + ' 次' : '补查'].filter(Boolean).join(' · ');
    return {
      id:row.id, at:updated(row), kind, title:name(row), detail,
      logo:<ResourceIcon kind={row.sshMetric?'ssh':'grafana'} size={14}/>,
      controls:[
        ...(task ? [{label:'查看任务', onClick:()=>onTask(task)}] : []),
        {label:'调查记录', primary:true, onClick:()=>inspect(row.id)},
      ],
    };
  });
  const limit = Math.min(3, Math.max(sizes.needs, sizes.failed, sizes.done));
  return <>
    <AgentRecap title="值守动态" locale="zh-CN" events={events} since={since} until={Date.now()} limit={limit}/>
    <section className="duty-case duty-stack" aria-label="调查详情">
      <div className="duty-line">
        <h3 ref={heading} tabIndex={-1} className="duty-case-title">{name(item)}</h3>
        {cases.length > 1 && <AppSelect label="全部调查" className="duty-choose-case" value={item.id}
          renderValue={'全部调查 · ' + cases.length} onChange={e=>inspect(e.target.value)} popupAlign="end" popupMinWidth={300}>
          {cases.map(row=><option key={row.id} value={row.id}>
            {timestamp(row.startsAt)} · {dutyCaseStatus(row)} · {name(row)}
          </option>)}
        </AppSelect>}
      </div>
      <div className="duty-line">
        <div className="duty-inline duty-meta">
          <span data-tone={item.resolvedAt?'success':dutyPending(item)||item.error?'warning':undefined}>
            {dutyCaseStatus(item)}{item.critical?' · 严重':''}
          </span>
          {active&&item.dueAt&&!item.notifiedAt&&<span>复查时间 {timestamp(item.dueAt)}</span>}
          {worker&&<button className="duty-link" type="button" onClick={()=>onTask(worker)}>查看任务与证据<Glyph name="next" size={12}/></button>}
          {taskId&&group&&(!worker?.pilotSessionId||worker.pilotSessionId===group.sessionId)&&
            <button type="button" className="duty-link" disabled={busy} title={group.title}
              onClick={()=>workspace.openGroup(group.sessionId,{taskId,title:worker?.task.title??name(item)})}>
              <Glyph name="chat" size={13}/>去群聊跟进
            </button>}
        </div>
        {active&&<div className="duty-inline">
          {dutyPending(item)&&<button className="button primary" type="button" disabled={busy}
            onClick={()=>decide('observe')}>继续观察</button>}
          <button type="button" className="button secondary" disabled={busy} onClick={()=>decide('takeover')}>我来接手</button>
        </div>}
      </div>
      {item.note&&<p className="duty-meta">{item.note}</p>}
      {item.error&&<p className="form-error">{item.error}</p>}
      <div className="duty-investigation">
        <DutyInvestigation key={item.id} item={item} worker={worker} scope={duty.scope} roleName={roleName} enabled={enabled}/>
      </div>
    </section>
  </>;
}
