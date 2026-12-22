import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { privateFileAccess } from "./private-files";
import { HttpError, privateDirectory } from "./store";

export const WEB_SESSION_COOKIE = "lake_web_session";
export const MIN_WEB_PASSWORD_LENGTH = 12;
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_LIMIT = 32;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;
const LOGIN_BLOCK_MS = 60 * 1000;
type Session = { expiresAt: number; passwordTag: string };

function scryptAsync(password: string, salt: Buffer, length: number): Promise<Buffer> {
  return new Promise((resolveKey, reject) => {
    scrypt(password, salt, length, (error, key) => (error ? reject(error) : resolveKey(key)));
  });
}

export function isLoopbackHost(host: string): boolean {
  const value = host.trim().toLowerCase().replace(/^\[(.*)\]$/, "$1");
  return value === "localhost" || value === "::1" || value.startsWith("127.");
}

/** Accept only explicit http(s) origins; credentials, paths and queries are rejected. */
export function parsePublicOrigin(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("无效的 --public-origin 地址");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username || url.password || url.pathname !== "/" || url.search || url.hash
  )
    throw new Error("--public-origin 必须只包含协议、主机和可选端口，例如 https://lake.example.com");
  return url.origin;
}

function cookieValue(header: string | undefined, name: string): string {
  if (!header) return "";
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const index = trimmed.indexOf("=");
    if (index > 0 && trimmed.slice(0, index) === name) return trimmed.slice(index + 1);
  }
  return "";
}

function hostMatchesOrigin(hostHeader: string | undefined, origin: string): boolean {
  if (!hostHeader || !/^[A-Za-z0-9._\-:\[\]]+$/.test(hostHeader)) return false;
  try {
    const expected = new URL(origin);
    const parsed = new URL(`${expected.protocol}//${hostHeader}`);
    return parsed.host === expected.host && !parsed.username && !parsed.password &&
      parsed.pathname === "/" && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

async function readPasswordFile(file: string): Promise<string> {
  const path = resolve(file);
  const info = await lstat(path);
  if (!info.isFile() || !privateFileAccess(path, info))
    throw new Error("Web 管理员密码文件必须是当前用户的私有普通文件（权限 0600）");
  if (info.size > 4096) throw new Error("Web 管理员密码文件过大");
  let text = await readFile(path, "utf8");
  if (text.endsWith("\r\n")) text = text.slice(0, -2);
  else if (text.endsWith("\n")) text = text.slice(0, -1);
  if (/[\r\n]/.test(text)) throw new Error("Web 管理员密码文件只能包含一行密码");
  if (Array.from(text).length < MIN_WEB_PASSWORD_LENGTH)
    throw new Error(`Web 管理员密码至少需要 ${MIN_WEB_PASSWORD_LENGTH} 个字符`);
  return text;
}

async function privateTextFile(file: string, maximum: number): Promise<string | undefined> {
  try {
    const info = await lstat(file);
    if (!info.isFile() || !privateFileAccess(file, info) || info.size > maximum)
      throw new Error("Lake Web 会话记录必须是当前用户的私有普通文件");
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function writePrivateFile(file: string, content: string, directory: string) {
  const pending = join(directory, `.web-state-${randomBytes(8).toString("hex")}`);
  const handle = await open(pending, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
  try {
    await handle.writeFile(content);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(pending, file);
  } catch (error) {
    await unlink(pending).catch(() => {});
    throw error;
  }
}

async function loadOrCreateSessionKey(home: string): Promise<Buffer> {
  const directory = join(home, "secrets");
  await privateDirectory(directory);
  const file = join(directory, "web-session.key");
  const text = await privateTextFile(file, 256);
  if (text !== undefined) {
    const trimmed = text.trim();
    if (!/^[0-9a-f]{64}$/.test(trimmed))
      throw new Error("Lake Web 会话密钥无效；删除该文件后重启可重新生成");
    return Buffer.from(trimmed, "hex");
  }
  const key = randomBytes(32);
  await writePrivateFile(file, key.toString("hex") + "\n", directory);
  return key;
}

type Attempt = { times: number[]; blockedUntil: number };

/** Browser-facing authentication for the standalone self-hosted Web edition.
 * Desktop/local runs keep the per-process random token; configuring an admin
 * password adds a login form, revocable server-side sessions, strict
 * Host/Origin checks and private state under the Lake Home. */
export class WebAuth {
  private allowedOrigins = new Set<string>();
  private attempts = new Map<string, Attempt>();
  private sessions = new Map<string, Session>();

  private constructor(
    private readonly salt: Buffer | undefined,
    private readonly hash: Buffer | undefined,
    private readonly passwordTag: string | undefined,
    private readonly sessionDirectory: string | undefined,
    private readonly sessionFile: string | undefined,
    readonly publicOrigin: string | undefined,
  ) {}

  static async create(options: { home: string; passwordFile?: string; publicOrigin?: string }) {
    const publicOrigin = options.publicOrigin ? parsePublicOrigin(options.publicOrigin) : undefined;
    if (!options.passwordFile)
      return new WebAuth(undefined, undefined, undefined, undefined, undefined, publicOrigin);
    const password = await readPasswordFile(options.passwordFile);
    const sessionKey = await loadOrCreateSessionKey(options.home);
    const salt = randomBytes(16);
    const hash = await scryptAsync(password, salt, 32);
    // Changing the password changes this tag and invalidates old sessions.
    const passwordDigest = createHash("sha256").update(password, "utf8").digest();
    const passwordTag = createHmac("sha256", sessionKey).update(passwordDigest).digest("hex");
    const sessionDirectory = join(options.home, "secrets");
    const sessionFile = join(sessionDirectory, "web-sessions.json");
    const auth = new WebAuth(salt, hash, passwordTag, sessionDirectory, sessionFile, publicOrigin);
    await auth.loadSessions();
    return auth;
  }

  get passwordMode() {
    return !!this.hash;
  }

  get cookieSecure() {
    return this.publicOrigin?.startsWith("https://") === true;
  }

  configureOrigins(localOrigin: string | undefined, publicOrigin: string | undefined) {
    this.allowedOrigins = new Set(
      [localOrigin, publicOrigin, this.publicOrigin].filter((value): value is string => !!value),
    );
  }

  assertHost(hostHeader: string | undefined) {
    if (!this.passwordMode) return;
    for (const origin of this.allowedOrigins) {
      if (hostMatchesOrigin(hostHeader, origin)) return;
    }
    throw new HttpError(403, "请求主机不受信任");
  }

  assertOrigin(originHeader: string | undefined) {
    if (!this.passwordMode) return;
    if (!originHeader) return;
    if (!this.allowedOrigins.has(originHeader)) throw new HttpError(403, "请求来源不受信任");
  }

  private async loadSessions() {
    if (!this.sessionFile || !this.passwordTag) return;
    const passwordTag = this.passwordTag;
    const text = await privateTextFile(this.sessionFile, 1024 * 1024);
    if (text === undefined) return;
    let stored: unknown;
    try {
      stored = JSON.parse(text);
    } catch {
      stored = null;
    }
    const sessions = (stored as { sessions?: Record<string, unknown> } | null)?.sessions;
    if (!stored || typeof stored !== "object" || !sessions || typeof sessions !== "object" || Array.isArray(sessions))
      throw new Error("Lake Web 会话记录无效；删除 secrets/web-sessions.json 可退出全部登录");
    const now = Date.now();
    for (const [idHash, value] of Object.entries(sessions)) {
      const entry = value as Partial<Session> | null;
      if (!/^[0-9a-f]{64}$/.test(idHash) || !entry ||
          typeof entry.expiresAt !== "number" || !Number.isFinite(entry.expiresAt) ||
          entry.expiresAt <= now || entry.passwordTag !== passwordTag)
        continue;
      this.sessions.set(idHash, { expiresAt: entry.expiresAt, passwordTag });
    }
  }

  private async persistSessions() {
    if (!this.sessionFile || !this.sessionDirectory || !this.passwordTag) return;
    const sessions = Object.fromEntries(this.sessions);
    await writePrivateFile(this.sessionFile, JSON.stringify({ version: 1, sessions }), this.sessionDirectory);
  }

  private hashSessionId(value: string) {
    return createHash("sha256").update(value).digest("hex");
  }

  private pruneAttempts(now: number) {
    if (this.attempts.size < 512) return;
    for (const [key, entry] of this.attempts) {
      if (entry.blockedUntil <= now && entry.times.every(time => now - time >= LOGIN_WINDOW_MS))
        this.attempts.delete(key);
    }
    while (this.attempts.size >= 1024) {
      const oldest = this.attempts.keys().next().value;
      if (oldest === undefined) break;
      this.attempts.delete(oldest);
    }
  }

  async verifyPassword(password: string, clientKey: string) {
    if (!this.hash || !this.salt) throw new HttpError(404, "此服务未启用密码登录");
    const now = Date.now();
    const entry = this.attempts.get(clientKey);
    if (entry && entry.blockedUntil > now)
      return { ok: false as const, retryAfterSeconds: Math.ceil((entry.blockedUntil - now) / 1000) };
    const actual = await scryptAsync(password, this.salt, this.hash.length);
    if (actual.length === this.hash.length && timingSafeEqual(actual, this.hash)) {
      this.attempts.delete(clientKey);
      return { ok: true as const };
    }
    const times = (entry?.times ?? []).filter(time => now - time < LOGIN_WINDOW_MS);
    times.push(now);
    if (times.length >= LOGIN_MAX_FAILURES) {
      this.attempts.set(clientKey, { times: [], blockedUntil: now + LOGIN_BLOCK_MS });
      this.pruneAttempts(now);
      return { ok: false as const, retryAfterSeconds: Math.ceil(LOGIN_BLOCK_MS / 1000) };
    }
    this.attempts.set(clientKey, { times, blockedUntil: 0 });
    this.pruneAttempts(now);
    return { ok: false as const };
  }

  async createSessionCookie(now = Date.now()) {
    if (!this.passwordMode || !this.passwordTag)
      throw new HttpError(404, "此服务未启用密码登录");
    for (const [idHash, entry] of this.sessions)
      if (entry.expiresAt <= now) this.sessions.delete(idHash);
    while (this.sessions.size >= SESSION_LIMIT) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
    const value = randomBytes(32).toString("base64url");
    const idHash = this.hashSessionId(value);
    const session = { expiresAt: now + SESSION_MS, passwordTag: this.passwordTag };
    this.sessions.set(idHash, session);
    try {
      await this.persistSessions();
    } catch (error) {
      this.sessions.delete(idHash);
      throw error;
    }
    return `${WEB_SESSION_COOKIE}=${value}; Max-Age=${Math.floor(SESSION_MS / 1000)}; Path=/; HttpOnly; SameSite=Lax${this.cookieSecure ? "; Secure" : ""}`;
  }

  sessionValid(cookieHeader: string | undefined, now = Date.now()) {
    if (!this.passwordTag) return false;
    const value = cookieValue(cookieHeader, WEB_SESSION_COOKIE);
    if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
    const entry = this.sessions.get(this.hashSessionId(value));
    return !!entry && entry.expiresAt > now && entry.passwordTag === this.passwordTag;
  }

  async revokeSession(cookieHeader: string | undefined) {
    if (!this.passwordTag) return false;
    const value = cookieValue(cookieHeader, WEB_SESSION_COOKIE);
    if (!/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
    const idHash = this.hashSessionId(value);
    const entry = this.sessions.get(idHash);
    if (!entry) return false;
    this.sessions.delete(idHash);
    try {
      await this.persistSessions();
    } catch (error) {
      this.sessions.set(idHash, entry);
      throw error;
    }
    return true;
  }

  clearSessionCookie() {
    return `${WEB_SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${this.cookieSecure ? "; Secure" : ""}`;
  }
}
