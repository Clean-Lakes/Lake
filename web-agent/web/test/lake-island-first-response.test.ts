import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {AIQuestionRequest,SessionEvent,SpecialistQuestion,SuperWorker,SuperWorkspace,WorkSession} from '../../shared/contracts';
import type {PilotParticipant, SuperPilotActivity} from '../src/superPilotActivity';
import {deriveLakeIslandPresentation,resolveIslandQuestionTarget} from '../src/lakeIslandStage';
import {LakeIslandCompactLive, LakeIslandDrawer} from '../src/LakeIslandDrawer';
import {PilotActiveSpecialists} from '../src/PilotActiveSpecialists';
import {applyWorkerEventToWorkspace} from '../src/pilotWorkspaceSync';
import {defaultGroupOrWorkspaceSession} from '../src/sidebarState';

const standbyRoster: PilotParticipant[] = [
  {key: 'release', roleId: 'release', name: '发布专员', detail: '', moving: false},
  {key: 'ops', roleId: 'ops', name: '运维专员', detail: '', moving: false},
];

test('deriveLakeIslandPresentation transitions cleanly across idle, intake, working, waiting, summarizing, and non-pilot sessions', () => {
  const nonPilot = deriveLakeIslandPresentation({
    selectedSuperPilot: false,
    pilotHeaderActivity: null,
    avatarState: 'running',
    fallbackMotion: 'working',
    sessionStatus: 'investigating',
    participants: standbyRoster,
    hasSpecialists: true,
  });
  assert.deepEqual(nonPilot, {
    stage: 'idle',
    dropletLeading: false,
    dropletMotion: 'working',
    rosterMode: 'idle',
  });

  const idle = deriveLakeIslandPresentation({
    selectedSuperPilot: true,
    pilotHeaderActivity: null,
    avatarState: 'idle',
    fallbackMotion: 'idle',
    sessionStatus: 'completed',
    participants: standbyRoster,
    hasSpecialists: true,
  });
  assert.deepEqual(idle, {
    stage: 'idle',
    dropletLeading: false,
    dropletMotion: 'idle',
    rosterMode: 'idle',
  });

  const intakeWithSpecialists = deriveLakeIslandPresentation({
    selectedSuperPilot: true,
    pilotHeaderActivity: null,
    avatarState: 'running',
    fallbackMotion: 'working',
    sessionStatus: 'investigating',
    participants: standbyRoster,
    hasSpecialists: true,
  });
  assert.deepEqual(intakeWithSpecialists, {
    stage: 'intake',
    dropletLeading: true,
    dropletMotion: 'working',
    compactSummary: '正在分派…',
    rosterMode: 'intake',
  });

  const intakeSolo = deriveLakeIslandPresentation({
    selectedSuperPilot: true,
    pilotHeaderActivity: null,
    avatarState: 'running',
    fallbackMotion: 'working',
    sessionStatus: 'investigating',
    participants: [],
    hasSpecialists: false,
  });
  assert.deepEqual(intakeSolo, {
    stage: 'intake',
    dropletLeading: true,
    dropletMotion: 'working',
    compactSummary: '正在处理…',
    rosterMode: 'idle',
  });

  const activeParticipants: PilotParticipant[] = [
    {key: 'release', roleId: 'release', name: '发布专员', detail: '正在查询今天的发布单', phase: 'tool', moving: true},
    {key: 'ops', roleId: 'ops', name: '运维专员', detail: '', moving: false},
  ];
  const workingActivity: SuperPilotActivity = {
    status: 'investigating',
    label: '发布专员：正在查询今天的发布单',
    phase: 'tool',
    animated: true,
    motion: 'working',
    workerCount: 1,
    participants: activeParticipants,
  };
  const working = deriveLakeIslandPresentation({
    selectedSuperPilot: true,
    pilotHeaderActivity: workingActivity,
    avatarState: 'running',
    fallbackMotion: 'working',
    sessionStatus: 'investigating',
    participants: activeParticipants,
    hasSpecialists: true,
  });
  assert.deepEqual(working, {
    stage: 'working',
    dropletLeading: false,
    dropletMotion: 'still',
    compactSummary: '发布专员 · 正在查询今天的发布单',
    rosterMode: 'focus',
  });

  const prepParticipants: PilotParticipant[] = [
    {key: 'release', roleId: 'release', name: '发布专员', detail: '准备处理', phase: 'thinking', moving: true},
  ];
  const prepWorking = deriveLakeIslandPresentation({
    selectedSuperPilot: true,
    pilotHeaderActivity: {...workingActivity, participants: prepParticipants},
    avatarState: 'running',
    fallbackMotion: 'working',
    sessionStatus: 'investigating',
    participants: prepParticipants,
    hasSpecialists: true,
  });
  assert.equal(prepWorking.compactSummary, '发布专员 · 处理中');

  const approvalParticipants: PilotParticipant[] = [
    {key: 'release', roleId: 'release', name: '发布专员', detail: '等待确认发布单', phase: 'waiting_approval', moving: false, approvalWorkerId: 'w1'},
    {key: 'ops', roleId: 'ops', name: '运维专员', detail: '', moving: false},
  ];
  const waitingApproval = deriveLakeIslandPresentation({
    selectedSuperPilot: true,
    pilotHeaderActivity: {...workingActivity, status: 'waiting_approval', phase: 'waiting_approval', animated: false, motion: 'still', participants: approvalParticipants},
    avatarState: 'waiting',
    fallbackMotion: 'still',
    sessionStatus: 'waiting_approval',
    participants: approvalParticipants,
    hasSpecialists: true,
  });
  assert.deepEqual(waitingApproval, {
    stage: 'waiting',
    dropletLeading: false,
    dropletMotion: 'still',
    compactSummary: '发布专员 · 待确认',
    rosterMode: 'focus',
  });

  const inputParticipants: PilotParticipant[] = [
    {key: 'release', roleId: 'release', name: '发布专员', detail: '等待你补充信息', phase: 'waiting_input', moving: false},
  ];
  const waitingInput = deriveLakeIslandPresentation({
    selectedSuperPilot: true,
    pilotHeaderActivity: {...workingActivity, status: 'waiting_approval', phase: 'waiting_input', animated: false, motion: 'still', participants: inputParticipants},
    avatarState: 'waiting',
    fallbackMotion: 'still',
    sessionStatus: 'waiting_approval',
    participants: inputParticipants,
    hasSpecialists: true,
  });
  assert.equal(waitingInput.compactSummary, '发布专员 · 等待补充');

  const summarizing = deriveLakeIslandPresentation({
    selectedSuperPilot: true,
    pilotHeaderActivity: {...workingActivity, phase: 'summarizing', label: 'Pilot 正在汇总专员报告'},
    avatarState: 'running',
    fallbackMotion: 'working',
    sessionStatus: 'investigating',
    participants: standbyRoster,
    hasSpecialists: true,
  });
  assert.deepEqual(summarizing, {
    stage: 'summarizing',
    dropletLeading: true,
    dropletMotion: 'working',
    compactSummary: '汇总结果…',
    rosterMode: 'idle',
  });

  const choose = deriveLakeIslandPresentation({
    selectedSuperPilot: true,
    pilotHeaderActivity: workingActivity,
    avatarState: 'running',
    fallbackMotion: 'still',
    sessionStatus: 'waiting_approval',
    participants: activeParticipants,
    hasSpecialists: true,
    hasPendingQuestion: true,
    questionAuthorName: '发布专员',
  });
  assert.deepEqual(choose, {
    stage: 'choose',
    dropletLeading: false,
    dropletMotion: 'still',
    compactSummary: '发布专员 · 待你选择',
    rosterMode: 'focus',
  });

  const specialistReq: AIQuestionRequest = {
    id: 'q-spec',
    questions: [{id: 'q1', title: '怎么继续检查？', options: [{label: '走跳板机', recommended: true}, {label: '查安全组'}]}],
  };
  const sessionReq: AIQuestionRequest = {
    id: 'q-sess',
    questions: [{id: 'q2', title: '确认目标'}],
  };
  const specQ: SpecialistQuestion = {
    author: {kind: 'specialist', name: '发布专员', roleId: 'release', workerId: 'w1', sessionId: 's-spec'},
    taskTitle: '排查 GOS',
    request: specialistReq,
  };
  assert.equal(resolveIslandQuestionTarget({
    selectedSuperPilot: true,
    specialistQuestions: [specQ],
    sessionId: 's-pilot',
    sessionQuestion: sessionReq,
  })?.key, 's-spec:q-spec');
  assert.equal(resolveIslandQuestionTarget({
    selectedSuperPilot: true,
    specialistQuestions: [],
    sessionId: 's-pilot',
    sessionQuestion: sessionReq,
  })?.key, 's-pilot:q-sess');
  assert.equal(resolveIslandQuestionTarget({
    selectedSuperPilot: false,
    specialistQuestions: [specQ],
    sessionId: 's-pilot',
    sessionQuestion: undefined,
  }), undefined);
});

test('LakeIslandCompactLive renders stage-aware copy, spinner, shield, and preserves legacy dots markup', () => {
  const intakeHtml = renderToStaticMarkup(createElement(LakeIslandCompactLive, {
    active: true,
    resetKey: 's1',
    label: '处理中',
    stage: 'intake',
    summary: '正在分派…',
  }));
  assert.match(intakeHtml, /data-stage="intake"/);
  assert.match(intakeHtml, /class="lake-island-compact-divider"/);
  assert.match(intakeHtml, /class="lake-island-compact-text" data-shimmer="true">正在分派…</);
  assert.match(intakeHtml, /class="lake-island-elapsed">00:00</);
  assert.match(intakeHtml, /class="lake-island-spinner"/);

  const workingHtml = renderToStaticMarkup(createElement(LakeIslandCompactLive, {
    active: true,
    resetKey: 's1',
    label: '发布专员：正在查询今天的发布单',
    stage: 'working',
    summary: '发布专员 · 正在查询今天的发布单',
  }));
  assert.match(workingHtml, /data-stage="working"/);
  assert.match(workingHtml, /data-shimmer="true">发布专员 · 正在查询今天的发布单</);
  assert.doesNotMatch(workingHtml, /class="lake-island-elapsed"/);
  assert.match(workingHtml, /class="lake-island-spinner"/);

  const waitingHtml = renderToStaticMarkup(createElement(LakeIslandCompactLive, {
    active: false,
    resetKey: 's1',
    label: '等待确认',
    stage: 'waiting',
    summary: '发布专员 · 待确认',
  }));
  assert.match(waitingHtml, /data-stage="waiting"/);
  assert.doesNotMatch(waitingHtml, /data-shimmer="true"/);
  assert.doesNotMatch(waitingHtml, /lake-island-spinner/);
  assert.match(waitingHtml, /class="lake-island-compact-mark" data-stage="waiting"/);

  const chooseHtml = renderToStaticMarkup(createElement(LakeIslandCompactLive, {
    active: false,
    resetKey: 's1',
    label: '待你选择',
    stage: 'choose',
    summary: '发布专员 · 待你选择',
  }));
  assert.match(chooseHtml, /data-stage="choose"/);
  assert.match(chooseHtml, /class="lake-island-compact-mask"/);
  assert.match(chooseHtml, /class="lake-island-choose-dot"/);
  assert.doesNotMatch(chooseHtml, /data-shimmer="true"|lake-island-spinner/);

  const summaryHtml = renderToStaticMarkup(createElement(LakeIslandCompactLive, {
    active: true,
    resetKey: 's1',
    label: 'Pilot 正在汇总专员报告',
    stage: 'summarizing',
    summary: '汇总结果…',
  }));
  assert.match(summaryHtml, /data-stage="summarizing"/);
  assert.match(summaryHtml, />汇总结果…</);
  assert.match(summaryHtml, /class="lake-island-spinner"/);
});

test('LakeIslandDrawer and PilotActiveSpecialists reflect intake, handoff, standby, waiting, and summarizing states', () => {
  const intakeDrawer = renderToStaticMarkup(createElement(LakeIslandDrawer, {
    title: '发布工作群',
    statusLabel: '处理中',
    elapsedLabel: '00:02',
    stage: 'intake',
    pilot: true,
    running: true,
    stoppable: true,
    participants: standbyRoster,
    onStop() {},
    onClose() {},
  }));
  assert.match(intakeDrawer, /data-lake-island-stage="intake"/);
  assert.match(intakeDrawer, /Lake 正在理解需求并分派/);
  assert.match(intakeDrawer, /已耗时 00:02/);
  assert.match(intakeDrawer, /data-role="coordinator"[^>]*data-motion="working"/);
  assert.match(intakeDrawer, /停止全部任务/);

  const workingParticipants: PilotParticipant[] = [
    {key: 'release', roleId: 'release', name: '发布专员', detail: '正在查询今天的发布单', phase: 'tool', moving: true},
    {key: 'ops', roleId: 'ops', name: '运维专员', detail: '', moving: false},
  ];
  const workingDrawer = renderToStaticMarkup(createElement(LakeIslandDrawer, {
    title: '发布工作群',
    statusLabel: '发布专员：正在查询今天的发布单',
    elapsedLabel: '00:14',
    stage: 'working',
    pilot: true,
    running: true,
    participants: workingParticipants,
    onClose() {},
  }));
  assert.match(workingDrawer, /data-lake-island-stage="working"/);
  assert.doesNotMatch(workingDrawer, /lake-island-route-trace|Lake 已分派/);
  assert.match(workingDrawer, /data-role="coordinator"[^>]*data-motion="still"/);
  assert.match(workingDrawer, /data-standby="true"/);

  const summaryParticipants: PilotParticipant[] = [
    {key: 'release', roleId: 'release', name: '发布专员', detail: '报告已送达', phase: 'reported', moving: false},
  ];
  const summaryDrawer = renderToStaticMarkup(createElement(LakeIslandDrawer, {
    title: '发布工作群',
    statusLabel: 'Pilot 正在汇总专员报告',
    elapsedLabel: '00:52',
    stage: 'summarizing',
    pilot: true,
    running: true,
    participants: summaryParticipants,
    onClose() {},
  }));
  assert.match(summaryDrawer, /data-lake-island-stage="summarizing"/);
  assert.match(summaryDrawer, /Lake 正在汇总 1 份专员报告/);
  assert.match(summaryDrawer, /class="lake-island-drawer-icon"/);
  assert.match(summaryDrawer, /data-role="coordinator"[^>]*data-motion="working"/);

  const groupIdleDrawer = renderToStaticMarkup(createElement(LakeIslandDrawer, {
    title: '服务器运维群',
    projectName: 'Zmy项目组',
    statusLabel: '待命',
    pilot: true,
    showIcon: false,
    participants: workingParticipants,
    onClose() {},
  }));
  assert.doesNotMatch(groupIdleDrawer, /class="lake-island-drawer-icon"/);
  assert.doesNotMatch(groupIdleDrawer, /data-role="coordinator"/);

  const intakeStrip = renderToStaticMarkup(createElement(PilotActiveSpecialists, {
    participants: standbyRoster,
    rosterMode: 'intake',
    fixedRoster: true,
  }));
  assert.match(intakeStrip, /data-roster-mode="intake"/);
  assert.doesNotMatch(intakeStrip, /data-active="true"/);

  const focusStrip = renderToStaticMarkup(createElement(PilotActiveSpecialists, {
    participants: workingParticipants,
    rosterMode: 'focus',
    fixedRoster: true,
  }));
  assert.match(focusStrip, /data-roster-mode="focus"/);
  assert.match(focusStrip, /data-active="true"/);
  assert.match(focusStrip, /class="pilot-specialist-presence-dot"/);
  assert.match(focusStrip, /data-phase="tool"/);

  const decisionDrawer = renderToStaticMarkup(createElement(LakeIslandDrawer, {
    title: '服务器运维群',
    statusLabel: '待你选择',
    stage: 'choose',
    pilot: true,
    showIcon: false,
    participants: workingParticipants,
    question: {
      key: 's-spec:q1',
      sessionId: 's-spec',
      taskTitle: 'SSH 复核',
      isSpecialist: true,
      author: {kind: 'specialist', name: '运维专员', roleId: 'ops', workerId: 'w1', sessionId: 's-spec'},
      request: {id: 'q1', questions: [{id: 'q1', title: 'SSH 连接超时，下一步如何处理？', options: [{label: '改走跳板机', recommended: true}, {label: '先查安全组'}]}]},
    },
    questionCount: 2,
    questionConnected: true,
    async onAnswerQuestion() {},
    onClose() {},
  }));
  assert.match(decisionDrawer, /data-decision="true"/);
  assert.match(decisionDrawer, /data-lake-island-stage="choose"/);
  assert.match(decisionDrawer, /待答 2 项/);
  assert.match(decisionDrawer, /SSH 连接超时，下一步如何处理？/);
  assert.match(decisionDrawer, /改走跳板机/);
  assert.match(decisionDrawer, /输入其他要求/);
  assert.match(decisionDrawer, />收起</);
});

test('island and avatar stylesheets omit halo and route-trace clutter and keep smooth shimmer, compact transitions, and reduced-motion rules', () => {
  const islandCss = readFileSync(new URL('../src/workbenchIsland.css', import.meta.url), 'utf8');
  assert.match(islandCss, /\.lake-island-compact-text\[data-shimmer="true"\]/);
  assert.match(islandCss, /\.lake-island-compact-mask/);
  assert.match(islandCss, /@keyframes lake-island-text-roll/);
  assert.match(islandCss, /\.lake-island-question-option/);
  assert.match(islandCss, /\.lake-island-choose-dot/);
  assert.match(islandCss, /background-repeat:\s*no-repeat/);
  assert.match(islandCss, /background-position:\s*100%\s+0/);
  assert.match(islandCss, /\[data-island-phase="compact"\]:not\(\[data-island-collapsing="true"\]\)/);
  assert.match(islandCss, /\.island-conversation:has\(> \.workspace-header\[data-chat-group\]\)\s*\{\s*--island-compact-resize-duration:0ms/);
  assert.match(islandCss, /\.workspace-header\[data-chat-group\]\s*\{\s*--island-status-entry-animation:none/);
  assert.doesNotMatch(islandCss, /lake-island-route-trace/);
  assert.match(islandCss, /\.lake-island-participant-row\[data-standby="true"\]/);
  assert.match(islandCss, /\.pilot-active-specialist-avatar\s*\+\s*\.pilot-active-specialist-avatar\s*\{\s*margin-inline-start:\s*2px/);
  assert.match(islandCss, /@media \(prefers-reduced-motion:reduce\)/);

  const pilotCss = readFileSync(new URL('../src/pilotIsland.css', import.meta.url), 'utf8');
  assert.match(pilotCss, /\.pilot-active-specialists-strip\[data-roster-mode="intake"\]\s+\.pilot-active-specialist-avatar\s*>\s*:first-child/);
  assert.match(pilotCss, /\.pilot-active-specialists-strip\[data-roster-mode="focus"\]/);
  assert.match(pilotCss, /@keyframes lake-island-roster-breath/);
  assert.match(pilotCss, /\.pilot-specialist-presence-dot/);
  assert.match(pilotCss, /animation:\s*pilot-member-arrival\s+200ms[^;]*backwards/);
  assert.match(pilotCss, /\.workspace-header\[data-chat-group\] \.pilot-active-specialist-avatar\s*\{\s*animation:none/);
  assert.match(pilotCss, /\.island-conversation:has\(> \.workspace-header\[data-chat-group\]\) > \.workspace-header-glass::after,[^{}]*\{\s*transition:none/);
  assert.doesNotMatch(pilotCss, /@keyframes pilot-member-arrival\s*\{[^}]*to\s*\{/);
  assert.doesNotMatch(pilotCss, /data-active="true"\]\s*\{[^}]*scale\(1\.06\)/);
  assert.match(pilotCss, /@media\(prefers-reduced-motion:reduce\)/);

  const avatarCss = readFileSync(new URL('../src/specialistAvatars.css', import.meta.url), 'utf8');
  assert.doesNotMatch(avatarCss, /lake-pilot-halo/);
  assert.match(avatarCss, /@media \(prefers-reduced-motion:reduce\)/);

  const mainCss = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(mainCss, /\.composer-input \.send-button\.stop-button\s*\{[^}]*border-radius:\s*50%/);

  const cornersCss = readFileSync(new URL('../src/windowCorners.css', import.meta.url), 'utf8');
  assert.doesNotMatch(cornersCss, /stop-button/);

  const sweepCss = readFileSync(new URL('../src/floatingHeader.css', import.meta.url), 'utf8');
  assert.match(sweepCss, /@keyframes workspace-header-sweep\s*\{[\s\S]*?-110%[\s\S]*?opacity:\s*0[\s\S]*?110%[\s\S]*?opacity:\s*0/);

  const sweepTsx = readFileSync(new URL('../src/HeaderSweep.tsx', import.meta.url), 'utf8');
  assert.match(sweepTsx, /HEADER_SWEEP_ENTER_MS/);
  assert.match(sweepTsx, /animationPlayState:\s*visible\s*\?\s*'running'\s*:\s*'paused'/);

  const navCss = readFileSync(new URL('../src/workbenchNavigation.css', import.meta.url), 'utf8');
  assert.match(navCss, /\.sidebar-navigation-panel\s*>\s*\.chat-group-navigation:first-child\s*\{[\s\S]*?padding-top:\s*var\(--sidebar-rail-top\)/);

  const appTsx = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const browserGroup = readFileSync(new URL('../src/browserGroupChat.tsx', import.meta.url), 'utf8');
  assert.match(appTsx, /const headerSweep\s*=\s*sessionHeader\s*&&\s*!isChatGroup\s*&&\s*<HeaderSweep/);
  assert.doesNotMatch(browserGroup, /\bHeaderSweep\b/);
  assert.doesNotMatch(appTsx, /presentation=\{groupsEnabled\s*\?\s*'entry'\s*:\s*'list'\}/);
  assert.match(appTsx, /sidebarProject&&!groupsEnabled&&<PilotWorkspace/);
});

test('defaultGroupOrWorkspaceSession prefers latest group when preferGroup is true and falls back cleanly', () => {
  const mk = (id: string, workspaceRole: WorkSession['workspaceRole'], updatedAt: string): WorkSession => ({
    id,
    projectId: 'p1',
    title: id,
    status: 'idle',
    createdAt: updatedAt,
    updatedAt,
    workspaceRole,
  });
  const sessions: WorkSession[] = [
    mk('router-1', 'router', '2026-12-04T12:00:00Z'),
    mk('group-older', 'group', '2026-12-04T10:00:00Z'),
    mk('group-latest', 'group', '2026-12-04T11:00:00Z'),
  ];
  assert.equal(defaultGroupOrWorkspaceSession(sessions, 'p1', true)?.id, 'group-latest');
  assert.equal(defaultGroupOrWorkspaceSession(sessions, 'p1', false)?.id, 'router-1');
  assert.equal(defaultGroupOrWorkspaceSession([sessions[0]], 'p1', true)?.id, 'router-1');
});

test('queued dispatched specialist focuses top Lake Island and avatar immediately without intake lag', () => {
  const queuedParticipants: PilotParticipant[] = [
    {key: 'ops', roleId: 'ops', name: '服务器运维排查专员', detail: '准备处理', phase: 'queued', moving: false},
    {key: 'release', roleId: 'release', name: '发布专员', detail: '', moving: false},
  ];
  const queuedActivity: SuperPilotActivity = {
    status: 'idle',
    label: '已派发',
    phase: 'queued',
    idleLabel: '',
    animated: false,
    motion: 'still',
    workerCount: 1,
    participants: queuedParticipants,
  };
  const island = deriveLakeIslandPresentation({
    selectedSuperPilot: true,
    pilotHeaderActivity: queuedActivity,
    avatarState: 'running',
    fallbackMotion: 'working',
    sessionStatus: 'investigating',
    participants: queuedParticipants,
    hasSpecialists: true,
  });
  assert.deepEqual(island, {
    stage: 'working',
    dropletLeading: false,
    dropletMotion: 'still',
    compactSummary: '服务器运维排查专员 · 处理中',
    rosterMode: 'focus',
  });
  const stripHtml = renderToStaticMarkup(createElement(PilotActiveSpecialists, {
    participants: queuedParticipants,
    visible: true,
    fixedRoster: true,
    rosterMode: island.rosterMode,
  }));
  assert.match(stripHtml, /data-roster-mode="focus"/);
  assert.match(stripHtml, /data-active="true" data-phase="queued"/);
});

test('applyWorkerEventToWorkspace patches active worker activity synchronously on worker SSE events', () => {
  const mkWorker = (phase: 'queued' | 'tool' | 'thinking' | 'waiting_approval' = 'queued', taskState: SuperWorker['task']['state'] = 'running'): SuperWorker => ({
    id: 'w1',
    roleId: 'ops',
    roleName: '服务器运维排查专员',
    sessionId: 'sw_1',
    assignmentState: 'active',
    task: {
      taskId: 't1',
      sessionId: 'sw_1',
      projectId: 'p1',
      title: '排查服务器',
      state: taskState,
      acceptanceState: 'not_evaluated',
      revision: 1,
      originRootTurnId: 'root-1',
      deadlineAt: '2026-12-05T02:00:00Z',
    },
    activity: {phase, label: phase === 'queued' ? '准备处理' : '正在执行操作', updatedAt: '2026-12-05T02:00:00Z'},
  });
  const base: SuperWorkspace = {
    active: true,
    project: {projectId: 'p1', routerSessionId: 'router-1', version: 1},
    workers: [mkWorker('queued')],
  };
  const cmdEvent: SessionEvent = {
    seq: 1,
    sessionId: 'sw_1',
    type: 'session',
    createdAt: '2026-12-05T02:00:01Z',
    textUpdate: {
      target: 'card',
      id: 'run-1',
      content: '',
      codexItem: {kind: 'command', id: 'cmd-1', text: 'uptime', status: 'running', at: '2026-12-05T02:00:01Z'},
    },
  };
  const afterCmd = applyWorkerEventToWorkspace(base, cmdEvent)!;
  assert.equal(afterCmd.workers[0]!.activity!.phase, 'tool');
  assert.equal(afterCmd.workers[0]!.activity!.label, '正在执行命令');
  assert.equal(applyWorkerEventToWorkspace(afterCmd, cmdEvent), afterCmd, 'unchanged event keeps workspace reference');

  const proseEvent: SessionEvent = {
    seq: 2,
    sessionId: 'sw_1',
    type: 'session',
    createdAt: '2026-12-05T02:00:02Z',
    textUpdate: {
      target: 'card',
      id: 'run-1',
      content: '',
      codexItem: {kind: 'text', id: 'msg-1', text: '主机指标正常。'},
    },
  };
  const afterProse = applyWorkerEventToWorkspace(afterCmd, proseEvent)!;
  assert.equal(afterProse.workers[0]!.activity!.phase, 'thinking');
  assert.equal(afterProse.workers[0]!.activity!.label, '正在分析');

  const toolUpdateEvent: SessionEvent = {
    seq: 3,
    sessionId: 'sw_1',
    type: 'session',
    createdAt: '2026-12-05T02:00:03Z',
    specialistToolUpdate: {id: 'tool-1', title: 'read_file', status: 'running', at: '2026-12-05T02:00:03Z', taskId: 't1', rootTurnId: 'r1'},
  };
  const afterTool = applyWorkerEventToWorkspace(afterProse, toolUpdateEvent)!;
  assert.equal(afterTool.workers[0]!.activity!.phase, 'tool');
  assert.equal(afterTool.workers[0]!.activity!.label, '正在读取文件');

  const writingPhaseEvent: SessionEvent = {
    seq: 4,
    sessionId: 'sw_1',
    type: 'session',
    createdAt: '2026-12-05T02:00:04Z',
    specialistReplyPhase: {taskId: 't1', rootTurnId: 'r1', phase: 'writing'},
  };
  const afterWriting = applyWorkerEventToWorkspace(afterTool, writingPhaseEvent)!;
  assert.equal(afterWriting.workers[0]!.activity!.phase, 'thinking');
  assert.equal(afterWriting.workers[0]!.activity!.label, '正在分析');

  const waitingApproval: SuperWorkspace = {...base, workers: [mkWorker('waiting_approval')]};
  assert.equal(applyWorkerEventToWorkspace(waitingApproval, cmdEvent), waitingApproval);
  const completed: SuperWorkspace = {...base, workers: [mkWorker('thinking', 'completed')]};
  assert.equal(applyWorkerEventToWorkspace(completed, cmdEvent), completed);
});
