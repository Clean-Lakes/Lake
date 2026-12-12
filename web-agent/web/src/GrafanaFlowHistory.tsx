import {useEffect, useMemo, useRef, useState} from 'react';
import type {GrafanaEventFlow, GrafanaFlowRun, GrafanaFlowRunPage, SuperWorker} from '../../shared/contracts';
import {api, readableError} from './api';
import {Glyph} from './Icons';
import {superTaskPresentation} from './superAgentPresentation';
import {dispatchLabel} from './grafanaEventEditor';

type Props = {
  projectId: string;
  flow: GrafanaEventFlow;
  workers: SuperWorker[];
  onOpenTask: (worker: SuperWorker) => void;
  onViewResource: (resourceId: string) => void;
};

function localTime(value: string) {
  return new Date(value).toLocaleString('zh-CN', {year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false});
}

function Trigger({run, worker, onOpenTask}: {
  run: GrafanaFlowRun; worker?: SuperWorker; onOpenTask: Props['onOpenTask'];
}) {
  const task = worker && superTaskPresentation(worker.task);
  return <li className="wf-run">
    <div>
      <time dateTime={run.receivedAt}>{localTime(run.receivedAt)}</time>
      <small>告警开始于 {localTime(run.startsAt)}</small>
    </div>
    <div>
      <span data-recovered={run.resolved}>{run.resolved ? '已恢复' : '未收到恢复'}</span>
      {run.resolvedAt && <small>恢复通知 {localTime(run.resolvedAt)}</small>}
      <small title={run.fingerprint}>指纹 {run.fingerprint}</small>
    </div>
    <div>
      <span data-failed={!!run.error || task?.tone === 'danger'}>
        {worker && <>{worker.roleName} · </>}{run.error ? dispatchLabel(run) : task?.label ?? dispatchLabel(run)}
      </span>
      {run.error && <small>{run.error}</small>}
      {!worker && run.taskId && <small>任务 {run.taskId}</small>}
    </div>
    {worker && <button type="button" className="wf-link" onClick={() => onOpenTask(worker)}>
      查看任务<Glyph name="outbound" size={13}/>
    </button>}
  </li>;
}

export function GrafanaFlowHistory({projectId, flow, workers, onOpenTask, onViewResource}: Props) {
  const {resourceId, ruleUid, enabled, blocker} = flow;
  const [page, setPage] = useState<GrafanaFlowRunPage>({runs:[]});
  const [cursor, setCursor] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const panel = useRef<HTMLElement>(null);
  const tasks = useMemo(() => new Map(workers.filter(w => w.task.projectId === projectId &&
    w.task.sessionId === w.sessionId).map(w => [w.task.executionGoalId ?? w.task.taskId, w])), [workers, projectId]);

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    setLoading(true);
    setError('');
    async function load() {
      const result = await api.eventFlowRuns(projectId, resourceId, ruleUid, cursor, signal);
      if (signal.aborted) return;
      setPage(prev => cursor ? {...result, runs:[...prev.runs, ...result.runs]} : result);
      if (!cursor && !result.runs.length && enabled && !blocker) {
        const webhook = await api.grafanaResourceWebhook(resourceId, signal).catch(() => undefined);
        if (!signal.aborted && webhook) {
          const source = webhook.source;
          setHint(!source?.enabled ? 'Webhook 未启用' : source.localReceiverReady === false ?
            'Webhook 接收端未就绪' : '还没有收到匹配此规则的告警');
        }
      }
    }
    void load().catch(e => {
      if (!signal.aborted) setError(readableError(e));
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [projectId, resourceId, ruleUid, cursor, attempt, enabled, blocker]);

  useEffect(() => {
    if (!loading && !cursor) panel.current?.querySelector('.wf-run, .wf-run-message')?.scrollIntoView({block:'nearest'});
  }, [loading, cursor]);

  return <section ref={panel} className="wf-history" aria-label="触发记录" aria-busy={loading}>
    {page.runs.length > 0 && <>
      <header><span>触发时间</span><span>告警状态</span><span>专员任务</span></header>
      <ol>{page.runs.map(run => <Trigger key={run.id} run={run}
        worker={run.taskId ? tasks.get(run.taskId) : undefined} onOpenTask={onOpenTask}/>)}</ol>
    </>}
    {loading ? <div className="wf-run-message" role="status">正在读取触发记录…</div> :
      error ? <div className="wf-run-message" role="alert">{error}
        <button className="wf-link" type="button" onClick={() => setAttempt(n => n + 1)}>重试</button>
      </div> : !page.runs.length ? <div className="wf-run-message" role="status">
        <Glyph name="clock" size={15}/><strong>暂无触发记录</strong>
        <span>{blocker || (!enabled ? '启用后，匹配的告警会显示在这里' : hint)}</span>
        {enabled && <button type="button" className="wf-link" onClick={() => onViewResource(resourceId)}>
          查看接入配置<Glyph name="outbound" size={13}/>
        </button>}
      </div> : page.nextCursor && <div className="wf-run-message">
        <button type="button" className="wf-link" onClick={() => setCursor(page.nextCursor)}>加载更多记录</button>
      </div>}
  </section>;
}
