import type {AgentRun, Message, SessionSnapshot, SpecialistConversation, SuperWorker, SuperWorkspace, WorkSession} from '../../shared/contracts';
import type {AgentModelRef} from '../../shared/external-agents';
import type {LakeAvatarName} from '../../shared/specialist-avatars';

export type GroupRoutingNode = {
  id: string;
  name: string;
  roleId?: string;
  avatarId?: LakeAvatarName;
  taskId?: string;
  taskTitle?: string;
  jointTask?: boolean;
  reported?: boolean;
  parentId?: string;
  model?: AgentModelRef;
  started?: number;
  ended?: number;
  state: 'queued'|'running'|'waiting'|'external'|'paused'|'done'|'failed'|'stopped'|'unknown';
  label: string;
};
export type GroupRoutingModel = {
  turnId: string;
  phase: 'routing'|'working'|'waiting'|'summarizing'|'settled';
  nodes: GroupRoutingNode[];
};
type NodeStatus = Pick<GroupRoutingNode,'state'|'label'>;
type RoundFacts = {nodes: Map<string, GroupRoutingNode>; summarizing: boolean};
const workerNodeId = (id: string) => JSON.stringify(['worker', id]);
const timestamp = (value?: string) => {
  const time = Date.parse(value ?? '');
  return Number.isFinite(time) && time > 0 ? time : undefined;
};
const memberStatus: Record<SpecialistConversation['members'][number]['state'], NodeStatus> = {
  queued: {state:'queued',label:'已入队'}, running: {state:'running',label:'回复中'},
  replied: {state:'done',label:'已回复'}, failed: {state:'failed',label:'回应失败'},
  timed_out: {state:'failed',label:'回应超时'}, cancelled: {state:'stopped',label:'已停止'},
  interrupted: {state:'stopped',label:'已中断'},
};
const taskStatus: Record<SuperWorker['task']['state'], NodeStatus> = {
  queued: {state:'queued',label:'已入队'}, running: {state:'running',label:'执行中'},
  waiting_external: {state:'external',label:'等待外部结果'}, waiting_user: {state:'waiting',label:'等你回复'},
  paused: {state:'paused',label:'已暂停'}, blocked: {state:'paused',label:'受阻'},
  completed: {state:'done',label:'已完成'}, failed: {state:'failed',label:'执行失败'},
  cancelled: {state:'stopped',label:'已停止'},
};

function workerStatus(worker: SuperWorker): NodeStatus {
  if (worker.task.state === 'completed' && worker.task.reportedOutcome === 'partial') return {state:'unknown',label:'已提交部分报告'};
  if (worker.task.state === 'running' && worker.activity) {
    if (worker.activity.phase === 'waiting_approval') return {state:'waiting',label:'等待确认'};
    if (worker.activity.phase === 'waiting_input') return {state:'waiting',label:'等你回复'};
    if (worker.activity.phase === 'waiting_external') return taskStatus.waiting_external;
    if (worker.activity.phase === 'queued') return taskStatus.queued;
  }
  return taskStatus[worker.task.state] ?? {state:'unknown',label:'状态未知'};
}

function displayedTask(task: SuperWorker['task']) {
  return {taskId:task.taskId,taskTitle:task.title,jointTask:(task.collaboration?.participants.length??0)>1};
}

export type GroupRoutingChildren = {binding: string; root: string; nodes: GroupRoutingNode[]};
export function groupRoutingBinding(projectId: string, sessionId: string, source: string, worker: SuperWorker) {
  return JSON.stringify([projectId,sessionId,source,worker.id,worker.sessionId,worker.task.taskId,worker.task.executionGoalId]);
}

// The live invocation or its saved report binds the root before projecting any runs.
export function groupChildRuns(worker: Pick<SuperWorker,'id'|'sessionId'|'task'>, root: string, runs: readonly AgentRun[]): GroupRoutingNode[] {
  const owner = workerNodeId(worker.id);
  const owned = new Map(runs.filter(run =>
    (run.source === 'native_subagent' || run.source === 'acp_subagent') && !!run.childSessionId &&
    run.workerId === worker.id && run.sessionId === worker.sessionId && run.rootTurnId === root &&
    run.taskId === (worker.task.executionGoalId ?? worker.task.taskId)
  ).map(run => [run.id,run]));
  const emitted = new Map<string, GroupRoutingNode>();
  const visited = new Set<string>();
  function emit(run: AgentRun): GroupRoutingNode|undefined {
    if (visited.has(run.id)) return emitted.get(run.id);
    visited.add(run.id);
    const parent = run.parentRunId ? owned.get(run.parentRunId) : undefined;
    const parentId = parent ? emit(parent)?.id : undefined;
    if (run.parentRunId && !parentId) return;
    const status: NodeStatus = run.status === 'waiting_approval' ? {state:'waiting',label:'等待确认'}
      : run.status === 'waiting_input' ? taskStatus.waiting_user
      : run.status === 'interrupted' ? {state:'stopped',label:'已中断'}
      : run.status === 'unknown' ? {state:'unknown',label:'结果未定'} : taskStatus[run.status];
    const ended = timestamp(run.finishedAt);
    const timed = ended !== undefined || status.state === 'running' || status.state === 'waiting';
    const started = timed ? timestamp(run.startedAt) : undefined;
    const model = run.execution?.model;
    const node: GroupRoutingNode = {id:JSON.stringify(['child',worker.id,root,run.id]),parentId:parentId ?? owner,
      name:run.name?.trim() || '子代理',...status,...(model && {model}),...(started && {started}),...(ended && {ended})};
    emitted.set(run.id,node);
    return node;
  }
  for (const run of owned.values()) emit(run);
  return [...emitted.values()];
}

export type GroupRoutingRecord = {
  projectId: string;
  workerId: string;
  sessionId: string;
  taskId: string;
  roleId: string;
  rootTurnId: string;
};

export function groupRoutingHistory(session: WorkSession, messages: readonly Message[]) {
  const history = new Map<string,GroupRoutingRecord[]>();
  const dispatches = new Map<string,NonNullable<Message['dispatch']>>();
  for (const {dispatch,sessionId} of messages) {
    if (dispatch && sessionId === session.id) {
      dispatches.set(JSON.stringify([dispatch.sourceMessageId,dispatch.workerId]),dispatch);
    }
  }
  const seen = new Set<string>();
  for (const message of messages) {
    const {author,replyToMessageId: source} = message;
    if (message.sessionId !== session.id || message.role !== 'assistant' || message.conversation ||
        !source || author?.kind !== 'specialist' || !author.rootTurnId) continue;
    const dispatch = dispatches.get(JSON.stringify([source,author.workerId]));
    if (!dispatch || dispatch.sessionId !== author.sessionId || dispatch.taskId !== author.taskId ||
        dispatch.roleId !== author.roleId) continue;
    const key = JSON.stringify([source,author.workerId,author.rootTurnId]);
    if (seen.has(key)) continue;
    seen.add(key);
    const records = history.get(source) ?? [];
    records.push({projectId:session.projectId,workerId:dispatch.workerId,sessionId:dispatch.sessionId,
      taskId:dispatch.taskId,roleId:dispatch.roleId,rootTurnId:author.rootTurnId});
    history.set(source,records);
  }
  return history;
}

export function recordedGroupBranch(record: GroupRoutingRecord, snapshot: SessionSnapshot) {
  const task = snapshot.superagent?.task;
  if (snapshot.session.id !== record.sessionId || snapshot.session.projectId !== record.projectId ||
      snapshot.superagent?.roleId !== record.roleId || task?.taskId !== record.taskId || task.sessionId !== record.sessionId) return;
  return {workerId:workerNodeId(record.workerId),...displayedTask(task),
    children:groupChildRuns({id:record.workerId,sessionId:record.sessionId,task},record.rootTurnId,snapshot.ai?.agentRuns ?? [])};
}

/** Only use host-owned assignments and the invitation's existing projection. No tool payloads or role-roster guesses. */
export function groupRoutingFacts(session: WorkSession, messages: readonly Message[], workspace?: SuperWorkspace|null, rounds?: readonly SpecialistConversation[],
  observations?: ReadonlyMap<string, GroupRoutingChildren>, showTasks=false) {
  const facts = new Map<string, RoundFacts>();
  if (session.workspaceRole !== 'group') return facts;
  const users = new Set(messages.filter(m => m.role === 'user' && m.sessionId === session.id).map(m => m.id));
  function turn(id: string) {
    const known = facts.get(id);
    if (known) return known;
    const item: RoundFacts = {nodes:new Map(),summarizing:false};
    facts.set(id, item);
    return item;
  }

  const forwards = new Map<string, NonNullable<Message['dispatch']>>();
  const records = new Map<string, NonNullable<Message['dispatch']>>();
  for (const message of messages) {
    const receipt = message.dispatch;
    if (message.sessionId !== session.id || !receipt || !users.has(receipt.sourceMessageId)) continue;
    forwards.set(receipt.workerId, receipt);
    records.set(JSON.stringify([receipt.sourceMessageId,receipt.workerId]), receipt);
    const id = workerNodeId(receipt.workerId);
    turn(receipt.sourceMessageId).nodes.set(id, {id,name:receipt.roleName,roleId:receipt.roleId,state:'unknown',label:'已派发',
      ...(showTasks&&{taskId:receipt.taskId,taskTitle:receipt.taskTitle})});
  }
  // A later follow-up can reuse the worker. Preserve the older turn's delivered
  // report even after the current workspace snapshot moves to the new request.
  for (const message of messages) {
    const source = message.replyToMessageId;
    const author = message.author;
    if (message.sessionId !== session.id || !source || author?.kind !== 'specialist' || message.conversation) continue;
    const receipt = records.get(JSON.stringify([source,author.workerId]));
    if (!receipt || receipt.taskId !== author.taskId || receipt.sessionId !== author.sessionId || receipt.roleId !== author.roleId) continue;
    const node = turn(source).nodes.get(workerNodeId(author.workerId));
    if (node) {node.state = 'done'; node.label = '已回复'; node.avatarId=author.avatarId; node.reported=true;}
  }
  const scoped = workspace?.project.projectId === session.projectId && workspace.project.routerSessionId === session.id ? workspace : undefined;
  for (const round of rounds ?? scoped?.conversations ?? []) {
    if (round.sessionId !== session.id || round.projectId !== session.projectId || !users.has(round.sourceMessageId)) continue;
    const item = turn(round.sourceMessageId);
    item.summarizing ||= round.state === 'summarizing' || round.kind === 'task-summary' && round.state === 'queued';
    if (round.kind === 'task-summary') continue;
    for (const member of round.members) {
      const id = JSON.stringify(['round',round.id,member.id]);
      const model = member.execution?.model;
      item.nodes.set(id, {id,name:member.roleName,roleId:member.roleId,avatarId:member.avatarId,
        ...memberStatus[member.state],...(model && {model})});
    }
  }
  const workers = new Map((scoped?.workers ?? []).filter(worker =>
    worker.pilotSessionId === session.id && worker.sessionId === worker.task.sessionId &&
    (!worker.task.projectId || worker.task.projectId === session.projectId)
  ).map(worker => [worker.id,worker]));
  const sources = new Map<string,string|undefined>();
  function addWorker(worker: SuperWorker): string|undefined {
    if (sources.has(worker.id)) return sources.get(worker.id);
    sources.set(worker.id, undefined); // Stops cyclic or dangling parent links.
    const parent = worker.parentWorkerId && workers.get(worker.parentWorkerId);
    const parentTurn = parent ? addWorker(parent) : undefined;
    if (worker.parentWorkerId && !parentTurn) return;
    const activeSourceSession = worker.activity?.sourceSessionId;
    if (activeSourceSession && activeSourceSession !== session.id && !(parent && activeSourceSession === parent.sessionId)) return;
    const forward = forwards.get(worker.id);
    const dispatched = forward?.roleId === worker.roleId && forward.sessionId === worker.sessionId && forward.taskId === worker.task.taskId ? forward.sourceMessageId : undefined;
    const activitySource = worker.activity?.sourceSessionId === session.id ? worker.activity.sourceMessageId : undefined;
    const source = activitySource ?? dispatched ?? worker.pilotSourceMessageId ?? parentTurn;
    if (!source || !users.has(source) || parentTurn && source !== parentTurn) return;
    if (!parentTurn && worker.sourceSessionId && worker.sourceSessionId !== session.id && !dispatched) return;
    const id = workerNodeId(worker.id);
    const model = worker.execution?.backend.model;
    const item=turn(source);
    const current=item.nodes.get(id);
    const avatarId=scoped?.channels?.find(channel=>channel.roleId===worker.roleId)?.avatarId??worker.avatarId;
    item.nodes.set(id, {id,name:worker.roleName,roleId:worker.roleId,avatarId,reported:current?.reported,
      ...(showTasks&&displayedTask(worker.task)),...workerStatus(worker),...(model && {model}),...(parent && {parentId:workerNodeId(parent.id)})});
    const observed = observations?.get(groupRoutingBinding(session.projectId,session.id,source,worker));
    for (const child of observed?.nodes ?? []) turn(source).nodes.set(child.id,child);
    sources.set(worker.id, source);
    return source;
  }
  for (const worker of workers.values()) addWorker(worker);
  return facts;
}

export function groupRoutingForTurn(turnId: string, facts: RoundFacts|undefined, routing: boolean, waiting: boolean): GroupRoutingModel|undefined {
  const nodes = [...(facts?.nodes.values() ?? [])];
  if (!nodes.length && !routing) return;
  let phase: GroupRoutingModel['phase'] = 'settled';
  if (waiting || nodes.some(n => n.state === 'waiting')) phase = 'waiting';
  else if (facts?.summarizing) phase = 'summarizing';
  else if (nodes.some(n => !n.reported && ['queued','running','external','paused'].includes(n.state))) phase = 'working';
  else if (routing) phase = nodes.length ? 'working' : 'routing';
  return {turnId,phase,nodes};
}
