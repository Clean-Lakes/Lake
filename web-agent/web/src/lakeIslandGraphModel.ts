import type {GraphCall, GraphNode, GraphNodeStatus} from './components/ui/agent-graph-clean';
import type {LakeIslandStage} from './lakeIslandStage';
import type {PilotParticipant} from './superPilotActivity';

export const participantPhaseLabel: Record<NonNullable<PilotParticipant['phase']>, string> = {
  queued: '排队中',
  thinking: '执行中',
  tool: '执行中',
  finishing: '收尾中',
  waiting_approval: '待确认',
  waiting_input: '等补充',
  waiting_external: '等结果',
  reported: '已提交',
  incomplete: '未完成',
  reconnecting: '重连中',
};

const graphStatus: Record<NonNullable<PilotParticipant['phase']>, GraphNodeStatus> = {
  queued: 'idle',
  thinking: 'working',
  tool: 'working',
  finishing: 'working',
  waiting_approval: 'waiting',
  waiting_input: 'waiting',
  waiting_external: 'idle',
  reported: 'done',
  incomplete: 'error',
  reconnecting: 'idle',
};

const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});

// Narrow nodes have room for five full-width characters. Keep the original
// name for the graph's accessible label, details and hover text.
function shortName(name: string) {
  let result = '', remaining = 10;
  for (const {segment} of graphemes.segment(name.replace(/专员$/, '').trim())) {
    remaining -= /^[ -~]$/.test(segment) ? 1 : 2;
    if (remaining < 0) break;
    result += segment;
  }
  return result.trimEnd() || name;
}

/** Stable role nodes, but one call identity per actual assignment. The Pro
 * component uses that identity and the original timestamp to suppress replays. */
export function buildLakeIslandGraph(participants: readonly PilotParticipant[], stage?: LakeIslandStage) {
  const members = participants.filter((person): person is PilotParticipant & Required<Pick<PilotParticipant, 'phase'>> =>
    !!person.phase && !!person.key && person.roleId !== 'pilot');
  const lead: GraphNode = {
    id: 'lake', kind: 'agent', name: 'Lake', lead: true,
    status: stage === 'summarizing' || stage === 'intake' || stage === 'working' ? 'working' : 'idle',
  };
  const nodes: GraphNode[] = [lead];
  const edges: [string, string][] = [];
  const calls: GraphCall[] = [];

  for (const person of members) {
    const {key, name, phase, assignment} = person;
    const id = 'specialist:' + key;
    nodes.push({
      id, name, kind: 'agent', short: shortName(name),
      status: graphStatus[phase], doing: person.detail,
    });
    edges.push([lead.id, id]);
    // Legacy snapshots without a dispatch time can still show a relationship.
    // Never substitute a rendering timestamp or a tool's last activity time.
    if (!assignment?.startedAt || phase === 'reconnecting') continue;
    const at = Date.parse(assignment.startedAt);
    if (!Number.isFinite(at)) continue;
    const received = phase === 'reported' || (phase === 'finishing' && assignment.received);
    const status = received ? 'ok' : phase === 'incomplete' ? 'error' : 'pending';
    const end = received && assignment.endedAt ? Date.parse(assignment.endedAt) : NaN;
    calls.push({
      id: assignment.id, from: lead.id, to: id, at, status,
      ...(end >= at && {ms: end - at}),
    });
  }
  calls.sort((a, b) => a.at - b.at);
  return {nodes, calls, edges, members};
}
