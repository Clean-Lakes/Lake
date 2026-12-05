import type {CodexActivityItem} from '../../shared/codex-activity';
import type {SessionEvent,SuperWorkspace} from '../../shared/contracts';

const FINISHED_STATES = new Set(['completed','failed','cancelled']);

function toolLabelFromName(name: string, kind?: CodexActivityItem['kind']): string {
  if (kind === 'command') return '正在执行命令';
  if (kind === 'read') return '正在读取文件';
  if (kind === 'edit') return '正在修改文件';
  if (/list_assets|list_resources|get_asset|search_assets|lookup_asset/i.test(name)) return '正在查找资源';
  if (/inspect_host|host_metrics|server_metrics/i.test(name)) return '正在读取服务器指标';
  if (/shell|bash|exec|command|terminal/i.test(name)) return '正在执行命令';
  if (/read|cat|view|list_files|find|grep|glob/i.test(name)) return '正在读取文件';
  if (/write|edit|patch|append|delete/i.test(name)) return '正在修改文件';
  if (/web|search|fetch/i.test(name)) return '正在搜索';
  return '正在执行操作';
}

function laterTimestamp(a: string, b?: string): string {
  if (!b) return a;
  const parsedA = Date.parse(a);
  const parsedB = Date.parse(b);
  if (Number.isFinite(parsedA) && Number.isFinite(parsedB)) {
    return parsedB > parsedA ? b : a;
  }
  return b > a ? b : a;
}

/** Patch active worker activity synchronously on worker SSE events so top Lake Island stays in lockstep with the specialist card. */
export function applyWorkerEventToWorkspace(workspace: SuperWorkspace | null, event: SessionEvent): SuperWorkspace | null {
  if (!workspace?.active || !event.sessionId) return workspace;
  const worker = workspace.workers.find(
    item => item.sessionId === event.sessionId &&
      !item.parentWorkerId &&
      !['archived','stopped'].includes(item.assignmentState) &&
      !FINISHED_STATES.has(item.task.state),
  );
  if (!worker?.activity) return workspace;
  // Preserve pending user confirmation/question states over background tool chatter.
  if (worker.activity.phase === 'waiting_approval' || worker.activity.phase === 'waiting_input') {
    return workspace;
  }

  let nextActivity: {phase: 'tool' | 'thinking'; label: string} | null = null;
  let eventAt = event.createdAt;

  const codexItem = event.textUpdate?.codexItem;
  if (codexItem) {
    if (codexItem.kind !== 'text' && codexItem.kind !== 'task') {
      eventAt = codexItem.at || eventAt;
      if (codexItem.status === 'running') {
        nextActivity = {phase: 'tool', label: toolLabelFromName(codexItem.text, codexItem.kind)};
      } else if (worker.activity.phase === 'tool') {
        nextActivity = {phase: 'thinking', label: '正在分析'};
      }
    } else if (codexItem.kind === 'text' && codexItem.text.trim()) {
      nextActivity = {phase: 'thinking', label: '正在分析'};
    }
  } else if (event.specialistToolUpdate) {
    eventAt = event.specialistToolUpdate.at || eventAt;
    if (event.specialistToolUpdate.status === 'running') {
      nextActivity = {phase: 'tool', label: toolLabelFromName(event.specialistToolUpdate.title)};
    } else if (worker.activity.phase === 'tool') {
      nextActivity = {phase: 'thinking', label: '正在分析'};
    }
  } else if (event.externalToolUpdate) {
    if (event.externalToolUpdate.progress.running > 0) {
      nextActivity = {
        phase: 'tool',
        label: worker.activity.phase === 'tool' && worker.activity.label ? worker.activity.label : '正在执行操作',
      };
    } else if (worker.activity.phase === 'tool') {
      nextActivity = {phase: 'thinking', label: '正在分析'};
    }
  } else if (event.specialistReplyPhase?.phase === 'writing') {
    nextActivity = {phase: 'thinking', label: '正在分析'};
  }

  if (!nextActivity) return workspace;
  if (worker.activity.phase === nextActivity.phase && worker.activity.label === nextActivity.label) {
    return workspace;
  }

  const updatedAt = laterTimestamp(worker.activity.updatedAt, eventAt);
  return {
    ...workspace,
    workers: workspace.workers.map(item => item === worker
      ? {...item, activity: {...worker.activity!, phase: nextActivity!.phase, label: nextActivity!.label, updatedAt}}
      : item),
  };
}
