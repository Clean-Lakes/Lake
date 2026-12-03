import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, sep } from "node:path";
import type { BrowserGroupAccessState, BrowserGroupChat } from "../../web-agent/shared/contracts";
import type { LakeAvatarName } from "../../web-agent/shared/specialist-avatars";
import { detectLanIPv4, localOrPrivateIPv4 } from "./gateway-ingress";
import type { LakeSecurity } from "./security";
import { HttpError, id, type LakeStore } from "./store";
import type { LakeSuperagent } from "./superagent";

type Share = { id: string; projectId: string; sessionId: string; tokenHash: string; authority?: string };
const shareKind = "browserGroupShares";
const tokenHash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const inviteBearer = new RegExp(`^Bearer (${uuid})\\.([A-Za-z0-9_-]{43})$`);
const assetTypes: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

function shareAuthority(security: LakeSecurity) {
  const current = security.authority();
  return current && `${current.storeID}:${current.recoveryEpoch}`;
}

export function isCurrentBrowserGroupShare(store: LakeStore, security: LakeSecurity, projectId: string, sessionId: string, shareId: string) {
  const share = store.get<Share>(shareKind, sessionId);
  return share?.id === shareId && share.projectId === projectId && share.sessionId === sessionId &&
    share.authority === shareAuthority(security);
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

/** Admit messages to the invited group through its own listener. */
export class BrowserGroupAccess {
  private listener?: Server;
  private origin?: URL;
  private starting?: Promise<URL>;
  private closed = false;

  constructor(
    private readonly store: LakeStore,
    private readonly superagent: LakeSuperagent,
    private readonly security: LakeSecurity,
    private readonly staticRoot: string,
    private readonly readMessage: (request: IncomingMessage) => Promise<Record<string, unknown>>,
  ) {}

  private group(projectId: string, sessionId: string) {
    this.store.project(projectId);
    const group = this.superagent.conversations.group(projectId, sessionId);
    if (!group) throw new HttpError(404, "当前项目找不到该群组");
    return group;
  }

  status(projectId: string, sessionId: string): BrowserGroupAccessState {
    this.group(projectId, sessionId);
    return { enabled: !!this.store.get<Share>(shareKind, sessionId), available: !!this.origin && this.origin.hostname === detectLanIPv4() };
  }

  async issue(projectId: string, sessionId: string): Promise<BrowserGroupAccessState> {
    this.security.check();
    this.group(projectId, sessionId);
    const previous = this.store.get<Share>(shareKind, sessionId);
    const origin = await this.ensure();
    if (this.closed) throw new HttpError(503, "Lake 服务正在退出");
    const authority = shareAuthority(this.security);
    this.group(projectId, sessionId);
    if (previous?.id !== this.store.get<Share>(shareKind, sessionId)?.id)
      throw new HttpError(409, "群组访问设置已更新，请重新打开后操作");
    const secret = randomBytes(32).toString("base64url");
    this.store.put<Share>(shareKind, sessionId, { id: id(), projectId, sessionId, tokenHash: tokenHash(secret), authority });
    if (previous) this.superagent.stopBrowserGroupWork(projectId, sessionId, previous.id);
    return { enabled: true, available: true, inviteUrl: `${origin.href}#${sessionId}.${secret}` };
  }

  revoke(projectId: string, sessionId: string): BrowserGroupAccessState {
    this.security.check();
    this.group(projectId, sessionId);
    const previous = this.store.get<Share>(shareKind, sessionId);
    this.store.delete(shareKind, sessionId);
    if (previous) this.superagent.stopBrowserGroupWork(projectId, sessionId, previous.id);
    return this.status(projectId, sessionId);
  }

  async restore() {
    if (this.store.list<Share>(shareKind).length) await this.ensure().catch(() => {});
  }

  private ensure(): Promise<URL> {
    if (this.closed) return Promise.reject(new HttpError(503, "Lake 服务正在退出"));
    const host = detectLanIPv4();
    if (!host) return Promise.reject(new HttpError(409, "本机没有可用的内网 IPv4 地址"));
    if (this.origin?.hostname === host) return Promise.resolve(this.origin);
    this.starting ??= this.listen(host).finally(() => { this.starting = undefined; });
    return this.starting;
  }

  private async listen(host: string): Promise<URL> {
    await this.stopListener();
    if (this.closed) throw new HttpError(503, "Lake 服务正在退出");
    const savedPort = this.store.get<number>("settings", "browserGroupPort");
    const ports = savedPort && Number.isInteger(savedPort) && savedPort > 0 && savedPort <= 65535 ? [savedPort, 0] : [0];
    for (const port of ports) {
      const listener = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (request, response) => {
        void this.handle(request, response);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          listener.once("error", reject);
          listener.listen(port, host, () => {
            listener.off("error", reject);
            resolve();
          });
        });
      } catch (error) {
        if (port && (error as NodeJS.ErrnoException).code === "EADDRINUSE") continue;
        throw new HttpError(503, "无法启动群聊浏览器入口，请检查本机网络连接");
      }
      this.listener = listener;
      const address = listener.address();
      try {
        if (typeof address !== "object" || !address || this.closed)
          throw new HttpError(503, "群聊浏览器入口未就绪");
        this.store.put("settings", "browserGroupPort", address.port);
        return this.origin = new URL(`http://${host}:${address.port}/`);
      } catch (error) {
        await this.stopListener();
        throw error;
      }
    }
    throw new HttpError(503, "群聊浏览器入口未就绪");
  }

  private authenticate(request: IncomingMessage): Share {
    if (this.closed) throw new HttpError(503, "Lake 服务正在退出");
    const match = inviteBearer.exec(request.headers.authorization ?? "");
    const share = match && this.store.get<Share>(shareKind, match[1]);
    if (!share || !/^[0-9a-f]{64}$/.test(share.tokenHash) ||
        !timingSafeEqual(Buffer.from(share.tokenHash, "hex"), Buffer.from(tokenHash(match[2]), "hex")) ||
        share.authority !== shareAuthority(this.security))
      throw new HttpError(401, "邀请链接无效或已关闭");
    return share;
  }

  private async handle(request: IncomingMessage, response: ServerResponse) {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    try {
      const origin = this.origin;
      const sourceAddress = localOrPrivateIPv4(request.socket.remoteAddress);
      if (!origin || request.headers.host !== origin.host || !sourceAddress ||
          request.headers.origin && request.headers.origin !== origin.origin)
        throw new HttpError(403, "请通过 Lake 群聊的内网邀请链接访问");
      const url = new URL(request.url ?? "/", origin);
      if (url.origin !== origin.origin || !request.url?.startsWith("/")) throw new HttpError(404, "页面不存在");
      if (url.pathname !== "/api/chat") {
        await this.servePage(url.pathname, request.method, response);
        return;
      }
      const share = this.authenticate(request);
      const group = this.group(share.projectId, share.sessionId);
      // Keep the thread stable across restarts without storing the source IP.
      const threadId = createHmac("sha256", share.id).update(sourceAddress).digest("hex");
      const expectedThread = request.headers["x-lake-chat-thread"];
      if (expectedThread !== undefined && expectedThread !== threadId)
        throw new HttpError(409, "浏览器会话已切换，请在当前会话重试");
      if (request.method === "GET") {
        const page = this.superagent.gatewayMessages(share.id, { threadId, cursor: url.searchParams.get("cursor") ?? undefined });
        const pilotView = this.store.view(share.sessionId);
        const timings = new Map(pilotView.replyTimings?.map(timing => [timing.messageId, timing]));
        const roster = group.roleIds.flatMap(roleId => {
          const role = this.store.get<{ name: string; projectId: string; avatarId?: LakeAvatarName; deletedAt?: string }>("superRoles", roleId);
          return role?.projectId === share.projectId && !role.deletedAt
            ? [{ roleId, roleName: role.name, avatarId: role.avatarId }] : [];
        });
        const view: BrowserGroupChat = {
          threadId,
          title: this.store.session(share.sessionId).title,
          members: roster.map(member => member.roleName),
          roster,
          turns: page.messages.map(message => {
            const timing = timings.get(message.instructionId);
            const { pilot, workers, activityByReport } = this.superagent.browserGroupProgress(message, pilotView, timing);
            const elapsedMs = timing?.status === "completed" ? Date.parse(timing.finishedAt) - Date.parse(timing.startedAt) : NaN;
            const pilotDuration = Number.isFinite(elapsedMs) && elapsedMs >= 0 ? elapsedMs : undefined;
            return {
              id: message.instructionId,
              text: message.text,
              createdAt: message.createdAt,
              state: message.state === "waiting_approval" || pilot?.status === "waiting_approval" ? "waiting_approval" :
                ["routing", "running"].includes(message.state) ? "pending" :
                ["replied", "waiting_input"].includes(message.state) ? "answered" : "failed",
              timing: timing && {startedAt: timing.startedAt, finishedAt: timing.finishedAt, status: timing.status},
              pilot,
              ...(workers.length && { workers }),
              rounds: message.conversations?.filter(round => round.kind !== "task-summary" && round.sessionId === share.sessionId && round.sourceMessageId === message.instructionId)
                .map(({id, state, createdAt, deadlineAt, summaryRequested, summaryMessageId, members}) => ({
                  id, state, createdAt, deadlineAt, summaryRequested, summaryMessageId,
                  members: members.map(({id, roleId, roleName, avatarId, state}) => ({id, roleId, roleName, avatarId, state})),
                })),
              replies: message.replies.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
                .map(reply => ({
                  ...reply.webMessage,
                  createdAt: reply.createdAt,
                  author: reply.roleName ?? "Pilot",
                  text: reply.text,
                  specialist: reply.specialist,
                  codexActivity: reply.webMessage?.id ? activityByReport.get(reply.webMessage.id) : undefined,
                  durationMs: reply.from === "pilot" && !reply.conversationId ? pilotDuration : reply.durationMs,
                })),
            };
          }),
          nextCursor: page.nextCursor,
        };
        json(response, 200, view);
      } else if (request.method === "POST") {
        response.setHeader("Connection", "close");
        const guard = () => {
          if (this.authenticate(request).id !== share.id) throw new HttpError(401, "邀请链接已换发");
          this.group(share.projectId, share.sessionId);
        };
        const input = await this.readMessage(request);
        const message = await this.superagent.sendBrowserGroupMessage({
          projectId: share.projectId, sessionId: share.sessionId, shareId: share.id, threadId,
        }, input, guard);
        json(response, 202, { id: message.id });
      } else throw new HttpError(405, "不支持此群聊请求");
    } catch (error) {
      if (!response.headersSent) {
        json(response, error instanceof HttpError ? error.status : 500,
          { error: error instanceof HttpError ? error.message : "群聊服务暂时不可用" });
      } else response.end();
    }
  }

  private async servePage(path: string, method: string | undefined, response: ServerResponse) {
    const entry = path === "/";
    const providerIcon = /^\/providers\/(?:openai|claude|antigravity)\.svg$/.test(path);
    const type = entry ? "text/html; charset=utf-8" : providerIcon ? "image/svg+xml" : assetTypes[extname(path)];
    if (!entry && !providerIcon && (!type || !/^\/assets\/[\w.-]+$/.test(path))) throw new HttpError(404, "页面不存在");
    if (method !== "GET" && method !== "HEAD") throw new HttpError(405, "不支持此页面请求");
    const root = await realpath(this.staticRoot);
    const file = await realpath(join(root, entry ? "group-chat.html" : path.slice(1))).catch(() => undefined);
    if (!file?.startsWith(root + sep)) throw new HttpError(404, "页面不存在");
    const data = method === "HEAD" ? undefined : await readFile(file);
    response.writeHead(200, { "Content-Type": type });
    response.end(data);
  }

  async close() {
    this.closed = true;
    await this.starting?.catch(() => {});
    await this.stopListener();
  }

  private async stopListener() {
    const listener = this.listener;
    this.listener = undefined;
    this.origin = undefined;
    if (!listener) return;
    await new Promise<void>(resolve => {
      listener.close(() => resolve());
      listener.closeAllConnections();
    });
  }
}
