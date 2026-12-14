import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {CodexActivityItem} from '../../shared/codex-activity';
import type {AICard, SessionSnapshot, SuperWorkspace} from '../../shared/contracts';
import type {SpecialistSteps} from '../../shared/specialist-steps';
import {AgentTrail} from '../src/components/ui/agent-trail-clean';
import {BlurCrossfade} from '../src/components/ui/blur-crossfade';
import {ConversationDirectory} from '../src/ConversationDirectory';
import {buildLakeActivityTrailSteps, buildLakeTrailSteps, LakeAgentTrail} from '../src/LakeAgentTrail';
import {buildLakeRunningTasks, LakeRunningNow} from '../src/LakeRunningNow';
import {PilotReplyContent} from '../src/PilotReplyContent';
import {isLikelyFinalReportLead, PilotSpecialistReplyView, resolvePilotConcludingState} from '../src/PilotSpecialistConversation';
import {buildSpecialistDualSummary} from '../src/specialistReportSummary';
import {SpecialistSummarySwitch} from '../src/SpecialistSummarySwitch';
import {SpecialistStepRecords} from '../src/SpecialistStepRecords';

const at = (sec: number) => new Date(Date.UTC(2026, 11, 6, 10, 0, sec)).toISOString();

test('buildLakeTrailSteps and LakeAgentTrail project steps, real durations, substeps, waiting gates and cold history safely', () => {
  const progress: SpecialistSteps = {
    taskId: 'task-1',
    rootTurnId: 'root-1',
    source: 'checklist',
    steps: [
      {id: 's1', title: '核对目标资源', status: 'completed'},
      {id: 's2', title: '定位探针报错', status: 'in_progress'},
      {id: 's3', title: '提交最终结论', status: 'pending'},
    ],
  };

  const activity: CodexActivityItem[] = [
    {
      kind: 'integration',
      id: 'c1',
      text: 'list_assets',
      status: 'completed',
      at: at(0),
      endedAt: at(4),
      stepId: 's1',
    },
    {
      kind: 'command',
      id: 'c2',
      text: 'free -m',
      status: 'running',
      at: at(5),
      stepId: 's2',
    },
  ];
  const nativeCalls: AICard[] = [
    {
      id: 'n1',
      type: 'operation',
      title: 'execute_sql',
      status: 'pending',
      at: at(6),
      data: {stepId: 's2'},
    },
  ];

  const liveSteps = buildLakeTrailSteps(progress, {activeId: 's2', activity, nativeCalls, live: true});
  assert.equal(liveSteps.length, 3);
  assert.equal(liveSteps[0]?.state, 'done');
  assert.equal(liveSteps[0]?.duration, 4000);
  assert.equal(liveSteps[1]?.state, 'running');
  assert.equal(liveSteps[1]?.gate, undefined);
  assert.equal(liveSteps[1]?.substeps?.length, 2);
  assert.equal(liveSteps[2]?.state, 'pending');

  const liveHtml = renderToStaticMarkup(createElement(LakeAgentTrail, {progress, activeId: 's2', activity, nativeCalls, live: true}));
  assert.ok(liveHtml.startsWith('<div class="ui-atrc lake-agent-trail">'), 'never hoist inline <style> ahead of SSR container');
  assert.ok(liveHtml.includes('核对目标资源') && liveHtml.includes('4s'));
  assert.ok(liveHtml.includes('定位探针报错'));
  assert.doesNotMatch(liveHtml, /需要你确认|需要你回答/);
  for (const waitingFor of ['approval','question'] as const) {
    const waiting = buildLakeTrailSteps(progress, {activity, nativeCalls, waitingFor});
    assert.equal(waiting[1]?.state, 'waiting');
    assert.equal(waiting[1]?.gate, true);
    const html = renderToStaticMarkup(createElement(LakeAgentTrail, {progress, activity, nativeCalls, waitingFor}));
    assert.ok(html.includes(waitingFor === 'approval' ? '需要你确认' : '需要你回答'));
  }
  assert.ok(liveHtml.includes('提交最终结论'));

  // Cold history without pending approvals renders inactive steps without live spinner/timer.
  const coldSteps = buildLakeTrailSteps(progress, {activeId: 's2', activity: activity.slice(0, 1), live: false});
  assert.equal(coldSteps[1]?.state, 'pending');
  const coldHtml = renderToStaticMarkup(createElement(LakeAgentTrail, {progress, activeId: 's2', activity: activity.slice(0, 1), live: false}));
  assert.ok(!coldHtml.includes('data-kind="running"') && !coldHtml.includes('ui-atrc__clock') && !coldHtml.includes('ui-atrc__live'));
});

test('tool retries, missing receipts and detached calls cannot change a specialist plan outcome or its size', () => {
  const progress: SpecialistSteps = {
    taskId: 'task', rootTurnId: 'root', source: 'checklist',
    steps: [{id: 'draft', title: '输出备份与恢复方案草案表', status: 'in_progress'}],
  };
  const activity: CodexActivityItem[] = [
    {kind: 'command', id: 'first', status: 'failed', text: '核对', stepId: 'draft', at: at(0)},
    {kind: 'command', id: 'lost', status: 'unknown', text: '核对', stepId: 'draft', at: at(1)},
    {kind: 'command', id: 'retry', status: 'completed', text: '核对', stepId: 'draft', at: at(2)},
    {kind: 'command', id: 'outside', status: 'completed', text: '其他', at: at(3)},
  ];
  const steps = buildLakeTrailSteps(progress, {activity, live: true});
  assert.equal(steps.length, 1);
  assert.equal(steps[0]?.state, 'running');
  assert.deepEqual(steps[0]?.substeps?.map(s => [s.id,s.detail]), [
    ['first','失败'],['lost','结果待核实'],['retry',undefined],
  ]);
  assert.equal(buildLakeTrailSteps(progress, {activity})[0]?.state, 'pending');
  assert.equal(buildLakeTrailSteps(progress, {activity:activity.slice(0,1)})[0]?.state, 'pending');
  assert.equal(buildLakeActivityTrailSteps(activity.slice(1,2), {live:true})[0]?.state, 'pending');
  assert.equal(buildLakeActivityTrailSteps(activity.slice(0,1))[0]?.state, 'failed');
  assert.equal(buildLakeActivityTrailSteps(activity)[0]?.state, 'pending');
  progress.steps[0]!.status='completed';
  assert.equal(buildLakeTrailSteps(progress, {activity})[0]?.state, 'done');
});

test('SpecialistStepRecords renders LakeAgentTrail and retains unassigned activity', () => {
  const progress: SpecialistSteps = {
    taskId: 'task-2',
    rootTurnId: 'root-2',
    source: 'checklist',
    steps: [
      {id: 's1', title: '采样主机内存', status: 'completed'},
      {id: 's2', title: '核对容器状态', status: 'in_progress'},
    ],
  };
  const activity: CodexActivityItem[] = [
    {kind: 'command', id: 'c1', text: 'free -m', status: 'completed', at: at(0), endedAt: at(2), stepId: 's1'},
    {kind: 'integration', id: 'c2', text: 'inspect_postgres', status: 'completed', at: at(3), endedAt: at(5)},
  ];

  const html = renderToStaticMarkup(createElement(SpecialistStepRecords, {progress, activeId: 's2', activity, live: true}));
  assert.match(html, /class="specialist-step-records"/);
  assert.match(html, /class="ui-atrc lake-agent-trail"/);
  assert.ok(html.includes('采样主机内存') && html.includes('核对容器状态'));
  assert.ok(html.includes('其他执行记录'));
  const replay = renderToStaticMarkup(createElement(SpecialistStepRecords, {progress, activity, chronological:true}));
  assert.match(replay, /其他执行记录/);
  assert.doesNotMatch(replay, /待执行|需要你确认|data-state="running"/);
});

test('buildLakeRunningTasks and LakeRunningNow map project workers accurately without dead buttons or SSR style hoisting', () => {
  const workspace: SuperWorkspace = {
    active: true,
    project: {projectId: 'proj-1', routerSessionId: 'pilot-1', version: 1},
    conversations: [],
    workers: [
      {
        id: 'w-run',
        roleId: 'role-ops',
        roleName: '服务器运维排查专员',
        sessionId: 'sw-run',
        assignmentState: 'active',
        task: {
          taskId: 'task-run',
          sessionId: 'sw-run',
          projectId: 'proj-1',
          title: '京东云服务器内存复测',
          state: 'running',
          acceptanceState: 'not_evaluated',
          revision: 1,
          originRootTurnId: 'root-run',
          deadlineAt: at(60),
        },
        activity: {phase: 'tool', label: '采集主机内存指标', updatedAt: at(10), sourceSessionId: 'pilot-1', sourceMessageId: 'm1'},
      },
      {
        id: 'w-wait',
        roleId: 'role-pg',
        roleName: '数据库专员',
        sessionId: 'sw-wait',
        assignmentState: 'active',
        task: {
          taskId: 'task-wait',
          sessionId: 'sw-wait',
          projectId: 'proj-1',
          title: 'PostgreSQL 探针修复',
          state: 'running',
          acceptanceState: 'not_evaluated',
          revision: 1,
          originRootTurnId: 'root-wait',
          deadlineAt: at(60),
        },
        activity: {phase: 'waiting_approval', label: '等待重载 pg_hba.conf', updatedAt: at(12), sourceSessionId: 'pilot-1', sourceMessageId: 'm2'},
      },
      {
        id: 'w-paused',
        roleId: 'role-k8s',
        roleName: 'K8s 巡检专员',
        sessionId: 'sw-paused',
        assignmentState: 'active',
        task: {
          taskId: 'task-paused',
          sessionId: 'sw-paused',
          projectId: 'proj-1',
          title: '集群节点巡检',
          state: 'paused',
          acceptanceState: 'not_evaluated',
          revision: 1,
          originRootTurnId: 'root-paused',
          deadlineAt: at(60),
        },
      },
      {
        id: 'w-done',
        roleId: 'role-done',
        roleName: '归档专员',
        sessionId: 'sw-done',
        assignmentState: 'active',
        task: {
          taskId: 'task-done',
          sessionId: 'sw-done',
          projectId: 'proj-1',
          title: '已完成任务',
          state: 'completed',
          acceptanceState: 'not_evaluated',
          revision: 1,
          originRootTurnId: 'root-done',
          deadlineAt: at(60),
        },
        activity: {phase: 'thinking', label: '已结束', updatedAt: at(5), sourceSessionId: 'pilot-1', sourceMessageId: 'm3'},
      },
    ],
  };

  const workerSnapshots = new Map<string, SessionSnapshot>([
    [
      'sw-run',
      {
        session: {id: 'sw-run', projectId: 'proj-1'},
        messages: [],
        resources: [],
        actions: [],
        ai: {
          session: 'sw-run',
          status: 'running',
          rootTurnId: 'root-run',
          cards: [],
          cardsOffset: 0,
          specialistSteps: {
            taskId: 'task-run',
            rootTurnId: 'root-run',
            source: 'checklist',
            steps: [
              {id: 'a', title: '步1', status: 'completed'},
              {id: 'b', title: '步2', status: 'completed'},
              {id: 'c', title: '步3', status: 'in_progress'},
              {id: 'd', title: '步4', status: 'pending'},
            ],
          },
        },
      } as unknown as SessionSnapshot,
    ],
  ]);

  const tasks = buildLakeRunningTasks(workspace, {projectId: 'proj-1', workerSnapshots});
  assert.deepEqual(tasks, [
    {id: 'w-run', title: '京东云服务器内存复测', step: '服务器运维排查专员 · 采集主机内存指标', done: 2, total: 4, state: 'running'},
    {id: 'w-wait', title: 'PostgreSQL 探针修复', step: '数据库专员 · 等待重载 pg_hba.conf', done: 0, total: 0, state: 'needs-you'},
  ]);

  const html = renderToStaticMarkup(
    createElement(LakeRunningNow, {
      workspace,
      projectId: 'proj-1',
      workerSnapshots,
      onOpenTask() {},
      onOpenAll() {},
    }),
  );
  assert.ok(html.startsWith('<div class="ui-rnc lake-running-now"'), 'never hoist inline <style> ahead of SSR container');
  assert.ok(html.includes('运行中') && html.includes('待确认'));
  assert.ok(html.includes('2/4') && !html.includes('0/0'));
  assert.ok(html.includes('打开全部任务') && html.includes('打开 PostgreSQL 探针修复'));
  assert.ok(!html.includes('title="暂停"') && !html.includes('title="继续"'));

  const idleHtml = renderToStaticMarkup(createElement(LakeRunningNow, {workspace: {...workspace, workers: []}, projectId: 'proj-1'}));
  assert.equal(idleHtml, '');

  const dirCss = readFileSync(new URL('../src/conversationDirectory.css', import.meta.url), 'utf8');
  assert.match(dirCss, /\.conversation-directory\.is-open,\s*\.conversation-directory:has\(\.ui-rnc\[data-open\]\)\s*\{\s*z-index:\s*100;\s*\}/);

  const layoutJs = readFileSync(new URL('../src/workbenchLayout.js', import.meta.url), 'utf8');
  assert.match(layoutJs, /\.conversation-directory-trigger,\s*\.ui-rnc__trigger\b/);

  const runningNowCss = readFileSync(new URL('../src/lakeRunningNow.css', import.meta.url), 'utf8');
  assert.match(runningNowCss, /\.conversation-directory-trigger\.is-running-now\.ui-rnc\.lake-running-now\s*\{[^}]*display:\s*inline-flex;/);
  assert.match(runningNowCss, /\.ui-rnc\.lake-running-now \.ui-rnc__text\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/);
});

test('buildLakeActivityTrailSteps and activity-fallback LakeAgentTrail project ad-hoc runs safely', () => {
  const activity: CodexActivityItem[] = [
    {kind: 'read', id: 'op1', text: '/etc/secret/hosts.conf', status: 'completed', at: at(0), endedAt: at(2)},
    {kind: 'integration', id: 'op2', text: 'get_metrics', status: 'completed', at: at(2), endedAt: at(5)},
    {kind: 'text', id: 'prose1', text: '正在采集中。'},
    {kind: 'command', id: 'op3', text: 'vmstat 1 3', status: 'running', at: at(6)},
  ];

  const liveSteps = buildLakeActivityTrailSteps(activity, {live: true});
  assert.equal(liveSteps.length, 2);
  assert.equal(liveSteps[0]?.title, '读取了文件，已查询信息');
  assert.equal(liveSteps[0]?.state, 'done');
  assert.equal(liveSteps[0]?.duration, 5000);
  assert.equal(liveSteps[0]?.substeps?.length, 2);
  assert.equal(liveSteps[1]?.title, '正在运行 vmstat 1 3');
  assert.equal(liveSteps[1]?.state, 'running');
  assert.equal(liveSteps[1]?.substeps?.[0]?.title, '正在运行 vmstat 1 3');

  const liveHtml = renderToStaticMarkup(
    createElement(LakeAgentTrail, {
      title: '京东云服务器内存复测',
      activity,
      live: true,
      fallbackToActivity: true,
      defaultCollapseSubsteps: true,
    }),
  );
  assert.match(liveHtml, /class="ui-atrc lake-agent-trail"/);
  assert.ok(liveHtml.includes('京东云服务器内存复测'));
  assert.ok(liveHtml.includes('读取了文件，已查询信息') && liveHtml.includes('5s'));
  assert.ok(liveHtml.includes('正在运行 vmstat 1 3'));
  assert.match(liveHtml, /aria-expanded="false"/);
  assert.doesNotMatch(liveHtml, /hosts\.conf|get_metrics/);

  const coldRecordsHtml = renderToStaticMarkup(
    createElement(SpecialistStepRecords, {activity, live: false, chronological: true}),
  );
  assert.match(coldRecordsHtml, /class="ui-atrc lake-agent-trail"/);
  assert.match(coldRecordsHtml, /执行步骤/);
  assert.ok(!coldRecordsHtml.includes('ui-atrc__live'));
});

test('AgentTrail never renders +0 earlier when start === 0 and buildLakeTrailSteps deduplicates mirrored nativeCalls', () => {
  const trailHtml = renderToStaticMarkup(
    createElement(AgentTrail, {
      inlineStyles: false,
      labels: {earlier: '更早', more: '更多', fewer: '收起'},
      steps: [
        {
          id: 'step-1',
          title: '确认目标资源',
          state: 'running',
          substeps: [
            {id: '1', title: '子步 1', state: 'done'},
            {id: '2', title: '子步 2', state: 'done'},
            {id: '3', title: '子步 3', state: 'running'},
            {id: '4', title: '子步 4', state: 'done'},
            {id: '5', title: '子步 5', state: 'done'},
            {id: '6', title: '子步 6', state: 'done'},
            {id: '7', title: '子步 7', state: 'done'},
            {id: '8', title: '子步 8', state: 'done'},
          ],
        },
      ],
    }),
  );
  assert.match(trailHtml, /\+3 更多/);
  assert.doesNotMatch(trailHtml, /\+0 更早/);

  const progress: SpecialistSteps = {
    taskId: 'task-dedup',
    rootTurnId: 'root-dedup',
    source: 'checklist',
    steps: [{id: 's1', title: '核对资源', status: 'in_progress'}],
  };
  const activity: CodexActivityItem[] = [
    {kind: 'integration', id: 'c1', text: 'list_assets', status: 'completed', at: at(0), endedAt: at(1), stepId: 's1'},
    {kind: 'command', id: 'c2', text: 'free -m', status: 'running', at: at(2), stepId: 's1'},
  ];
  const nativeCalls: AICard[] = [
    {id: 'n-dup', type: 'operation', title: 'list_assets', status: 'completed', at: at(0), data: {stepId: 's1'}},
    {id: 'n-run', type: 'operation', title: 'inspect_host', status: 'running', at: at(2), data: {stepId: 's1'}},
    {id: 'n-wait', type: 'operation', title: 'execute_sql', status: 'pending', at: at(3), data: {stepId: 's1'}},
  ];
  const deduped = buildLakeTrailSteps(progress, {activeId: 's1', activity, nativeCalls, live: true});
  assert.equal(deduped[0]?.substeps?.length, 3);
  assert.equal(deduped[0]?.substeps?.[2]?.id, 'n-wait');
  assert.equal(deduped[0]?.state, 'running');
});

test('ConversationDirectory merges Running Now and Directory into a single top-right trigger with idle fallback', () => {
  const pausedWorkspace: SuperWorkspace = {
    active: true,
    project: {projectId: 'proj-merge', routerSessionId: 'pilot-merge', version: 1},
    conversations: [],
    workers: [
      {
        id: 'w-1',
        roleId: 'role-ops',
        roleName: '服务器运维排查专员',
        sessionId: 'sw-1',
        assignmentState: 'active',
        task: {
          taskId: 't-1',
          sessionId: 'sw-1',
          projectId: 'proj-merge',
          title: '复测内存水位',
          state: 'running',
          acceptanceState: 'not_evaluated',
          revision: 1,
          originRootTurnId: 'root-1',
          deadlineAt: at(60),
        },
        activity: {phase: 'tool', label: '正在执行命令', updatedAt: at(10), sourceSessionId: 'pilot-merge', sourceMessageId: 'u1'},
      },
      {
        id: 'w-2',
        roleId: 'role-ops',
        roleName: '服务器运维排查专员',
        sessionId: 'sw-2',
        assignmentState: 'active',
        task: {
          taskId: 't-2',
          sessionId: 'sw-2',
          projectId: 'proj-merge',
          title: '核对历史基线',
          state: 'paused',
          acceptanceState: 'not_evaluated',
          revision: 1,
          originRootTurnId: 'root-2',
          deadlineAt: at(60),
        },
      },
    ],
  };

  const mergedHtml = renderToStaticMarkup(
    createElement(ConversationDirectory, {
      sessionId: 'pilot-merge',
      items: [
        {id: 'u1', number: 1, label: '第一轮提问'},
        {id: 'u2', number: 2, label: '第二轮提问'},
      ],
      onJump() {},
      onLatest() {},
      runningNow: {workspace: pausedWorkspace, projectId: 'proj-merge'},
    }),
  );
  assert.equal((mergedHtml.match(/<button\b/g) ?? []).length, 1, 'merged bar renders exactly one trigger button when closed');
  assert.match(mergedHtml, /class="conversation-directory-trigger is-running-now ui-rnc lake-running-now"/);
  assert.match(mergedHtml, /aria-label="会话目录"/);
  assert.ok(mergedHtml.includes('运行中') && !mergedHtml.includes('>目录<'));

  const idleMergedHtml = renderToStaticMarkup(
    createElement(ConversationDirectory, {
      sessionId: 'pilot-merge',
      items: [
        {id: 'u1', number: 1, label: '第一轮提问'},
        {id: 'u2', number: 2, label: '第二轮提问'},
      ],
      onJump() {},
      onLatest() {},
      runningNow: {workspace: {...pausedWorkspace, workers: [pausedWorkspace.workers[1]!]}, projectId: 'proj-merge'},
    }),
  );
  assert.equal((idleMergedHtml.match(/<button\b/g) ?? []).length, 1);
  assert.doesNotMatch(idleMergedHtml, /is-running-now/);
  assert.ok(idleMergedHtml.includes('>目录<'));
});

test('BlurCrossfade, PilotReplyContent crossfadeTimeline, and Pro hairline shadows render without hoisted styles', () => {
  const bxHtml = renderToStaticMarkup(
    createElement(BlurCrossfade, {id: 'working', inlineStyles: false, className: 'lake-reply-crossfade'}, createElement('p', null, '执行中')),
  );
  assert.ok(
    bxHtml.startsWith('<div class="ui-bx ui-bx--height lake-reply-crossfade">'),
    `expected clean SSR root, got: ${bxHtml}`,
  );
  assert.doesNotMatch(bxHtml, /<style\b|style=/);

  const replyHtml = renderToStaticMarkup(
    createElement(
      PilotReplyContent,
      {
        state: {binding: 'b1', kind: 'prose', id: 'r1', text: '最终结论', timeline: false},
        active: true,
        crossfadeTimeline: true,
      },
      createElement('p', null, '最终结论'),
    ),
  );
  assert.match(
    replyHtml,
    /^<div class="pilot-specialist-reply-content"><div class="pilot-specialist-reply-body"><div class="ui-bx ui-bx--height lake-reply-crossfade">/,
  );
  assert.doesNotMatch(replyHtml, /<style\b|style=/);

  const stylesTs = readFileSync(new URL('../src/conversationStyles.ts', import.meta.url), 'utf8');
  assert.match(stylesTs, /import '\.\/components\/ui\/blur-crossfade\.css';/);

  const trailCss = readFileSync(new URL('../src/lakeAgentTrail.css', import.meta.url), 'utf8');
  assert.match(trailCss, /--ui-atrc-shadow:\s*0 0 0 0\.5px color-mix/);
  assert.match(trailCss, /max-width:\s*440px;/);

  const runningCss = readFileSync(new URL('../src/lakeRunningNow.css', import.meta.url), 'utf8');
  assert.match(runningCss, /--ui-rnc-shadow:\s*0 0 0 0\.5px color-mix/);
  assert.match(runningCss, /box-shadow:\s*var\(--ui-rnc-shadow\);/);
});

test('AgentTrail extends substep container by explicit pixel height and settled reports bypass typewriter replay', () => {
  const trailCss = readFileSync(new URL('../src/components/ui/agent-trail-clean.css', import.meta.url), 'utf8');
  assert.match(trailCss, /\.ui-atrc__subs\s*\{[^}]*height:\s*0;[^}]*transition:\s*height 340ms/);
  assert.match(trailCss, /@keyframes ui-atrc-step-in/);
  assert.match(trailCss, /@keyframes ui-atrc-sub-in/);

  const trailHtml = renderToStaticMarkup(
    createElement(AgentTrail, {
      inlineStyles: false,
      steps: [
        {
          id: 'step-1',
          title: '核对指标',
          state: 'running',
          substeps: [
            {id: 'sub-1', title: '查找了资源', state: 'done'},
            {id: 'sub-2', title: '运行了命令', state: 'running'},
          ],
        },
      ],
    }),
  );
  // 2 substeps * 24px + 4px spacer padding = 52px
  assert.match(trailHtml, /class="ui-atrc__subs"[^>]*style="height:52px"/);
  assert.doesNotMatch(trailHtml, /data-enter/);

  const settledHtml = renderToStaticMarkup(
    createElement(PilotSpecialistReplyView, {
      row: {
        projectId: 'proj-1',
        routerSessionId: 'pilot-1',
        worker: {
          id: 'w-1',
          roleId: 'role-ops',
          roleName: '服务器运维排查专员',
          sessionId: 'sw-1',
          assignmentState: 'active',
          task: {
            taskId: 't-1',
            sessionId: 'sw-1',
            projectId: 'proj-1',
            title: '复测内存水位',
            state: 'completed',
            acceptanceState: 'not_evaluated',
            revision: 1,
            originRootTurnId: 'root-1',
            deadlineAt: at(60),
          },
          activity: {phase: 'thinking', label: '已完成', updatedAt: at(10), sourceSessionId: 'pilot-1', sourceMessageId: 'u-1'},
        },
        activity: {phase: 'updating', label: '已完成', updatedAt: at(10), sourceSessionId: 'pilot-1', sourceMessageId: 'u-1'},
        sourceMessageId: 'u-1',
        sourceCreatedAt: at(0),
        author: {kind: 'specialist', name: '服务器运维排查专员', roleId: 'role-ops', workerId: 'w-1', sessionId: 'sw-1', taskId: 't-1'},
        reportedTurns: [],
        finalReport: {
          id: 'rep-1',
          sessionId: 'pilot-1',
          role: 'assistant',
          text: '结论：当前内存水位正常，无需扩容。',
          createdAt: at(20),
          author: {kind: 'specialist', name: '服务器运维排查专员', roleId: 'role-ops', workerId: 'w-1', sessionId: 'sw-1', taskId: 't-1', rootTurnId: 'root-1'},
        },
      },
      arriveReport: true,
    }),
  );
  assert.ok(settledHtml.includes('结论：当前内存水位正常，无需扩容。'));
  assert.doesNotMatch(settledHtml, /specialist-reply-cursor|data-reveal-start/);
});

test('buildSpecialistDualSummary, SpecialistSummarySwitch (style 1), and live prose row render cleanly', () => {
  assert.equal(buildSpecialistDualSummary('只有一句话的简单结论。'), undefined);

  const detailedReport = [
    '京东云服务器本次复测已完成只读内存采样，整机运行平稳。',
    '',
    '| 指标 | 实测 | 基线 |',
    '| --- | --- | --- |',
    '| MemAvailable | 2.13 GiB | 2.14 GiB |',
    '| vmstat si/so | 0 / 0 | 无交换 |',
    '',
    '- mysqld: 1,110,136 kB (变化 < 1 MiB)',
    '- java: 1,068,560 kB (变化 < 1 MiB)',
    '',
    '结论：内存水位稳定在 28.2%，无新增压力与 OOM 风险，暂不需要处置。',
  ].join('\n');

  const dual = buildSpecialistDualSummary(detailedReport);
  assert.ok(dual, 'long structured report should produce dual summary');
  assert.ok(dual.concise.includes('结论：内存水位稳定在 28.2%'));
  assert.doesNotMatch(dual.concise, /\| MemAvailable \|/);
  assert.equal(dual.detailed, detailedReport);

  const switchHtml = renderToStaticMarkup(
    createElement(SpecialistSummarySwitch, {value: 'concise', onChange() {}}),
  );
  assert.match(switchHtml, /^<div class="ui-seg lake-summary-switch" data-size="sm" data-variant="underline">/);
  assert.ok(switchHtml.includes('简洁') && switchHtml.includes('详细'));
  assert.doesNotMatch(switchHtml, /<style\b/);

  const settledWithSwitch = renderToStaticMarkup(
    createElement(PilotSpecialistReplyView, {
      row: {
        projectId: 'proj-1',
        routerSessionId: 'pilot-1',
        worker: {
          id: 'w-2',
          roleId: 'role-ops',
          roleName: '服务器运维排查专员',
          sessionId: 'sw-2',
          assignmentState: 'active',
          task: {
            taskId: 't-2',
            sessionId: 'sw-2',
            projectId: 'proj-1',
            title: '复测内存水位',
            state: 'completed',
            acceptanceState: 'not_evaluated',
            revision: 1,
            originRootTurnId: 'root-2',
            deadlineAt: at(60),
          },
          activity: {phase: 'thinking', label: '已完成', updatedAt: at(10), sourceSessionId: 'pilot-1', sourceMessageId: 'u-2'},
        },
        activity: {phase: 'updating', label: '已完成', updatedAt: at(10), sourceSessionId: 'pilot-1', sourceMessageId: 'u-2'},
        sourceMessageId: 'u-2',
        sourceCreatedAt: at(0),
        author: {kind: 'specialist', name: '服务器运维排查专员', roleId: 'role-ops', workerId: 'w-2', sessionId: 'sw-2', taskId: 't-2'},
        reportedTurns: [],
        finalReport: {
          id: 'rep-2',
          sessionId: 'pilot-1',
          role: 'assistant',
          text: detailedReport,
          createdAt: at(20),
          author: {kind: 'specialist', name: '服务器运维排查专员', roleId: 'role-ops', workerId: 'w-2', sessionId: 'sw-2', taskId: 't-2', rootTurnId: 'root-2', durationMs: 18000},
        },
      },
    }),
  );
  assert.match(settledWithSwitch, /class="response-identity[^"]*">.*用时 18 秒.*class="ui-seg lake-summary-switch"/s);
  assert.ok(settledWithSwitch.includes('结论：内存水位稳定在 28.2%'));
  assert.doesNotMatch(settledWithSwitch, /MemAvailable/);

  const liveRow: any = {
    projectId: 'proj-1',
    routerSessionId: 'pilot-1',
    worker: {
      id: 'w-live',
      roleId: 'role-ops',
      roleName: '服务器运维排查专员',
      sessionId: 'sw-live',
      assignmentState: 'active',
      task: {
        taskId: 't-live',
        sessionId: 'sw-live',
        projectId: 'proj-1',
        title: '复测内存水位',
        state: 'running',
        acceptanceState: 'not_evaluated',
        revision: 1,
        originRootTurnId: 'root-live',
        deadlineAt: at(60),
      },
      activity: {phase: 'tool', label: '运行命令', updatedAt: at(10), sourceSessionId: 'pilot-1', sourceMessageId: 'u-live'},
    },
    activity: {phase: 'tool', label: '运行命令', updatedAt: at(10), sourceSessionId: 'pilot-1', sourceMessageId: 'u-live'},
    sourceMessageId: 'u-live',
    sourceCreatedAt: at(0),
    author: {kind: 'specialist', name: '服务器运维排查专员', roleId: 'role-ops', workerId: 'w-live', sessionId: 'sw-live', taskId: 't-live'},
    reportedTurns: [],
  };
  const liveSnap: any = {
    session: {id: 'sw-live', projectId: 'proj-1'},
    messages: [],
    resources: [],
    actions: [],
    superagent: {roleId: 'role-ops', task: liveRow.worker.task},
    ai: {
      session: 'sw-live',
      status: 'running',
      rootTurnId: 'root-live',
      turnStartedAt: at(0),
      cards: [{
        id: 'run',
        type: 'operation',
        status: 'running',
        at: at(1),
        data: {
          source: 'external_agent',
          external_agent: 'claude-code',
          external_run_id: 'run',
          taskId: 't-live',
          root_turn_id: 'root-live',
          codex_activity: [
            {kind: 'command', id: 'cmd-1', text: 'free -m', status: 'completed', at: at(2)},
            {kind: 'text', id: 'txt-1', text: '资源可用，正在采样。'},
          ],
        },
      }],
    },
  };
  const liveProseHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {row: liveRow, snapshot: liveSnap}));
  assert.match(liveProseHtml, /class="lake-live-prose-row"><div class="lake-live-prose-row__inner">/);
  assert.doesNotMatch(liveProseHtml, /data-enter|lake-conclusion-sparkle/);

  // Streaming detailed conclusion with a table defaults to concise BEFORE finalReport arrives (in both concluding & timeline states).
  const streamingDetailedText = [
    '京东云服务器本次复测已完成只读内存采样，运行平稳。',
    '',
    '| 维度 | 本次实测 | 21:30 基线 |',
    '| --- | --- | --- |',
    '| MemAvailable | 2.13 GiB (28.21%) | 2.13–2.14 GiB |',
    '| AnonPages / 页缓存 | 4.41 GiB / 1.89 GiB | 缓存正常波动 |',
    '| vmstat si / so | 0 / 0（3 次采样） | CPU 空闲 98% |',
    '',
    '结论：内存水位稳定在 28.2%，无新增压力。',
  ].join('\n');

  const streamDual = buildSpecialistDualSummary(streamingDetailedText, {streaming: true});
  assert.ok(streamDual);
  assert.equal(streamDual.hasConclusion, true);
  assert.ok(streamDual.concise.includes('京东云服务器本次复测已完成只读内存采样') && streamDual.concise.includes('结论：内存水位稳定在 28.2%'));
  assert.doesNotMatch(streamDual.concise, /MemAvailable/);

  const settledDual = buildSpecialistDualSummary(streamingDetailedText);
  assert.ok(settledDual);
  assert.equal(streamDual.concise, settledDual.concise, 'streaming concise text with conclusion matches settled concise text verbatim (no finish-line jump)');

  const preConclusionStreaming = streamingDetailedText.replace(/\n\n结论：.*$/, '');
  const preDual = buildSpecialistDualSummary(preConclusionStreaming, {streaming: true});
  assert.ok(preDual);
  assert.equal(preDual.hasConclusion, false);

  const concludingSnap: any = {
    ...liveSnap,
    ai: {
      ...liveSnap.ai,
      specialistReplyPhase: {taskId: 't-live', rootTurnId: 'root-live', phase: 'writing'},
      specialistSteps: {taskId: 't-live', rootTurnId: 'root-live', source: 'checklist', steps: [{id: 's1', title: '核对指标', status: 'completed'}]},
      cards: [{
        id: 'run',
        type: 'operation',
        status: 'running',
        at: at(1),
        data: {
          source: 'external_agent',
          external_agent: 'claude-code',
          external_run_id: 'run',
          taskId: 't-live',
          root_turn_id: 'root-live',
          codex_activity: [
            {kind: 'command', id: 'cmd-1', text: 'free -m', status: 'completed', at: at(2)},
            {kind: 'text', id: 'txt-final', text: streamingDetailedText},
          ],
        },
      }],
    },
  };
  const concludingHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {row: liveRow, snapshot: concludingSnap}));
  assert.match(concludingHtml, /class="ui-atrc lake-agent-trail"/);
  assert.match(concludingHtml, /class="lake-concise-pending-row"><svg[^>]*class="lake-conclusion-sparkle"[^>]*aria-hidden="true"/);
  assert.match(concludingHtml, /class="lake-concise-pending" role="status">正在整理并汇总结论…/);
  const hiddenConclusionHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {row: liveRow, snapshot: concludingSnap, visible: false}));
  assert.match(hiddenConclusionHtml, /class="lake-concise-pending-row" data-paused="true"/);
  assert.doesNotMatch(concludingHtml, /MemAvailable|结论：内存水位稳定|class="ui-seg lake-summary-switch"/);

  const preConclusionSnap: any = {
    ...concludingSnap,
    ai: {
      ...concludingSnap.ai,
      cards: [{
        ...concludingSnap.ai.cards[0],
        data: {
          ...concludingSnap.ai.cards[0].data,
          codex_activity: [
            {kind: 'command', id: 'cmd-1', text: 'free -m', status: 'completed', at: at(2)},
            {kind: 'text', id: 'txt-final', text: preConclusionStreaming},
          ],
        },
      }],
    },
  };
  const pendingHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {row: liveRow, snapshot: preConclusionSnap}));
  assert.match(pendingHtml, /class="ui-atrc lake-agent-trail"/);
  assert.match(pendingHtml, /class="lake-concise-pending"[^>]*>正在整理并汇总结论…/);
  assert.doesNotMatch(pendingHtml, /MemAvailable|京东云服务器本次复测已完成只读内存采样/);

  // Text-only specialist without timeline still defaults to concise while live streaming.
  const textOnlySnap: any = {
    ...liveSnap,
    ai: {
      ...liveSnap.ai,
      specialistSteps: undefined,
      cards: [{
        id: 'run',
        type: 'operation',
        status: 'running',
        at: at(1),
        data: {
          source: 'external_agent',
          external_agent: 'claude-code',
          external_run_id: 'run',
          taskId: 't-live',
          root_turn_id: 'root-live',
          codex_activity: [{kind: 'text', id: 'txt-only', text: preConclusionStreaming}],
        },
      }],
    },
  };
  const textOnlyPendingHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {row: liveRow, snapshot: textOnlySnap}));
  assert.match(textOnlyPendingHtml, /class="ui-seg lake-summary-switch"/);
  assert.match(textOnlyPendingHtml, /class="lake-concise-pending-row"><svg[^>]*class="lake-conclusion-sparkle"/);
  assert.match(textOnlyPendingHtml, /class="lake-concise-pending"[^>]*>正在整理详细指标并汇总结论…/);

  const bxCss = readFileSync(new URL('../src/components/ui/blur-crossfade.css', import.meta.url), 'utf8');
  assert.match(bxCss, /\.ui-bx__layer--out \*\s*\{\s*animation-play-state:\s*paused !important;\s*\}/);
  assert.doesNotMatch(bxCss, /@keyframes lake-bx-block-in\s*\{[^}]*filter:\s*blur/);

  const stableVariantHtml = renderToStaticMarkup(
    createElement(PilotReplyContent, {
      state: {binding: 'b-stable', kind: 'prose', id: 'c1', text: '简洁正文', timeline: false},
      active: true,
      crossfadeTimeline: true,
      contentVariant: 'concise',
    }, createElement('p', null, '简洁正文')),
  );
  assert.match(stableVariantHtml, /^<div class="pilot-specialist-reply-content"><div class="pilot-specialist-reply-body"><div class="ui-bx ui-bx--height lake-reply-crossfade">/);

  const summaryCss = readFileSync(new URL('../src/lakeSummarySwitch.css', import.meta.url), 'utf8');
  assert.match(summaryCss, /\.ui-seg\.lake-summary-switch/);
  assert.match(summaryCss, /@keyframes lake-prose-row-in/);
  const stylesTs = readFileSync(new URL('../src/conversationStyles.ts', import.meta.url), 'utf8');
  assert.match(stylesTs, /segmented-control\.css/);
  assert.match(stylesTs, /lakeSummarySwitch\.css/);
});

test('a specialist promotes real steps and conclusion without an opening task title', () => {
  const openingRow: any = {
    projectId: 'proj-1',
    worker: {
      id: 'w-bugfix',
      roleId: 'role-ops',
      roleName: '服务器运维排查专员',
      sessionId: 'sw-bugfix',
      assignmentState: 'active',
      task: {
        taskId: 't-bugfix',
        sessionId: 'sw-bugfix',
        projectId: 'proj-1',
        title: '重新实测京东云服务器当前内存压力',
        state: 'running',
        acceptanceState: 'not_evaluated',
        revision: 1,
        originRootTurnId: 'root-bugfix',
        deadlineAt: at(60),
      },
      activity: {phase: 'thinking', label: '分析中', updatedAt: at(5), sourceSessionId: 'pilot-1', sourceMessageId: 'u-bugfix'},
    },
    activity: {phase: 'thinking', label: '分析中', updatedAt: at(5), sourceSessionId: 'pilot-1', sourceMessageId: 'u-bugfix'},
    sourceMessageId: 'u-bugfix',
    sourceCreatedAt: at(0),
    author: {kind: 'specialist', name: '服务器运维排查专员', roleId: 'role-ops', workerId: 'w-bugfix', sessionId: 'sw-bugfix', taskId: 't-bugfix'},
    reportedTurns: [],
  };
  const baseSnap: any = {
    session: {id: 'sw-bugfix', projectId: 'proj-1'},
    messages: [],
    resources: [],
    actions: [],
    superagent: {roleId: 'role-ops', task: openingRow.worker.task},
    ai: {
      session: 'sw-bugfix',
      status: 'running',
      rootTurnId: 'root-bugfix',
      turnStartedAt: at(0),
      cards: [],
    },
  };

  const openingHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {
    row: openingRow, snapshot: baseSnap, taskLabel: openingRow.worker.task.title,
  }));
  assert.match(openingHtml, /data-worker-id="w-bugfix"/);
  assert.doesNotMatch(openingHtml, /重新实测京东云服务器当前内存压力|pilot-specialist-task-label|lake-agent-trail/);

  // A restored step card is already visible at its original size.
  const trailSnap: any = {
    ...baseSnap,
    ai: {
      ...baseSnap.ai,
      specialistSteps: {taskId: 't-bugfix', rootTurnId: 'root-bugfix', source: 'checklist', steps: [{id: 's1', title: '确认资源', status: 'in_progress'}]},
      cards: [{
        id: 'run',
        type: 'operation',
        status: 'running',
        at: at(1),
        data: {
          source: 'external_agent',
          external_agent: 'claude-code',
          external_run_id: 'run',
          taskId: 't-bugfix',
          root_turn_id: 'root-bugfix',
          codex_activity: [
            {kind: 'command', id: 'cmd-1', text: 'free -m', status: 'completed', at: at(2)},
            {kind: 'text', id: 'txt-interim', text: '资源可用，正在只读采样。'},
          ],
        },
      }],
    },
  };
  const trailHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {row: openingRow, snapshot: trailSnap}));
  assert.match(trailHtml, /class="lake-live-trail-slot"><div class="lake-live-trail-slot__inner"><div class="ui-atrc lake-agent-trail">/);
  assert.doesNotMatch(trailHtml, /lake-live-trail-slot[^>]*data-enter/);

  // Bug 1: incomplete checklist (1/2, in_progress) + structured detailed streaming report promotes directly to concluding without AgentTrail
  const structuredStreamingText = [
    '京东云服务器本次复测已完成只读内存采样，运行平稳。',
    '',
    '| 维度 | 本次实测 | 21:30 基线 |',
    '| --- | --- | --- |',
    '| MemAvailable | 2.13 GiB (28.21%) | 2.13–2.14 GiB |',
    '| vmstat si / so | 0 / 0（3 次采样） | CPU 空闲 98% |',
    '',
    '结论：内存水位稳定在 28.2%，无新增压力。',
  ].join('\n');

  const incompleteChecklistConcludingSnap: any = {
    ...trailSnap,
    ai: {
      ...trailSnap.ai,
      specialistSteps: {
        taskId: 't-bugfix',
        rootTurnId: 'root-bugfix',
        source: 'checklist',
        steps: [
          {id: 's1', title: '确认资源', status: 'completed'},
          {id: 's2', title: '对比基线并给结论', status: 'in_progress'},
        ],
      },
      cards: [{
        ...trailSnap.ai.cards[0],
        data: {
          ...trailSnap.ai.cards[0].data,
          codex_activity: [
            {kind: 'command', id: 'cmd-1', text: 'free -m', status: 'completed', at: at(2)},
            {kind: 'text', id: 'txt-final', text: structuredStreamingText},
          ],
        },
      }],
    },
  };
  // Before finalReport arrives, incomplete checklist keeps AgentTrail + shimmer without leaking black conclusion prose or premature switch.
  const duringConclusionHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {row: openingRow, snapshot: incompleteChecklistConcludingSnap}));
  assert.match(duringConclusionHtml, /class="ui-atrc lake-agent-trail"/);
  assert.match(duringConclusionHtml, /class="lake-concise-pending"[^>]*>正在整理并汇总结论…/);
  assert.doesNotMatch(duringConclusionHtml, /class="ui-seg lake-summary-switch"|结论：内存水位稳定|MemAvailable/);

  // Short report lead ("观测时间：...") while streaming also suppresses premature black prose until finalReport settles.
  const shortLeadSnap: any = {
    ...incompleteChecklistConcludingSnap,
    ai: {
      ...incompleteChecklistConcludingSnap.ai,
      cards: [{
        ...trailSnap.ai.cards[0],
        data: {
          ...trailSnap.ai.cards[0].data,
          codex_activity: [
            {kind: 'command', id: 'cmd-1', text: 'free -m', status: 'completed', at: at(2)},
            {kind: 'text', id: 'txt-lead', text: '观测时间：2026-12-07 01:12:36 CST，目标 jdy-4c8g-host。'},
          ],
        },
      }],
    },
  };
  const shortLeadHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {row: openingRow, snapshot: shortLeadSnap}));
  assert.match(shortLeadHtml, /class="ui-atrc lake-agent-trail"/);
  assert.match(shortLeadHtml, /class="lake-concise-pending"[^>]*>正在整理并汇总结论…/);
  assert.doesNotMatch(shortLeadHtml, /观测时间：2026-12-07|class="ui-seg lake-summary-switch"/);

  // Settled finalReport transitions cleanly to dual-view concise summary + switch + duration in one step.
  const settledReport: any = {
    id: 'report-bugfix',
    sessionId: 'pilot-1',
    role: 'assistant',
    text: structuredStreamingText,
    createdAt: at(30),
    replyToMessageId: 'u-bugfix',
    author: {...openingRow.author, rootTurnId: 'root-bugfix', durationMs: 18000},
    codexActivity: incompleteChecklistConcludingSnap.ai.cards[0].data.codex_activity,
  };
  const settledHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {row: {...openingRow, finalReport: settledReport}, snapshot: incompleteChecklistConcludingSnap}));
  assert.doesNotMatch(settledHtml, /ui-atrc lake-agent-trail|lake-concise-pending|lake-conclusion-sparkle/);
  assert.match(settledHtml, /用时 18 秒.*class="ui-seg lake-summary-switch"/s);
  assert.ok(settledHtml.includes('结论：内存水位稳定在 28.2%'));
  assert.doesNotMatch(settledHtml, /MemAvailable/);

  assert.equal(isLikelyFinalReportLead('观测时间：2026-12-07 01:12:36 CST'), true);
  assert.equal(isLikelyFinalReportLead('结论：可用内存 2.09 GiB'), true);
  assert.equal(isLikelyFinalReportLead('## 复测结果'), true);
  assert.equal(isLikelyFinalReportLead('我先确认目标资源，再采样。'), false);

  // Bug 1 trailing tool guard: if a tool runs AFTER the long prose segment, AgentTrail remains and no summary switch is shown
  const trailingToolSnap: any = {
    ...incompleteChecklistConcludingSnap,
    ai: {
      ...incompleteChecklistConcludingSnap.ai,
      cards: [{
        ...trailSnap.ai.cards[0],
        data: {
          ...trailSnap.ai.cards[0].data,
          codex_activity: [
            {kind: 'text', id: 'txt-long', text: structuredStreamingText},
            {kind: 'command', id: 'cmd-2', text: 'uptime', status: 'running', at: at(3)},
          ],
        },
      }],
    },
  };
  const trailingToolHtml = renderToStaticMarkup(createElement(PilotSpecialistReplyView, {row: openingRow, snapshot: trailingToolSnap}));
  assert.match(trailingToolHtml, /class="ui-atrc lake-agent-trail"/);
  assert.doesNotMatch(trailingToolHtml, /lake-summary-switch/);

  // Bug 1 latch: writing -> !writing keeps concluding state unless a trailing tool appears
  assert.equal(resolvePilotConcludingState({
    report: false,
    failure: false,
    planState: false,
    checklistComplete: false,
    writing: false,
    awaitingReport: false,
    hasLatestSegment: false,
    hasProse: true,
    hasTrailingTool: false,
    hasStreamingDual: false,
    previouslyConcluded: true,
  }), true);
  assert.equal(resolvePilotConcludingState({
    report: false,
    failure: false,
    planState: false,
    checklistComplete: true,
    writing: false,
    awaitingReport: true,
    hasLatestSegment: false,
    hasProse: true,
    hasTrailingTool: true,
    hasStreamingDual: false,
    previouslyConcluded: true,
  }), false);

  // CSS rules for Bug 2 transitions
  const trailCss = readFileSync(new URL('../src/lakeAgentTrail.css', import.meta.url), 'utf8');
  assert.match(trailCss, /\.lake-live-trail-slot/);
  assert.match(trailCss, /@keyframes lake-trail-card-in/);
  const cleanTrailCss = readFileSync(new URL('../src/components/ui/agent-trail-clean.css', import.meta.url), 'utf8');
  assert.match(cleanTrailCss, /\.ui-atrc__head\[data-enter\]/);
  assert.match(cleanTrailCss, /@keyframes ui-atrc-head-in/);
});
