import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Message,Resource,SessionSnapshot,SpecialistConversation,SuperWorker} from '../../shared/contracts';
import {AITranscript} from '../src/AIPanel';
import {ObjectReferencesProvider} from '../src/AssistantMarkdown';
import {CitedAnswer} from '../src/components/ui/cited-answer-clean';
import {LakeUnifiedSpecialistReply} from '../src/LakeUnifiedSpecialistReply';
import {visibleConversationMarkup} from './conversationMarkup';
import {PilotSpecialistConversation} from '../src/PilotSpecialistConversation';
import type {PilotSpecialistRow} from '../src/pilotSpecialistReplies';
import {buildResourceNicknameResolver,prepareResourceNicknameResolver,resolveResourceNicknamesText} from '../src/resourceDisplay';
import {
  buildUnifiedCitedReport,
  computeUnifiedLifecycleStage,
  deriveLiveSpecialistFinding,
  type UnifiedLiveSpecialistInput,
} from '../src/unifiedSpecialistModel';

const at = (sec: number) => new Date(Date.UTC(2026, 11, 7, 1, 0, sec)).toISOString();

function makeRow(id: string, name: string, phase: 'thinking' | 'tool' = 'thinking', taskState: SuperWorker['task']['state'] = 'running'): PilotSpecialistRow {
  const worker: SuperWorker = {
    id: `w-${id}`,
    roleId: `role-${id}`,
    roleName: name,
    sessionId: `sw-${id}`,
    assignmentState: 'active',
    task: {
      taskId: `task-${id}`,
      executionGoalId: `goal-${id}`,
      sessionId: `sw-${id}`,
      projectId: 'proj-1',
      title: `${name}专项排查`,
      state: taskState,
      acceptanceState: 'not_evaluated',
      revision: 1,
      originRootTurnId: `root-${id}`,
      deadlineAt: at(120),
    },
    activity: {
      phase,
      label: phase === 'thinking' ? '正在分析' : '运行工具中',
      updatedAt: at(5),
      sourceSessionId: 'pilot-1',
      sourceMessageId: 'u-1',
    },
  };
  return {
    projectId: 'proj-1',
    routerSessionId: 'pilot-1',
    worker,
    activity: worker.activity!,
    sourceMessageId: 'u-1',
    sourceCreatedAt: at(0),
    author: {
      kind: 'specialist',
      name,
      roleId: `role-${id}`,
      workerId: worker.id,
      sessionId: worker.sessionId,
      taskId: worker.task.taskId,
      execution: {kind: 'acp', agent: id === 'db' ? 'codex' : 'claude-code'},
    },
    reportedTurns: [],
  };
}

test('unifiedSpecialistModel builds CitedAnswer segments, findings, and 4 lifecycle stages deterministically', () => {
  const model = buildUnifiedCitedReport([
    {
      id: 'ops',
      workerId: 'w-ops',
      name: '服务器运维排查专员',
      taskTitle: '复测主机内存水位',
      durationMs: 8000,
      execution: {kind: 'acp', agent: 'claude-code'},
      text: 'jdy-4c8g-host 当前 MemAvailable 为 2.09 GiB (27.67%)。\n\n| 指标 | 值 |\n| --- | --- |\n| si/so | 0/0 |\n\n结论：无内存压力，无需处置。',
    },
    {
      id: 'db',
      workerId: 'w-db',
      name: '数据库专员',
      taskTitle: '定位慢查询锁等待',
      durationMs: 10000,
      execution: {kind: 'acp', agent: 'codex'},
      text: 'InnoDB buffer pool 命中率 99.2%，orders_pending 缺少复合索引触发 920ms 行锁等待。\n\n结论：补充 (tenant_id, status) 联合索引。',
    },
  ]);

  assert.equal(model.sources.length, 2);
  assert.equal(model.sources[0]!.site, '服务器运维排查专员');
  assert.equal(model.sources[0]!.date, 'Claude Code');
  assert.equal(model.sources[1]!.site, '数据库专员');
  assert.equal(model.sources[1]!.date, 'Codex');
  assert.equal(model.totalDurationMs, 10000);
  assert.equal(model.hasDualView, true);
  assert.match(model.markdown, /### 核查结果/);
  assert.match(model.markdown, /#### 1\. 服务器运维排查专员/);
  assert.match(model.markdown, /#### 2\. 数据库专员/);
  assert.match(model.markdown, /\| 指标 \| 值 \|/);
  assert.deepEqual(model.conciseSegments[0]!.cite, ['ops']);
  assert.deepEqual(model.conciseSegments[1]!.cite, ['db']);
  assert.ok(model.conciseSegments[0]!.text.includes('无内存压力，无需处置'));
  assert.doesNotMatch(model.conciseSegments[0]!.text, /结论：/);
  assert.ok(model.detailedSegments[1]!.text.includes('920ms 行锁等待'));

  const withJoint = buildUnifiedCitedReport(
    [
      {id: 'ops', workerId: 'w-ops', name: '服务器专员', text: 'jdy-4c8g-host 可用内存 2.09 GiB。'},
      {id: 'db', workerId: 'w-db', name: '数据库专员', text: 'orders_pending 缺少联合索引，锁等待 920ms。'},
    ],
    {jointSummaryText: '主机 jdy-4c8g-host 内存充足。慢查询源自 orders_pending 缺少联合索引。'},
  );
  assert.deepEqual(withJoint.conciseSegments[0]!.cite, ['ops']);
  assert.deepEqual(withJoint.conciseSegments[1]!.cite, ['db']);

  const baseLive: UnifiedLiveSpecialistInput = {
    id: 'b1',
    workerId: 'w-ops',
    name: '服务器专员',
    taskTitle: '排查内存',
    status: 'thinking',
    statusLabel: '正在分析',
    doneSteps: 0,
    totalSteps: 0,
    activity: [],
    nativeCalls: [],
    settled: false,
  };
  assert.equal(computeUnifiedLifecycleStage([baseLive, {...baseLive, workerId: 'w-db', id: 'b2'}]), 'thinking');
  assert.equal(
    computeUnifiedLifecycleStage([
      {...baseLive, status: 'running', totalSteps: 2, doneSteps: 1},
      {...baseLive, workerId: 'w-db', id: 'b2', status: 'thinking'},
    ]),
    'executing',
  );
  assert.equal(
    computeUnifiedLifecycleStage([
      {...baseLive, status: 'done', totalSteps: 2, doneSteps: 2, settled: true},
      {...baseLive, workerId: 'w-db', id: 'b2', status: 'done', totalSteps: 2, doneSteps: 2, settled: false},
    ]),
    'synthesizing',
  );
  assert.equal(
    computeUnifiedLifecycleStage([
      {...baseLive, status: 'done', settled: true},
      {...baseLive, workerId: 'w-db', id: 'b2', status: 'done', settled: true},
    ]),
    'settled',
  );

  const progressFinding = deriveLiveSpecialistFinding({
    ...baseLive,
    findingText: '本轮无新增异常',
  });
  assert.equal(progressFinding?.tone, 'progress');
  assert.equal(progressFinding?.id, 'w-ops');
  assert.equal(deriveLiveSpecialistFinding({...baseLive, status: 'waiting'})?.tone, 'warning');
  assert.equal(deriveLiveSpecialistFinding({...baseLive, status: 'waiting'})?.badge, '等待中');
  assert.equal(deriveLiveSpecialistFinding({...baseLive, status: 'waiting', waitingFor:'question'})?.badge, '待回答');
  assert.equal(deriveLiveSpecialistFinding({...baseLive, status: 'waiting', waitingFor:'approval'})?.badge, '待确认');
  assert.equal(deriveLiveSpecialistFinding({...baseLive, status: 'failed'})?.tone, 'critical');
  assert.equal(deriveLiveSpecialistFinding({...baseLive, status: 'done', settled: true})?.tone, 'success');
  assert.equal(deriveLiveSpecialistFinding({...baseLive, status: 'incomplete', statusLabel: '已暂停', settled: true})?.tone, 'neutral');

  // Updating finding text must keep a stable per-worker key so rows never unmount/flicker.
  const nextFinding = deriveLiveSpecialistFinding({
    ...baseLive,
    status: 'done',
    settled: true,
    findingText: '最终结论：无内存压力。',
  });
  assert.equal(nextFinding?.id, 'w-ops');
});

test('LakeUnifiedSpecialistReply renders all 4 stages into a single slot cleanly and leaves single-specialist turns unchanged', () => {
  const opsRow = makeRow('ops', '服务器运维排查专员', 'thinking');
  const dbRow = makeRow('db', '数据库专员', 'thinking');

  // Stage 1: thinking -> Scheme 1 unified 600px hairline card without fake planning boilerplate
  const stage1Html = renderToStaticMarkup(
    createElement(LakeUnifiedSpecialistReply, {
      rows: [opsRow, dbRow],
      sessionId: 'pilot-1',
      connected: true,
    }),
  );
  assert.match(stage1Html, /data-unified-stage="thinking"/);
  assert.match(stage1Html, /class="lake-unified-card"/);
  assert.match(stage1Html, /并行排查 · 2 位专员/);
  assert.doesNotMatch(stage1Html, /思考并拆解协同排查路径|Pilot 联合专员|class="lake-unified-pill"|class="ui-seg lake-summary-switch"/);

  // Stage 2: executing with steps + live finding
  const snapOps: SessionSnapshot = {
    session: {id: 'sw-ops', projectId: 'proj-1'},
    messages: [],
    resources: [],
    actions: [],
    cursor: 1,
    superagent: {roleId: 'role-ops', task: opsRow.worker.task},
    ai: {
      session: 'sw-ops',
      status: 'running',
      rootTurnId: 'root-ops',
      turnStartedAt: at(0),
      totalCards: 1,
      cardsOffset: 0,
      specialistSteps: {
        taskId: 'goal-ops',
        rootTurnId: 'root-ops',
        source: 'checklist',
        steps: [
          {id: 's1', title: '确认主机资源', status: 'completed'},
          {id: 's2', title: '只读采样内存指标', status: 'in_progress'},
        ],
      },
      cards: [{
        id: 'run-ops',
        type: 'operation',
        status: 'running',
        at: at(1),
        data: {
          source: 'external_agent',
          external_agent: 'claude-code',
          external_run_id: 'run-ops',
          taskId: 'goal-ops',
          root_turn_id: 'root-ops',
          codex_activity: [
            {kind: 'command', id: 'c1', text: 'free -m', status: 'completed', at: at(2)},
            {kind: 'text', id: 't1', text: 'MemAvailable 为 2.09 GiB，继续采样回收计数器'},
          ],
        },
      }],
    },
  };
  const stage2Html = renderToStaticMarkup(
    createElement(LakeUnifiedSpecialistReply, {
      rows: [makeRow('ops', '服务器运维排查专员', 'tool'), makeRow('db', '数据库专员', 'tool')],
      sessionId: 'pilot-1',
      connected: true,
      workerSnapshots: new Map([['sw-ops', snapOps]]),
    }),
  );
  assert.match(stage2Html, /data-unified-stage="executing"/);
  assert.match(stage2Html, /class="lake-unified-card"/);
  assert.match(stage2Html, /class="lake-unified-findings"/);
  assert.match(stage2Html, /class="lake-unified-finding"/);
  assert.match(stage2Html, /MemAvailable 为 2\.09 GiB/);
  assert.doesNotMatch(stage2Html, /class="lake-concise-pending"|class="lake-unified-pill"/);

  // Stage 3: synthesizing (all tasks done, awaiting finalReport -> keep unified card + sparkle shimmer, zero black conclusion text)
  const stage3Html = renderToStaticMarkup(
    createElement(LakeUnifiedSpecialistReply, {
      rows: [
        makeRow('ops', '服务器运维排查专员', 'thinking', 'completed'),
        makeRow('db', '数据库专员', 'thinking', 'completed'),
      ],
      sessionId: 'pilot-1',
      connected: true,
      workerSnapshots: new Map([['sw-ops', snapOps]]),
    }),
  );
  assert.match(stage3Html, /data-unified-stage="synthesizing"/);
  assert.match(stage3Html, /class="lake-unified-card"/);
  assert.match(stage3Html, /class="lake-concise-pending-row"><svg[^>]*class="lake-conclusion-sparkle"/);
  assert.match(stage3Html, /class="lake-concise-pending"[^>]*>正在合并 2 位专员证据并汇总结论…/);
  assert.doesNotMatch(stage3Html, /class="ui-cac/);

  // Stage 4: settled -> CitedAnswer (frameless, zero card box around prose) + style 1 underline switch
  const rOps: Message = {
    id: 'rep-ops',
    sessionId: 'pilot-1',
    role: 'assistant',
    createdAt: at(10),
    replyToMessageId: 'u-1',
    text: 'jdy-4c8g-host 可用内存 2.09 GiB (27.67%)。\n\n| 维度 | 值 |\n| --- | --- |\n| si/so | 0/0 |\n\n结论：主机无内存压力。',
    author: {...opsRow.author, rootTurnId: 'root-ops', durationMs: 8000},
  };
  const rDb: Message = {
    id: 'rep-db',
    sessionId: 'pilot-1',
    role: 'assistant',
    createdAt: at(12),
    replyToMessageId: 'u-1',
    text: 'InnoDB 命中率 99.2%，orders_pending 缺索引引发 920ms 锁等待。\n\n结论：补充联合索引。',
    author: {...dbRow.author, rootTurnId: 'root-db', durationMs: 10000},
  };
  const stage4Html = renderToStaticMarkup(
    createElement(LakeUnifiedSpecialistReply, {
      rows: [
        {...makeRow('ops', '服务器运维排查专员', 'thinking', 'completed'), finalReport: rOps},
        {...makeRow('db', '数据库专员', 'thinking', 'completed'), finalReport: rDb},
      ],
      jointSummaryText: 'Lake 汇总：目前无内存压力，数据库存在锁等待。',
      sessionId: 'pilot-1',
      connected: true,
    }),
  );
  // Build & structure assertions: Stage 4 restores top execution-time row, renders single Antigravity-style Markdown body, removes 简洁/详细 toggle & raw quotes
  assert.match(stage4Html, /data-unified-stage="settled"/);
  assert.match(stage4Html, /class="lake-unified-timing-head"/);
  assert.match(stage4Html, /用时 10 秒/);
  assert.match(stage4Html, /class="ai-markdown assistant-prose lake-unified-markdown"/);
  assert.ok(stage4Html.indexOf('用时 10 秒') < stage4Html.indexOf('lake-unified-markdown'));
  assert.match(stage4Html, /Lake 汇总：目前无内存压力，数据库存在锁等待。/);
  assert.doesNotMatch(stage4Html, /<h3>核查结果<\/h3>|补充联合索引。|<table>/);
  assert.match(stage4Html, /class="ui-cac lake-cited-answer"/);
  assert.match(stage4Html, /data-frameless=""/);
  assert.match(stage4Html, /class="lake-unified-source-avatars chat-group-avatars"/);
  assert.doesNotMatch(stage4Html, /class="ui-cac__chips-row"/);
  assert.ok(stage4Html.indexOf('用时 10 秒') < stage4Html.indexOf('lake-unified-source-avatars'));
  assert.ok(stage4Html.indexOf('lake-unified-source-avatars') < stage4Html.indexOf('lake-unified-markdown'));
  assert.doesNotMatch(stage4Html, /lake-summary-switch|简洁|详细|ui-cac__chips-trailing|查看 2 位专员的执行过程|部分已暂停|lake-unified-archive|ui-cac__quote|复制原文依据/);
  const sourceChip = stage4Html.match(/<button[^>]*class="chat-group-avatar-chip"[^>]*>[\s\S]*?<\/button>/)?.[0];
  assert.ok(sourceChip?.includes('class="super-role-avatar"'));
  assert.match(sourceChip ?? '', /aria-expanded="false"/);
  assert.match(sourceChip ?? '', /aria-controls="[^"]+-preview"/);
  assert.doesNotMatch(stage4Html, /<style\b|class="lake-unified-card"|class="lake-concise-pending"|class="lake-unified-settled-bar"/);

  // The single specialist uses its own reply row before execution progress arrives.
  const singleHtml = renderToStaticMarkup(
    createElement(PilotSpecialistConversation, {
      rows: [makeRow('ops', '服务器运维排查专员', 'thinking')],
      onSpecialist() {},
      connected: true,
    }),
  );
  assert.match(singleHtml, /pilot-specialist-reply/);
  assert.doesNotMatch(singleHtml, /lake-unified-card/);

  // CitedAnswer animate=true on SSR still renders complete text without inline <style>, keeping data-animate=""
  // Also verifies defaultOpen preview renders embedded extra steps cleanly without orphan "任务步骤" header
  const citedAnimatedHtml = renderToStaticMarkup(
    createElement(CitedAnswer, {
      inlineStyles: false,
      frameless: true,
      hideHead: true,
      animate: true,
      defaultOpen: 'ops',
      segments: [
        {text: '主机可用内存为 2.09 GiB，无 swap 压力。', cite: ['ops']},
        {text: '数据库缓冲池命中率 99.2%。', cite: ['db'], paragraph: true},
      ],
      sources: [
        {
          id: 'ops',
          site: '服务器运维排查专员',
          title: '内存核查',
          date: 'Claude Code · 用时 1 分 32 秒 · 已暂停',
          quote: '可用内存为 2.09 GiB',
          extra: createElement('div', {className: 'lake-cited-steps'}, 'step-trail-body'),
        },
        {id: 'db', site: '数据库专员', title: '慢查询核查'},
      ],
    }),
  );
  assert.match(citedAnimatedHtml, /data-animate=""/);
  assert.match(citedAnimatedHtml, /主机可用内存为 2\.09 GiB/);
  assert.match(citedAnimatedHtml, /class="ui-cac__pv-extra"/);
  assert.match(citedAnimatedHtml, /class="lake-cited-steps"/);
  assert.doesNotMatch(citedAnimatedHtml, /任务步骤/);
  const citedPlain = citedAnimatedHtml.replace(/<[^>]*>/g, '');
  assert.match(citedPlain, /数据库缓冲池命中率 99\.2%/);
  assert.match(citedAnimatedHtml, /animation-delay:60ms/);
  assert.doesNotMatch(citedAnimatedHtml, /<style\b/);

  // External CSS & registration checks
  const cacCss = readFileSync(new URL('../src/components/ui/cited-answer-clean.css', import.meta.url), 'utf8');
  assert.match(cacCss, /\.ui-cac\[data-frameless\]/);
  assert.match(cacCss, /@keyframes\s+ui-cac-word/);
  assert.match(cacCss, /@keyframes\s+ui-cac-chip/);
  assert.match(cacCss, /@keyframes\s+ui-cac-card/);
  assert.match(cacCss, /\.ui-cac__caret/);
  const unifiedCss = readFileSync(new URL('../src/lakeUnifiedSpecialist.css', import.meta.url), 'utf8');
  assert.match(unifiedCss, /\.lake-unified-card/);
  assert.match(unifiedCss, /\.lake-unified-height-glide/);
  assert.match(unifiedCss, /\.lake-unified-row-avatar/);
  assert.match(unifiedCss, /\.ui-cac\.lake-cited-answer/);
  assert.match(unifiedCss, /\.lake-unified-fold/);
  const convStyles = readFileSync(new URL('../src/conversationStyles.ts', import.meta.url), 'utf8');
  assert.match(convStyles, /cited-answer-clean\.css/);
  assert.match(convStyles, /lakeUnifiedSpecialist\.css/);
});

test('one conversation scan serves multiple replies with independent resource scopes', () => {
  const primary: Resource = {
    id: '37ba131d-99aa-4000-b000-112233445566',
    projectId: 'proj-1',
    kind: 'ssh',
    name: '主机',
    description: '',
    status: 'available',
  };
  const secondary: Resource = {...primary, id: 'aaaa1111-0000-0000-0000-000000000000', name: '备机'};
  let historyReads = 0;
  const lookup = prepareResourceNicknameResolver([primary, secondary], [{
    id: 'observed', sessionId: 'pilot-1', role: 'assistant', createdAt: at(1),
    get text() {
      historyReads += 1;
      return 'observed-host（资源 37ba131d...）已检查。';
    },
  }]);
  const first = lookup({targetResourceIds: [primary.id]});
  const second = lookup({dispatchText: 'observed-host（备机）与 new-host（备机）已检查。'});
  const third = lookup({});
  assert.equal(historyReads, 1);
  assert.equal(first.fallbackResource, primary);
  assert.equal(second.fallbackResource, secondary);
  assert.equal(resolveResourceNicknamesText('observed-host', first), '主机');
  assert.equal(resolveResourceNicknamesText('observed-host', second), 'observed-host');
  assert.equal(resolveResourceNicknamesText('new-host', second), '备机');
  assert.equal(resolveResourceNicknamesText('new-host', third), 'new-host');
  assert.equal(resolveResourceNicknamesText('observed-host', third), '主机');
  assert.equal(third.pattern, first.pattern);
});

test('resourceDisplay maps raw hostnames and asset IDs to Lake resource nicknames cleanly and safely', () => {
  const jdy: Resource = {
    id: '37ba131d-99aa-4000-b000-112233445566',
    projectId: 'proj-1',
    kind: 'ssh',
    name: '京东云服务器',
    description: '',
    status: 'available',
    ssh: {host: 'jdy-4c8g-host', port: 22, username: 'root'},
  };
  const resolver = buildResourceNicknameResolver({
    resources: [jdy],
    dispatchText: '已安排专员对 京东云服务器 做只读复测。',
  });
  assert.equal(resolveResourceNicknamesText('确认 jdy-4c8g-host 资源与配置', resolver), '确认 京东云服务器 资源与配置');
  assert.equal(resolveResourceNicknamesText('目标 37ba131d 已就绪', resolver), '目标 京东云服务器 已就绪');

  // Session observation fallback when ssh.host is an IP instead of the VM hostname
  const ipHost: Resource = {...jdy, ssh: {host: '192.0.2.10', port: 22, username: 'root'}};
  const observedResolver = buildResourceNicknameResolver({
    resources: [ipHost],
    messages: [{
      id: 'm-1',
      sessionId: 'pilot-1',
      role: 'assistant',
      createdAt: at(1),
      text: '目标 jdy-4c8g-host（资源 37ba131d...）只读采集完成。',
    }],
  });
  assert.equal(resolveResourceNicknamesText('查找 jdy-4c8g-host 资源并确认连接配置', observedResolver), '查找 京东云服务器 资源并确认连接配置');
  assert.equal(resolveResourceNicknamesText('在项目资源中定位 jdy-4c8g-host（京东云服务器）', observedResolver), '在项目资源中定位 京东云服务器');
  assert.equal(resolveResourceNicknamesText('确认 jdy-4c8g-host 对应资源并读取系统概况（uptime、内存）', observedResolver), '确认 京东云服务器 对应资源并读取系统概况（uptime、内存）');

  // Multiple ambiguous resources with shared IP / no context never guess arbitrarily
  const r2: Resource = {...ipHost, id: 'aaaa1111-0000-0000-0000-000000000000', name: '备机'};
  const ambiguous = buildResourceNicknameResolver({resources: [ipHost, r2]});
  assert.equal(resolveResourceNicknamesText('确认 jdy-4c8g-host 资源与 192.0.2.10', ambiguous), '确认 jdy-4c8g-host 资源与 192.0.2.10');

  // Verify LakeUnifiedSpecialistReply renders resource nickname instead of raw jdy-4c8g-host in embedded turn
  const opsRow = makeRow('ops', '服务器运维排查专员', 'tool');
  const dbRow = makeRow('linux', 'linux专家', 'tool');
  const snapOps: SessionSnapshot = {
    session: {id: 'sw-ops', projectId: 'proj-1'},
    messages: [],
    resources: [jdy],
    actions: [],
    cursor: 1,
    superagent: {roleId: 'role-ops', task: opsRow.worker.task},
    ai: {
      session: 'sw-ops',
      status: 'running',
      rootTurnId: 'root-ops',
      turnStartedAt: at(0),
      totalCards: 0,
      cardsOffset: 0,
      cards: [],
      specialistSteps: {
        taskId: 'goal-ops',
        rootTurnId: 'root-ops',
        source: 'checklist',
        steps: [{id: 's1', title: '确认 jdy-4c8g-host 资源与配置', status: 'in_progress'}],
      },
    },
  };
  const embeddedHtml = renderToStaticMarkup(
    createElement(LakeUnifiedSpecialistReply, {
      rows: [opsRow, dbRow],
      embeddedInLakeReply: true,
      resources: [jdy],
      sessionId: 'pilot-1',
      connected: true,
      workerSnapshots: new Map([['sw-ops', snapOps]]),
    }),
  );
  const plain = embeddedHtml.replace(/<[^>]*>/g, '');
  assert.match(embeddedHtml, /data-embedded=""/);
  assert.doesNotMatch(embeddedHtml, /Pilot 联合专员/);
  assert.match(plain, /确认 京东云服务器 资源与配置/);
  assert.doesNotMatch(plain, /jdy-4c8g-host/);

  // Adjacent hits for the same resource collapse to one chip instead of duplicating "[京东云服务器] [京东云服务器]"
  assert.equal(
    resolveResourceNicknamesText('定位 京东云服务器 jdy-4c8g-host 资源并获取配置版本', resolver),
    '定位 京东云服务器 资源并获取配置版本',
  );
  assert.equal(
    resolveResourceNicknamesText('核对 京东云服务器 / jdy-4c8g-host 端口状态', resolver),
    '核对 京东云服务器 端口状态',
  );
});

test('parallel conclusions show one link for adjacent aliases while distinct resources keep their own links', () => {
  const primary: Resource = {
    id: 'primary-test-host',
    projectId: 'proj-1',
    kind: 'ssh',
    name: '测试服务器',
    description: '',
    status: 'available',
    ssh: {host: 'primary.example.test', port: 22, username: 'operator'},
  };
  const secondary: Resource = {...primary, id: 'secondary-test-host', ssh: {...primary.ssh!, host: 'secondary.example.test'}};
  const reports = [makeRow('one', '巡检专员'), makeRow('two', '核验专员')].map((row, index): Message => ({
    id: `report-${index}`,
    sessionId: 'pilot-1',
    role: 'assistant',
    author: row.author,
    createdAt: at(index + 1),
    text: '已核对采样。',
  }));
  const render = (resources: Resource[], jointSummaryText: string) => renderToStaticMarkup(
    createElement(ObjectReferencesProvider, {
      resources,
      children: createElement(LakeUnifiedSpecialistReply, {
        rows: [],
        savedReports: reports,
        resources,
        jointSummaryText,
        sessionId: 'pilot-1',
        connected: false,
      }),
    }),
  );
  const ids = (html: string) => [...html.matchAll(/data-object-id="resource:([^"]+)"/g)].map(match => match[1]);
  const settled = render([primary], '两份复测结果一致，测试服务器 `primary.example.test` 的本轮采样正常。');
  assert.deepEqual(ids(settled), [primary.id]);
  assert.doesNotMatch(settled, /primary\.example\.test/);
  assert.match(settled, /的本轮采样正常/);
  assert.deepEqual(ids(render([primary, secondary], '检查 `primary.example.test` 和 `secondary.example.test`。')), [primary.id, secondary.id]);

  const resolver = buildResourceNicknameResolver({resources: [primary]});
  assert.equal(resolveResourceNicknamesText('检查 测试服务器（`primary.example.test`）状态。', resolver), '检查 测试服务器状态。');
  assert.equal(resolveResourceNicknamesText('检查 测试服务器 /`primary.example.test` 状态。', resolver), '检查 测试服务器 状态。');
  assert.equal(resolveResourceNicknamesText('`primary.example.test` 测试服务器已就绪。', resolver), '`测试服务器`已就绪。');
  assert.equal(resolveResourceNicknamesText('测试服务器正在采样。\n\n测试服务器已结束。', resolver), '测试服务器正在采样。\n\n测试服务器已结束。');
  assert.equal(resolveResourceNicknamesText('测试服务器\n\n测试服务器', resolver), '测试服务器\n\n测试服务器');
});

test('unified model merges multi-specialist concise findings into one answer and settles Box 1 out of main view', () => {
  const opsRow = makeRow('ops', '服务器运维排查专员', 'tool');
  const linuxRow = makeRow('linux', 'linux专家', 'tool');

  const model = buildUnifiedCitedReport([
    {
      id: 'ops',
      workerId: 'w-ops',
      name: '服务器运维排查专员',
      durationMs: 12000,
      text: '这次检查还没完成，已暂停。\n\n可用内存 2.09 GiB。\n\n| 指标 | 值 |\n| --- | --- |\n| swap | 0 |\n\n结论：这一轮实测 MemAvailable 在 2.0987-2.1420 GiB，无内存压力。',
    },
    {
      id: 'linux',
      workerId: 'w-linux',
      name: 'linux专家',
      durationMs: 15000,
      text: '这次检查还没完成，已暂停。\n\n71 秒窗口无 OOM。\n\n| 指标 | 值 |\n| --- | --- |\n| oom | 0 |\n\n结论：本次 71 秒窗口内没有新增 OOM。',
    },
  ]);

  assert.equal(model.anyPaused, true);
  assert.equal(model.sources[0]?.date, undefined);
  assert.equal(model.sources[1]?.date, undefined);
  assert.doesNotMatch(model.sources[0]?.date ?? '', /用时|已暂停/);
  assert.equal(model.conciseSegments[0]?.lead, undefined);
  assert.equal(model.conciseSegments[1]?.lead, undefined);
  assert.equal(model.conciseSegments[0]?.paragraph, false);
  assert.equal(model.conciseSegments[1]?.paragraph, false);
  assert.doesNotMatch(model.conciseSegments[0]!.text, /这次检查还没完成|结论：|\n\n/);
  assert.doesNotMatch(model.conciseSegments[1]!.text, /这次检查还没完成|结论：|\n\n/);
  assert.ok(model.conciseSegments[0]!.text.includes('2.0987-2.1420 GiB'));
  assert.ok(model.detailedSegments[0]!.lead?.startsWith('1. 服务器运维排查专员'));
  assert.ok(model.detailedSegments[1]!.lead?.startsWith('2. linux专家'));

  // Stage 2 expandable row renders a rotating chevron cue
  const snapOps: SessionSnapshot = {
    session: {id: 'sw-ops', projectId: 'proj-1'},
    messages: [],
    resources: [],
    actions: [],
    cursor: 1,
    superagent: {roleId: 'role-ops', task: opsRow.worker.task},
    ai: {
      session: 'sw-ops',
      status: 'running',
      rootTurnId: 'root-ops',
      turnStartedAt: at(0),
      totalCards: 0,
      cardsOffset: 0,
      cards: [],
      specialistSteps: {
        taskId: 'goal-ops',
        rootTurnId: 'root-ops',
        source: 'checklist',
        steps: [{id: 's1', title: '确认资源配置', status: 'in_progress'}],
      },
    },
  };
  const stage2Html = renderToStaticMarkup(
    createElement(LakeUnifiedSpecialistReply, {
      rows: [opsRow, linuxRow],
      sessionId: 'pilot-1',
      connected: true,
      workerSnapshots: new Map([['sw-ops', snapOps]]),
    }),
  );
  assert.match(stage2Html, /class="[^"]*lake-unified-row-chevron/);

  // Stage 4 places only specialist chips on the bottom row (no concise/detailed toggle, no Box 1 duration/paused text) and puts duration row at the top
  const rOps: Message = {
    id: 'rep-ops',
    sessionId: 'pilot-1',
    role: 'assistant',
    createdAt: at(10),
    replyToMessageId: 'u-1',
    text: '这次检查还没完成，已暂停。\n\n可用内存 2.09 GiB。\n\n| 维度 | 值 |\n| --- | --- |\n| swap | 0 |\n\n结论：主机无内存压力。',
    author: {...opsRow.author, taskId: 'shared-task', rootTurnId: 'root-ops', durationMs: 8000},
  };
  const rLinux: Message = {
    id: 'rep-linux',
    sessionId: 'pilot-1',
    role: 'assistant',
    createdAt: at(12),
    replyToMessageId: 'u-1',
    text: '这次检查还没完成，已暂停。\n\n采样窗口正常。\n\n| 维度 | 值 |\n| --- | --- |\n| oom | 0 |\n\n结论：无新增 OOM。',
    author: {...linuxRow.author, taskId: 'shared-task', rootTurnId: 'root-linux', durationMs: 10000},
  };
  const stage4EmbeddedHtml = renderToStaticMarkup(
    createElement(LakeUnifiedSpecialistReply, {
      rows: [],
      savedReports: [rOps, rLinux],
      embeddedInLakeReply: true,
      sessionId: 'pilot-1',
      connected: true,
    }),
  );
  assert.doesNotMatch(stage4EmbeddedHtml, /class="lake-unified-settled-bar"|部分已暂停|查看 2 位专员的执行过程|2 位专员 ·|lake-summary-switch|简洁|详细|ui-cac__quote/);
  assert.match(stage4EmbeddedHtml, /class="lake-unified-timing-head"[\s\S]*用时 10 秒/);
  assert.match(stage4EmbeddedHtml, /class="lake-unified-source-avatars chat-group-avatars"/);
  assert.doesNotMatch(stage4EmbeddedHtml, /2 份专员报告/);

  // Paused multi-specialist workspace turn with earlier failed route_work + succeeded route_work retires Box 1 ("已安排..." and "用时 30 秒")
  const pausedOpsWorker: SuperWorker = {
    ...opsRow.worker,
    sessionId: 'sw-ops',
    task: {...opsRow.worker.task, taskId: 'shared-task', state: 'paused'},
    pilotReport: {messageId: rOps.id, executionSettled: true},
  };
  const pausedLinuxWorker: SuperWorker = {
    ...linuxRow.worker,
    sessionId: 'sw-linux',
    task: {...linuxRow.worker.task, taskId: 'shared-task', state: 'paused'},
    pilotReport: {messageId: rLinux.id, executionSettled: true},
  };
  const pausedTranscriptSnapshot: SessionSnapshot = {
    session: {id: 'pilot-1', projectId: 'proj-1', workspaceRole: 'group'},
    messages: [
      {id: 'u-1', sessionId: 'pilot-1', role: 'user', text: '再试试', createdAt: at(0)},
      {
        id: 'fwd-ops',
        sessionId: 'pilot-1',
        role: 'assistant',
        text: '',
        createdAt: at(3),
        dispatch: {
          id: 'rcpt-1',
          sourceMessageId: 'u-1',
          workerId: 'w-ops',
          roleId: 'role-ops',
          sessionId: 'sw-ops',
          taskId: 'shared-task',
          roleName: '服务器运维排查专员',
          channelSessionId: 'ch-ops',
          instruction: '复测内存',
          action: 'create',
        },
      },
      {
        id: 'fwd-linux',
        sessionId: 'pilot-1',
        role: 'assistant',
        text: '',
        createdAt: at(3),
        dispatch: {
          id: 'rcpt-1',
          sourceMessageId: 'u-1',
          workerId: 'w-linux',
          roleId: 'role-linux',
          sessionId: 'sw-linux',
          taskId: 'shared-task',
          roleName: 'linux专家',
          channelSessionId: 'ch-linux',
          instruction: '复测OOM',
          action: 'create',
        },
      },
      {id: 'ack-msg', sessionId: 'pilot-1', role: 'assistant', text: '已安排两位专员再做一轮只读复测。', createdAt: at(4), replyToMessageId: 'u-1'},
      rOps,
      rLinux,
    ],
    resources: [],
    actions: [],
    replyTimings: [{messageId: 'u-1', startedAt: at(0), finishedAt: at(30), status: 'completed'}],
    ai: {
      session: 'pilot-1',
      status: 'completed',
      rootTurnId: 'turn-root',
      sourceMessageIds: ['u-1'],
      totalCards: 3,
      cardsOffset: 0,
      cards: [
        {
          id: 'route-failed-1',
          type: 'operation',
          title: 'route_work',
          status: 'failed',
          at: at(1),
          data: {root_turn_id: 'turn-root'},
          content: 'Predecessor task not found',
        },
        {
          id: 'route-1',
          type: 'operation',
          title: 'route_work',
          status: 'completed',
          at: at(2),
          data: {root_turn_id: 'turn-root', arguments: {event_id: 'ev-1', part_key: 'mem', action: 'create'}},
          content: JSON.stringify({
            id: 'rcpt-1',
            eventId: 'ev-1',
            partKey: 'mem',
            taskId: 'shared-task',
            action: 'create',
            assignments: [
              {workerId: 'w-ops', roleId: 'role-ops', sessionId: 'sw-ops', dispatch: {state: 'queued'}},
              {workerId: 'w-linux', roleId: 'role-linux', sessionId: 'sw-linux', dispatch: {state: 'queued'}},
            ],
          }),
        },
        {
          id: 'ack-card',
          type: 'message',
          status: 'completed',
          at: at(4),
          data: {root_turn_id: 'turn-root'},
          content: '已安排两位专员再做一轮只读复测。',
        },
      ],
    },
  };
  const pausedHtml = renderToStaticMarkup(
    createElement(AITranscript, {
      snapshot: pausedTranscriptSnapshot,
      pilotWorkspace: {
        active: true,
        project: {projectId: 'proj-1', routerSessionId: 'pilot-1', version: 1},
        workers: [pausedOpsWorker, pausedLinuxWorker],
        channels: [],
      },
      assistantIdentity: {name: 'Lake', pilot: true},
    }),
  );
  const pausedMainView = visibleConversationMarkup(pausedHtml);
  assert.doesNotMatch(pausedMainView, /已安排两位专员再做一轮只读复测。/);
  assert.doesNotMatch(pausedMainView, /用时 30 秒/);
  assert.doesNotMatch(pausedMainView, /2 位专员 ·|部分已暂停|查看 2 位专员的执行过程|lake-summary-switch/);
  assert.match(pausedMainView, /class="lake-unified-timing-head"[\s\S]*用时 10 秒/);
  const timingDisclosure = pausedMainView.match(/<button[^>]*class="(?:turn-duration-disclosure|user-message-dispatch)"[^>]*aria-controls="([^"]+)"/);
  assert.ok(timingDisclosure?.[1] && pausedHtml.includes(`id="${timingDisclosure[1]}" class="turn-execution-details"`));
  assert.doesNotMatch(pausedMainView, /主机无内存压力。|无新增 OOM。/);
  assert.ok(pausedHtml.includes('已安排两位专员再做一轮只读复测。'));

  // Non-group workspace turn puts clickable disclosure directly on the opening timing header
  const routerPausedHtml = renderToStaticMarkup(
    createElement(AITranscript, {
      snapshot: {...pausedTranscriptSnapshot, session: {...pausedTranscriptSnapshot.session, workspaceRole: 'router'}},
      pilotWorkspace: {
        active: true,
        project: {projectId: 'proj-1', routerSessionId: 'pilot-1', version: 1},
        workers: [pausedOpsWorker, pausedLinuxWorker],
        channels: [],
      },
      assistantIdentity: {name: 'Lake', pilot: true},
    }),
  );
  const routerMainView = visibleConversationMarkup(routerPausedHtml);
  const routerDisclosure = routerMainView.match(/<div class="lake-unified-timing-head">[\s\S]*?<button[^>]*class="turn-duration-disclosure"[^>]*aria-controls="([^"]+)"/);
  assert.ok(routerDisclosure?.[1] && routerPausedHtml.includes(`id="${routerDisclosure[1]}" class="turn-execution-details"`));

  // Settled AITranscript turn retires Box 1 ("已安排...") and "用时 30 秒" out of main view while preserving audit details
  const settledTranscriptSnapshot: SessionSnapshot = {
    session: {id: 'pilot-1', projectId: 'proj-1', workspaceRole: 'group'},
    messages: [
      {id: 'u-1', sessionId: 'pilot-1', role: 'user', text: '再试试', createdAt: at(0)},
      {id: 'ack-msg', sessionId: 'pilot-1', role: 'assistant', text: '已安排两位专员再做一轮只读复测。', createdAt: at(4), replyToMessageId: 'u-1'},
      rOps,
      rLinux,
    ],
    resources: [],
    actions: [],
    replyTimings: [{messageId: 'u-1', startedAt: at(0), finishedAt: at(30), status: 'completed'}],
    ai: {
      session: 'pilot-1',
      status: 'completed',
      rootTurnId: 'turn-root',
      sourceMessageIds: ['u-1'],
      totalCards: 2,
      cardsOffset: 0,
      cards: [
        {
          id: 'route-1',
          type: 'operation',
          title: 'route_work',
          status: 'completed',
          at: at(2),
          data: {root_turn_id: 'turn-root', arguments: {event_id: 'ev-1', part_key: 'mem', action: 'create'}},
          content: JSON.stringify({
            id: 'rcpt-1',
            eventId: 'ev-1',
            partKey: 'mem',
            taskId: 'shared-task',
            action: 'create',
            assignments: [
              {workerId: 'w-ops', roleId: 'role-ops', sessionId: 'sw-ops', dispatch: {state: 'queued'}},
              {workerId: 'w-linux', roleId: 'role-linux', sessionId: 'sw-linux', dispatch: {state: 'queued'}},
            ],
          }),
        },
        {
          id: 'ack-card',
          type: 'message',
          status: 'completed',
          at: at(4),
          data: {root_turn_id: 'turn-root'},
          content: '已安排两位专员再做一轮只读复测。',
        },
      ],
    },
  };
  const transcriptHtml = renderToStaticMarkup(
    createElement(AITranscript, {
      snapshot: settledTranscriptSnapshot,
      assistantIdentity: {name: 'Lake', pilot: true},
    }),
  );
  const mainView = visibleConversationMarkup(transcriptHtml);
  assert.doesNotMatch(mainView, /已安排两位专员再做一轮只读复测。/);
  assert.doesNotMatch(mainView, /用时 30 秒/);
  assert.doesNotMatch(mainView, /主机无内存压力。|无新增 OOM。/);
  assert.match(mainView, /class="lake-unified-source-avatars chat-group-avatars"/);
  assert.ok(transcriptHtml.includes('已安排两位专员再做一轮只读复测。'));

  // Check CSS animations, Antigravity Markdown typography, top timing header, and clean flush preview step styling
  const unifiedCss = readFileSync(new URL('../src/lakeUnifiedSpecialist.css', import.meta.url), 'utf8');
  assert.match(unifiedCss, /\.lake-unified-row-chevron/);
  assert.match(unifiedCss, /\.lake-unified-timing-head/);
  assert.match(unifiedCss, /\.lake-unified-markdown\s+h3/);
  assert.match(unifiedCss, /\.lake-unified-fold__clip > \*/);
  assert.match(unifiedCss, /\.lake-cited-steps \.ui-atrc\.lake-agent-trail[\s\S]*box-shadow:\s*none/);
  assert.doesNotMatch(unifiedCss, /\.lake-unified-settled-bar|\.lake-unified-paused-tag|\.lake-unified-archive|lake-summary-switch/);
  const tsxSrc = readFileSync(new URL('../src/LakeUnifiedSpecialistReply.tsx', import.meta.url), 'utf8');
  assert.match(tsxSrc, /data-animating=\{animating\?'true':undefined\}/);
  assert.match(tsxSrc, /lake-unified-fold\[data-animating="true"\]/);
  assert.doesNotMatch(tsxSrc, /lake-unified-archive|部分已暂停|SpecialistSummarySwitch/);
});

test('parallel report delivery keeps the progress slot until the saved Lake conclusion and numbers the same sources after reopening', () => {
  const rows = [
    makeRow('ops', '服务器运维专员', 'tool', 'paused'),
    makeRow('linux', 'Linux 专家', 'tool', 'paused'),
  ];
  const participants = rows.map(({worker})=>({
    workerId:worker.id,roleId:worker.roleId,roleName:worker.roleName,sessionId:worker.sessionId,
    state:'paused' as const,contributed:false,
  }));
  const reports:Message[] = rows.map(({author,worker},index)=>({
    id:`report-${worker.id}`,sessionId:'pilot-1',role:'assistant',replyToMessageId:'u-1',
    text:`这次检查还没完成，已暂停。\n\n专员原文 ${index+1}`,createdAt:at(10-index),
    author:{...author,taskId:'shared-task',rootTurnId:worker.task.originRootTurnId},
    ...(index===1&&{specialistSteps:{
      taskId:worker.task.executionGoalId!,rootTurnId:worker.task.originRootTurnId,source:'checklist',
      steps:Array.from({length:4},(_,step)=>({id:`step-${step}`,title:`采样 ${step+1}`,status:'completed'})),
    }}),
  }));
  const workers=rows.map(({worker},index)=>({
    ...worker,task:{...worker.task,taskId:'shared-task',
      collaboration:{state:'paused' as const,acceptanceState:'not_evaluated' as const,participants}},
    pilotReport:{messageId:reports[index]!.id,executionSettled:true},
  }));
  const user:Message={id:'u-1',sessionId:'pilot-1',role:'user',createdAt:at(0),text:'再试试多人'};
  const ack:Message={id:'ack',sessionId:'pilot-1',role:'assistant',createdAt:at(2),replyToMessageId:user.id,text:'已派发两位专员。'};
  const round:SpecialistConversation={
    id:'joint-round',kind:'task-summary',state:'queued',projectId:'proj-1',sessionId:'pilot-1',
    sourceMessageId:user.id,title:'并行复测',createdAt:at(11),deadlineAt:at(120),members:[],
    summary:{id:'summary',taskId:'shared-task'},summaryRequested:true,
  };
  const summary:Message={
    ...ack,id:'summary',createdAt:at(20),text:'Lake 汇总：两路采样均无新增 OOM。',
    jointReport:{taskId:'shared-task',reportId:'joint-report',kind:'summary'},
  };
  const render=(messages:Message[],visibleWorkers:SuperWorker[],rounds:SpecialistConversation[]=[])=>visibleConversationMarkup(
    renderToStaticMarkup(createElement(AITranscript,{
      snapshot:{session:{id:'pilot-1',projectId:'proj-1',workspaceRole:'group'},messages,resources:[],actions:[]},
      assistantIdentity:{name:'Lake',pilot:true},
      pilotWorkspace:{active:true,project:{projectId:'proj-1',routerSessionId:'pilot-1',version:1},workers:visibleWorkers,conversations:rounds},
    })),
  );
  const messages=[user,ack,...reports];
  const beforeRound=render(messages,workers);
  assert.match(beforeRound,/data-unified-stage="synthesizing"/);
  assert.match(beforeRound,/已派发两位专员。/);
  assert.match(beforeRound,/2\/2 份报告/);
  assert.equal([...beforeRound.matchAll(/class="lake-unified-specialist-row"[^>]*data-state="incomplete"/g)].length,2);
  assert.doesNotMatch(beforeRound,/5\/4|专员原文|核查完成|已完成/);

  const duringReconnect=render(messages,[],[round]);
  assert.match(duringReconnect,/data-unified-stage="synthesizing"/);
  assert.doesNotMatch(duringReconnect,/专员原文/);
  const summarizing={...round,state:'summarizing' as const,summary:{...round.summary!,preview:{seq:1,text:'未保存的汇总片段'}}};
  assert.doesNotMatch(render(messages,workers,[summarizing]),/未保存的汇总片段/);
  const completedRound={...round,state:'completed' as const,summaryMessageId:summary.id};
  assert.match(render(messages,workers,[completedRound]),/data-unified-stage="synthesizing"/);

  const settledLive=render([...messages,summary],workers,[summarizing]);
  const reopened=render([user,ack,reports[1]!,reports[0]!,summary],[]);
  const chipNames=(html:string)=>[...html.matchAll(/class="chat-group-avatar-chip"[^>]*aria-label="([^"]+)"/g)].map(match=>match[1]);
  assert.equal(chipNames(settledLive).length,2);
  assert.deepEqual(chipNames(settledLive),chipNames(reopened));
  for(const html of [settledLive,reopened]){
    assert.match(html,/data-unified-stage="settled"/);
    assert.match(html,/Lake 汇总：两路采样均无新增 OOM。/);
    assert.doesNotMatch(html,/专员原文|未保存的汇总片段|class="lake-concise-pending"/);
  }
});
