import type { AICard, AIView, BrowserGroupProcess } from "../../web-agent/shared/contracts";
import { specialistActivity, type CodexActivityItem } from "../../web-agent/shared/codex-activity";
import { isExternalAgentId, isExternalToolProgress } from "../../web-agent/shared/external-agents";

export function browserToolActivity(items: readonly CodexActivityItem[], redact: (text: string) => string): CodexActivityItem[] {
  return items.map(item => {
    if (item.kind === "text") return { id: item.id, kind: item.kind, text: redact(item.text) };
    const { id, kind, status, at, endedAt, createdTask, taskState, displayTarget } = item;
    return { id, kind, status, at, endedAt, createdTask, taskState,
      ...(displayTarget === "desktop" && { displayTarget }),
      text: item.kind === "command" ? "执行命令" : redact(item.text).slice(0, 240) };
  });
}

export function browserGroupProcess(
  view: AIView, rootTurnId: string, timing: Pick<BrowserGroupProcess, "status" | "turnStartedAt" | "turnFinishedAt">,
  redact: (text: string) => string, source: { messageId: string } | { taskId: string; displayId: string },
): BrowserGroupProcess {
  const cards = view.cards.flatMap((card): AICard[] => {
    const data = card.data as Record<string, unknown> | undefined;
    if (data?.root_turn_id !== rootTurnId) return [];
    if ("messageId" in source && data.source_message_id && data.source_message_id !== source.messageId) return [];
    if ("taskId" in source && data.taskId && data.taskId !== source.taskId) return [];
    const binding = "messageId" in source ? { source_message_id: source.messageId } : { taskId: source.displayId };
    const base = { id: card.id, type: card.type, at: card.at, status: card.status, data: { root_turn_id: rootTurnId, ...binding } };
    if (card.type === "message" || card.type === "text")
      return card.content ? [{ ...base, content: redact(card.content) }] : [];
    if (!["operation", "shell"].includes(card.type)) return [];
    const title = card.title && redact(card.title).slice(0, 240);
    if (data.source !== "external_agent") return [{ ...base, title }];
    if (!("taskId" in source) || data.external_run_id !== card.id || data.taskId !== source.taskId ||
      data.agentRunId || data.childSessionId || !isExternalAgentId(data.external_agent)) return [];
    const reply = data.external_reply as { id?: unknown; content?: unknown } | undefined;
    const progress = data.external_tool_progress;
    return [{ ...base, title, data: { ...base.data, source: data.source, external_agent: data.external_agent, external_run_id: card.id,
      codex_activity: browserToolActivity(specialistActivity({ cards: [card] }, source.taskId, rootTurnId), redact),
      ...(typeof reply?.id === "string" && typeof reply.content === "string" &&
        { external_reply: { id: reply.id, content: redact(reply.content) } }),
      ...(isExternalToolProgress(progress) && { external_tool_progress: { total: progress.total, running: progress.running, failed: progress.failed } }),
    } }];
  }).slice(-64);
  return { ...timing, rootTurnId, cards };
}
