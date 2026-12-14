import { privateFileAccess } from "./private-files";
import {
  lstatSync,
  realpathSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { resolve, join, sep, isAbsolute } from "node:path";
import { createConnection } from "mysql2";
import { Client } from "pg";
import { createClient } from "@redis/client";
import type {
  GrafanaReadInput,
  Resource,
  ResourceTreeNode,
} from "../../web-agent/shared/contracts";
import { LakeStore, HttpError, id, now } from "./store";
import type { LakeSecurity } from "./security";
import { digest, text } from "./tasks";
import { kubeconfigLimit, normalizeKubernetesSettings, testKubernetesConnection } from "./kubernetes";
import { GrafanaClient, redactGrafanaJson } from "./grafana";
import type { LakeEventReceiver } from "./event-receiver";
import { grafanaIngressPath } from "./grafana-ingress";

export const serviceResourceKinds = [
  "database",
  "redis",
  "apisix",
  "prometheus",
  "victoriametrics",
  "kubernetes",
  "grafana",
];
const secretKeys = ["password", "token", "apiKey", "kubeconfig"] as const;
type Settings = Record<string, any>;
type Secrets = Partial<Record<(typeof secretKeys)[number], string>>;
const integer = (value: any, fallback: number, min: number, max: number) => {
  const n = value ?? fallback;
  if (!Number.isSafeInteger(n) || n < min || n > max)
    throw new HttpError(400, "端口或数据库编号无效");
  return n as number;
};
const field = (value: any, name: string, max = 256) => {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > max || /[\r\n\0]/.test(value))
    throw new HttpError(400, `${name}格式无效`);
  return value.trim();
};
const loopbackHost = (host: string) => {
  const hostname = host.replace(/\.$/, '');
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(hostname) || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]+\]$/.test(hostname);
};
export function isServiceKind(kind: string, settings?: Settings) {
  return (
    serviceResourceKinds.includes(kind) &&
    (kind !== "database" || ["mysql", "postgres"].includes(settings?.driver))
  );
}

/** Items configuration is not a connectivity observation or an execution grant. */
export class LakeServiceResources {
  private probes = new Set<AbortController>();
  private grafanaReads = new Set<AbortController>();
  private grafanaInjections = new Map<string, AbortController>();
  constructor(
    readonly store: LakeStore,
    readonly security: LakeSecurity,
    readonly registerSecret: (value: string) => void,
    private readonly redact: (value: string) => string = value => value,
  ) {
    this.cleanupCredentials();
  }
  private cleanupCredentials() {
    try {
      for (const entry of this.store.list<{ ref: string }>(
        "serviceSecretCleanup",
      )) {
        if (!/^(?:service|mysql)-[a-f0-9-]+\.json$/.test(entry.ref)) continue;
        if (
          this.store
            .list<Resource>("resources")
            .some(
              (resource) =>
                resource.settings?.credentialRef === entry.ref ||
                resource.ssh?.credentialRef === entry.ref,
            ) ||
          this.store.list<string>("providerCredentialRefs").includes(entry.ref)
        )
          continue;
        try {
          unlinkSync(this.privateFile(entry.ref));
          this.store.delete("serviceSecretCleanup", entry.ref);
        } catch {
          try {
            lstatSync(join(this.store.home, "secrets", entry.ref));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT")
              this.store.delete("serviceSecretCleanup", entry.ref);
          }
        }
      }
    } catch {
      /* Keep durable cleanup intents; never roll back a committed connection. */
    }
  }
  private privateFile(ref: string) {
    const root = join(this.store.home, "secrets"),
      path = isAbsolute(ref) ? ref : resolve(root, ref);
    try {
      const dir = lstatSync(root),
        file = lstatSync(path);
      if (
        !dir.isDirectory() ||
        !privateFileAccess(root, dir) ||
        !file.isFile() ||
        !privateFileAccess(path, file) ||
        file.size > 6 * kubeconfigLimit ||
        !path.startsWith(root + sep) ||
        !realpathSync(path).startsWith(realpathSync(root) + sep)
      )
        throw new Error();
      return path;
    } catch {
      throw new HttpError(409, "资源凭据须为当前 Lake Home 内的私有文件");
    }
  }
  private readSecrets(ref?: unknown): Secrets {
    if (ref === undefined || ref === "") return {};
    if (typeof ref !== "string") throw new HttpError(409, "资源凭据引用无效");
    try {
      const value = JSON.parse(readFileSync(this.privateFile(ref), "utf8"));
      if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        Object.keys(value).some(
          (key) => ![...secretKeys, "username"].includes(key as any),
        )
      )
        throw new Error();
      const result: Secrets = {};
      for (const key of secretKeys)
        if (value[key] !== undefined) {
          if (
            typeof value[key] !== "string" ||
            Buffer.byteLength(value[key]) > (key === "kubeconfig" ? kubeconfigLimit : 16384) ||
            (key === "kubeconfig" ? /\0/ : /[\r\n\0]/).test(value[key])
          )
            throw new Error();
          result[key] = value[key];
          this.registerSecret(value[key]);
        }
      return result;
    } catch {
      throw new HttpError(409, "资源凭据不可用，请重新填写");
    }
  }
  private parse(kind: string, input: Settings, previous?: Settings, allowIncomplete = false) {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      JSON.stringify(input).length > (kind === "kubernetes" ? 6 * kubeconfigLimit : 65536)
    )
      throw new HttpError(400, "资源配置无效");
    const allowed =
      kind === "database"
        ? ["driver", "host", "port", "username", "database", "tls", "sslmode"]
        : kind === "redis"
          ? ["host", "port", "username", "db", "tls"]
          : kind === "kubernetes"
            ? ["endpoint", "context", "namespace", "authMethod", "requestTimeout", "tlsMode"]
          : kind === "apisix" || kind === "grafana"
            ? ["endpoint"]
            : ["endpoint", "username", "authMethod"];
    if (
      !serviceResourceKinds.includes(kind) ||
      Object.keys(input).some(
        (key) =>
          ![
            ...allowed,
            ...secretKeys,
            "credentialRef",
            "clearCredential",
          ].includes(key),
      )
    )
      throw new HttpError(400, "不支持的资源配置字段");
    if (
      input.credentialRef !== undefined &&
      (!previous?.credentialRef ||
        input.credentialRef !== previous.credentialRef)
    )
      throw new HttpError(400, "请填写凭据，不接受其他资源的凭据引用");
    if (
      input.clearCredential !== undefined &&
      typeof input.clearCredential !== "boolean"
    )
      throw new HttpError(400, "清除凭据选项无效");
    if (kind === "kubernetes") return this.parseKubernetes(input, previous, allowIncomplete);
    const draft = allowIncomplete && kind === "grafana" && !previous?.credentialRef && input.token === undefined;
    const value = { ...previous, ...input },
      config: Settings = {};
    if (kind === "database") {
      if (
        !["mysql", "postgres"].includes(value.driver) ||
        (previous?.driver && value.driver !== previous.driver)
      )
        throw new HttpError(400, "数据库类型无效，不能更换已有资源的类型");
      config.driver = value.driver;
    }
    if (kind === "database" || kind === "redis") {
      config.host = field(value.host, "主机地址", 253);
      if (!config.host || !/^\[?[a-zA-Z0-9_:.-]+\]?$/.test(config.host))
        throw new HttpError(400, "请填写有效的主机名或 IP");
      config.port = integer(
        value.port,
        kind === "redis" ? 6379 : value.driver === "mysql" ? 3306 : 5432,
        1,
        65535,
      );
      config.username = field(value.username, "用户名");
      if (kind === "database" && !config.username)
        throw new HttpError(400, "请填写数据库用户名");
      if (value.tls !== undefined && typeof value.tls !== "boolean")
        throw new HttpError(400, "TLS 配置无效");
      config.tls = value.tls ?? kind !== "redis";
      if (kind === "redis") config.db = integer(value.db, 0, 0, 65535);
      else {
        config.database = field(value.database, "数据库名称");
        config.sslmode = config.tls ? "verify-full" : "disable";
        if (input.sslmode !== undefined && input.sslmode !== config.sslmode)
          throw new HttpError(400, "TLS 配置与证书验证方式不一致");
      }
    } else {
      const endpoint = field(value.endpoint, "端点", 2048);
      if (endpoint || !draft) {
        let url: URL;
        try {
          url = new URL(endpoint);
        } catch {
          throw new HttpError(400, "请填写有效的 HTTP(S) 端点");
        }
        if (
          !["http:", "https:"].includes(url.protocol) ||
          !url.hostname ||
          url.username ||
          url.password ||
          /[?#\\\s]/.test(endpoint) ||
          (url.port && (!Number(url.port) || Number(url.port) > 65535))
        )
          throw new HttpError(400, "端点不能包含凭据、查询参数或片段");
        config.endpoint = url.href.replace(/\/$/, "");
      }
      if (kind !== "apisix" && kind !== "grafana") config.username = field(value.username, "用户名");
    }
    let secrets = input.clearCredential
      ? {}
      : this.readSecrets(previous?.credentialRef);
    for (const key of secretKeys)
      if (input[key] !== undefined) {
        if (
          typeof input[key] !== "string" ||
          input[key].length > 16384 ||
          /[\r\n\0]/.test(input[key])
        )
          throw new HttpError(400, "凭据格式无效");
        if (input[key]) secrets = { ...secrets, [key]: input[key] };
      }
    if (["prometheus", "victoriametrics"].includes(kind)) {
      config.authMethod =
        value.authMethod ??
        (secrets.token ? "bearer" : config.username ? "basic" : "none");
      if (!["none", "basic", "bearer"].includes(config.authMethod))
        throw new HttpError(400, "不支持的认证方式");
      if (config.authMethod === "none") {
        if (input.password || input.token || config.username)
          throw new HttpError(400, "无需认证时不能提供认证信息");
        secrets = {};
      }
      if (
        (config.authMethod === "basic" && !config.username) ||
        (config.authMethod === "bearer" && !secrets.token)
      )
        throw new HttpError(400, "请填写完整的认证信息");
    }
    if (kind === "grafana") {
      if ((!secrets.token && !draft) || (secrets.token && /\s/.test(secrets.token)))
        throw new HttpError(400, "请填写 Grafana 服务账号令牌");
      if (previous?.endpoint && previous.endpoint !== config.endpoint && !input.token)
        throw new HttpError(400, "Grafana 地址已变更，请填写该地址的服务账号令牌");
    }
    const allowedSecrets =
      kind === "apisix"
        ? ["apiKey"]
        : kind === "grafana"
          ? ["token"]
          : ["prometheus", "victoriametrics"].includes(kind)
          ? ["password", "token"]
          : ["password"];
    if (
      Object.keys(secrets).some((key) => !allowedSecrets.includes(key)) ||
      (secrets.password && secrets.token) ||
      (secrets.token && config.username) ||
      (secrets.password && !config.username && kind !== "redis")
    )
      throw new HttpError(400, "认证方式不一致，请清除旧凭据后重新填写");
    // Reject nonempty credential fields that do not belong to this type, even
    // when no file was created. Empty unrelated UI fields remain harmless.
    if (secretKeys.some((key) => input[key] && !allowedSecrets.includes(key)))
      throw new HttpError(400, "该资源不支持此凭据类型");
    for (const value of Object.values(secrets)) this.registerSecret(value!);
    return { config, secrets, draft };
  }
  private parseKubernetes(input: Settings, previous: Settings | undefined, allowIncomplete: boolean) {
    const value = { ...previous, ...input };
    const method = value.authMethod ?? (allowIncomplete && !previous?.credentialRef ? "kubeconfig" : "token");
    if (Object.hasOwn(input, "password") || Object.hasOwn(input, "apiKey"))
      throw new HttpError(400, "Kubernetes 仅接受 Token 或 Kubeconfig 凭据");
    let secrets: Secrets = input.clearCredential || (previous?.authMethod ?? "token") !== method ? {} : this.readSecrets(previous?.credentialRef);
    for (const key of ["token", "kubeconfig"] as const) if (input[key] !== undefined) {
      if (typeof input[key] !== "string" || Buffer.byteLength(input[key]) > (key === "kubeconfig" ? kubeconfigLimit : 16384) ||
          (key === "kubeconfig" ? /\0/ : /[\r\n\0]/).test(input[key])) throw new HttpError(400, "Kubernetes 凭据格式无效");
      if (input[key]) secrets = { ...secrets, [key]: input[key] };
    }
    const key = method === "kubeconfig" ? "kubeconfig" : "token";
    if (Object.keys(secrets).some(name => name !== key)) throw new HttpError(400, "Kubernetes 认证方式与凭据不一致");
    const draft = allowIncomplete && !previous?.credentialRef && !secrets[key];
    const config = normalizeKubernetesSettings({ ...value, authMethod: method }, secrets, this.registerSecret, draft);
    return { config, secrets, draft };
  }
  /** Migration-only adoption of an exact private Dev reference. Never creates
   * a credential, weakens TLS or accepts credentials from an HTTP request. */
  configuration(kind: string, input: Settings) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || secretKeys.some(key => input[key] !== undefined) || input.clearCredential !== undefined)
      throw new HttpError(400, '旧资源配置不能包含内联凭据或清除动作');
    const normalized = {...input};
    if (kind === 'database') {
      if (input.driver !== 'postgres') throw new HttpError(400, '此迁移仅适用于 PostgreSQL');
      if (input.sslmode !== undefined && !['disable', 'verify-full'].includes(input.sslmode))
        throw new HttpError(409, '旧 PostgreSQL TLS 模式需要专用适配，未更改原连接');
      if (input.sslmode !== undefined) normalized.tls = input.sslmode !== 'disable';
    } else if (kind !== 'redis') throw new HttpError(400, '不支持的旧服务资源类型');
    const {config} = this.parse(kind, normalized, normalized);
    if (input.credentialRef) { this.readSecrets(input.credentialRef); config.credentialRef = input.credentialRef; }
    return config;
  }
  prepare(kind: string, input: Settings, previous?: Settings, allowIncomplete = false) {
    const { config, secrets, draft } = this.parse(kind, input, previous, allowIncomplete);
    let created: string | undefined;
    if (Object.keys(secrets).length) {
      if (
        previous?.credentialRef &&
        !input.clearCredential &&
        digest(secrets) === digest(this.readSecrets(previous.credentialRef))
      )
        config.credentialRef = previous.credentialRef;
      else {
        const root = join(this.store.home, "secrets");
        mkdirSync(root, { recursive: true, mode: 0o700 });
        const dir = lstatSync(root);
        if (
          !dir.isDirectory() || !privateFileAccess(root, dir)
        )
          throw new HttpError(409, "Lake 凭据目录权限无效");
        const ref = "service-" + id() + ".json";
        created = join(root, ref);
        writeFileSync(created, JSON.stringify(secrets), {
          mode: 0o600,
          flag: "wx",
        });
        config.credentialRef = ref;
      }
    }
    return {
      settings: config,
      draft,
      rollback: () => {
        if (created) {
          unlinkSync(created);
          created = undefined;
        }
      },
    };
  }
  /** Internal prepared-plan validation. HTTP callers still cannot borrow refs. */
  validatePrepared(kind: string, settings: Settings) {
    if (secretKeys.some(key => settings[key] !== undefined) || settings.clearCredential !== undefined)
      throw new HttpError(400, '导入计划不能包含内联凭据');
    const {config} = this.parse(kind, {}, settings);
    if (settings.credentialRef) config.credentialRef = settings.credentialRef;
    return config;
  }
  postgresConnection(resource: Resource) {
    if (resource.kind !== "database" || resource.status !== "available" || resource.settings?.driver !== "postgres")
      throw new HttpError(409, "PostgreSQL 连接配置不可用");
    const {config, secrets} = this.parse("database", {}, resource.settings);
    return {
      host: String(config.host).replace(/^\[|\]$/g, ""),
      port: Number(config.port),
      user: String(config.username),
      database: String(config.database || config.username),
      tls: config.tls === true,
      password: secrets.password ?? "",
    };
  }
  create(projectId: string, input: any, allowIncomplete = false) {
    this.security.resourceConfiguration(projectId);
    this.store.project(projectId);
    const name = text(input.name, "资源名称", 160).trim();
    if (!name) throw new HttpError(400, "请填写资源名称");
    const parentId = input.parentId ?? null;
    if (parentId !== null) {
      let cursor: string | null = text(parentId, "parentId", 128);
      const seen = new Set<string>();
      while (cursor) {
        const parent: ResourceTreeNode | undefined = this.store.get(
          "tree",
          cursor,
        );
        if (
          seen.has(cursor) ||
          !parent ||
          parent.projectId !== projectId ||
          parent.kind !== "folder"
        )
          throw new HttpError(400, "目标目录不属于当前项目或目录层级无效");
        seen.add(cursor);
        cursor = parent.parentId;
      }
    }
    const prepared = this.prepare(input.kind, input.settings, undefined, allowIncomplete);
    try {
      return this.store.transaction(() => {
        const resource: Resource = {
          id: id(),
          projectId,
          name,
          kind: input.kind,
          description: "",
          status: prepared.draft ? "unavailable" : "available",
          settings: prepared.settings,
          configurationRevision: 1,
        };
        const siblings = this.store
          .list<ResourceTreeNode>("tree")
          .filter((n) => n.projectId === projectId && n.parentId === parentId);
        this.store.put("resources", resource.id, resource);
        this.store.put("resourceRevisions", resource.id, 1);
        this.store.put("tree", resource.id, {
          id: resource.id,
          projectId,
          parentId,
          resourceId: resource.id,
          name,
          kind: "resource",
          position:
            Math.max(
              -1,
              ...siblings.map((n) => n.position).filter(Number.isFinite),
            ) + 1,
        });
        return resource;
      });
    } catch (error) {
      prepared.rollback();
      throw error;
    }
  }
  update(resource: Resource, input: any, allowIncomplete = false) {
    this.security.resourceConfiguration(resource.projectId, resource.id);
    const needsSetup = !resource.settings?.credentialRef && (
      resource.kind === "grafana" || (resource.kind === "kubernetes" && resource.status === "unavailable"));
    const prepared = input.settings
      ? this.prepare(resource.kind, input.settings, resource.settings, allowIncomplete && needsSetup)
      : undefined;
    try {
      const result = this.store.transaction(() => {
        const next: Resource = {
          ...resource,
          name:
            input.name === undefined
              ? resource.name
              : text(input.name, "资源名称", 160).trim(),
          settings: prepared?.settings ?? resource.settings,
          status: needsSetup && prepared ? (prepared.draft ? "unavailable" : "available") : resource.status,
        };
        if (!next.name) throw new HttpError(400, "请填写资源名称");
        if (prepared && digest(next.settings) !== digest(resource.settings))
          this.store.put(
            "resourceRevisions",
            resource.id,
            (this.store.get<number>("resourceRevisions", resource.id) ?? 1) + 1,
          );
        next.configurationRevision =
          this.store.get<number>("resourceRevisions", resource.id) ?? 1;
        this.store.put("resources", resource.id, next);
        const oldRef = resource.settings?.credentialRef;
        if (
          typeof oldRef === "string" &&
          oldRef !== next.settings?.credentialRef &&
          /^(?:service|mysql)-[a-f0-9-]+\.json$/.test(oldRef)
        )
          this.store.put("serviceSecretCleanup", oldRef, { ref: oldRef });
        for (const node of this.store.list<ResourceTreeNode>("tree"))
          if (node.resourceId === resource.id)
            this.store.put("tree", node.id, { ...node, name: next.name });
        return next;
      });
      this.cleanupCredentials();
      return result;
    } catch (error) {
      prepared?.rollback();
      throw error;
    }
  }
  async test(projectId: string, input: any, signal?: AbortSignal) {
    this.store.project(projectId);
    const saved = input.resourceId
      ? this.store.require<Resource>(
          "resources",
          text(input.resourceId, "resourceId", 128),
        )
      : undefined;
    if (saved && (saved.projectId !== projectId || saved.kind !== input.kind))
      throw new HttpError(404, "当前项目中未找到此资源");
    const capability = input.kind === "kubernetes" ? "cluster.read" : ["database", "redis"].includes(input.kind) ? "db.read" : "network.fetch";
    const policyPin = this.security.resourceConfiguration(projectId, saved?.id, capability);
    const validatePolicy = () => {
      if (this.security.resourceConfiguration(projectId, saved?.id, capability) !== policyPin)
        throw new HttpError(409, "资源策略已变化，请重新测试");
    };
    const credentialState = saved
      ? digest(this.readSecrets(saved.settings?.credentialRef))
      : undefined;
    const revision = saved
      ? (this.store.get<number>("resourceRevisions", saved.id) ?? 1)
      : undefined;
    if (saved && input.revision !== revision)
      throw new HttpError(409, "资源配置已变化，请刷新后测试");
    const { config, secrets } = this.parse(
        input.kind,
        input.settings ?? {},
        saved?.settings,
      ),
      controller = new AbortController();
    if (this.probes.size >= 4)
      throw new HttpError(429, "连接测试进行中，请稍后重试");
    this.probes.add(controller);
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    let policyFailure: unknown;
    let observation: Awaited<ReturnType<typeof testKubernetesConnection>> | undefined;
    let grafanaMessage: string | undefined;
    const timeout = setTimeout(abort, input.kind === "kubernetes" ? config.requestTimeout * 1000 : 8000),
      guard = setInterval(() => {
        try {
          validatePolicy();
        } catch (error) {
          policyFailure = error;
          abort();
        }
      }, 200);
    let close = () => {};
    try {
      controller.signal.throwIfAborted();
      const stop = new Promise<never>((_, reject) =>
        controller.signal.addEventListener(
          "abort",
          () => {
            close();
            reject(policyFailure ?? new HttpError(408, "连接测试已取消或超时"));
          },
          { once: true },
        ),
      );
      await Promise.race([
        stop,
        (async () => {
          const host = String(config.host ?? "").replace(/^\[|\]$/g, "");
          if (input.kind === "kubernetes") {
            observation = await testKubernetesConnection(config, secrets, controller.signal, this.registerSecret);
          } else if (input.kind === "grafana") {
            grafanaMessage = await new GrafanaClient(config.endpoint, secrets.token!, controller.signal, validatePolicy).test();
          } else if (input.kind === "database" && config.driver === "mysql") {
            const connection = createConnection({
              host,
              port: config.port,
              user: config.username,
              password: secrets.password ?? "",
              database: config.database || undefined,
              ssl: config.tls ? { rejectUnauthorized: true } : undefined,
              connectTimeout: 5000,
              multipleStatements: false,
            });
            connection.on("error", () => {});
            close = () => connection.destroy();
            await new Promise<void>((ok, fail) =>
              connection.query(
                { sql: "SELECT 1 AS lake_connection_test", timeout: 5000 },
                (error) => (error ? fail(error) : ok()),
              ),
            );
          } else if (input.kind === "database") {
            const client = new Client({
              host,
              port: config.port,
              user: config.username,
              password: async () => secrets.password ?? "",
              database: config.database || config.username,
              ssl: config.tls ? { rejectUnauthorized: true } : false,
              connectionTimeoutMillis: 5000,
              query_timeout: 5000,
              statement_timeout: 5000,
              application_name: "Lake connection test",
              options: "-c default_transaction_read_only=on",
              fallback_application_name: "Lake",
            });
            client.on("error", () => {});
            close = () => {
              void client.end().catch(() => {});
            };
            await client.connect();
            await client.query("SELECT 1 AS lake_connection_test");
          } else if (input.kind === "redis") {
            const client = createClient({
              // AUTH/PING also work on servers predating HELLO and RESP3.
              RESP: 2,
              socket: {
                host,
                port: config.port,
                connectTimeout: 5000,
                reconnectStrategy: false,
                ...(config.tls
                  ? { tls: true as const, rejectUnauthorized: true }
                  : {}),
              },
              username: config.username || undefined,
              password: secrets.password,
              database: config.db,
              disableOfflineQueue: true,
              disableClientInfo: true,
            });
            client.on("error", () => {});
            close = () => {
              if (client.isOpen) client.destroy();
            };
            await client.connect();
            if ((await client.ping()) !== "PONG") throw new Error();
          } else
            await this.testHTTP(input.kind, config, secrets, controller.signal);
        })(),
      ]);
      validatePolicy();
      if (saved) {
        const current = this.store.get<Resource>("resources", saved.id);
        if (
          !current ||
          digest(current.settings) !== digest(saved.settings) ||
          digest(this.readSecrets(current.settings?.credentialRef)) !==
            credentialState ||
          (this.store.get<number>("resourceRevisions", saved.id) ?? 1) !==
            revision
        )
          throw new HttpError(409, "资源配置已变化，请刷新后测试");
      }
      return {
        message: grafanaMessage ? this.redact(grafanaMessage.replaceAll(secrets.token!, '[REDACTED]')) : "连接和认证检查通过；这不代表业务服务整体健康。",
        ...observation,
        protocol: input.kind === "database" ? config.driver : input.kind,
        testedAt: now(),
      };
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const code = String((error as any)?.code ?? "");
      const message = /AUTH|ACCESS_DENIED|28P01|WRONGPASS|NOAUTH/.test(code)
        ? "认证失败，请检查账号或凭据"
        : /CERT|TLS|SSL/.test(code)
          ? "TLS 证书验证失败，请检查证书和主机名"
          : /ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/.test(code)
            ? "无法连接，请检查地址、端口和网络"
            : "连接测试失败，请检查连接配置、认证和服务状态";
      throw new HttpError(502, message);
    } finally {
      clearTimeout(timeout);
      clearInterval(guard);
      signal?.removeEventListener("abort", abort);
      this.probes.delete(controller);
      close();
    }
  }
  close() {
    for (const probe of this.probes) probe.abort();
    for (const read of this.grafanaReads) read.abort();
    for (const injection of this.grafanaInjections.values()) injection.abort();
  }
  private grafanaConnection(resource: Resource) {
    if (resource.kind !== 'grafana' || !resource.settings?.endpoint)
      throw new HttpError(409, '请先配置此 Grafana 的地址和服务账号令牌');
    const {config,secrets} = this.parse('grafana', {}, resource.settings);
    return {endpoint:config.endpoint as string, token:secrets.token!, hash:digest([config.endpoint,secrets.token])};
  }
  revealGrafanaToken(resourceId: string, input: Record<string, unknown>) {
    const {revision} = input;
    if (Object.keys(input).length !== 1 || typeof revision !== 'number' ||
        !Number.isSafeInteger(revision) || revision < 1)
      throw new HttpError(400, 'Grafana 配置版本无效');
    const resource = this.store.require<Resource>('resources', resourceId);
    if (resource.kind !== 'grafana') throw new HttpError(404, 'Grafana 资源不存在');
    this.security.resourceConfiguration(resource.projectId, resourceId);
    if ((this.store.get<number>('resourceRevisions', resourceId) ?? 1) !== revision)
      throw new HttpError(409, 'Grafana 连接配置已变化，请重新打开编辑窗口');
    return {token: this.grafanaConnection(resource).token};
  }
  grafanaRevision(resource: Resource) {
    return this.grafanaConnection(resource).hash;
  }
  async injectGrafanaWebhook(resourceId: string, input: Record<string, unknown>, receiver: LakeEventReceiver,
    deployment: {origin: string; receiverBase?: string}, signal: AbortSignal) {
    const resource = this.store.require<Resource>('resources', resourceId);
    const projectId = resource.projectId;
    const connection = this.grafanaConnection(resource);
    if (Object.keys(input).some(key => key !== 'revision') ||
        !Number.isSafeInteger(input.revision)) throw new HttpError(400, 'Grafana 注入配置无效');
    const policy = this.security.resourceConfiguration(projectId, resourceId, 'network.fetch');
    let sourceRevision: number | undefined;
    const guard = () => {
      signal.throwIfAborted();
      const current = this.store.require<Resource>('resources', resourceId);
      if (current.projectId !== projectId || (this.store.get<number>('resourceRevisions', resourceId) ?? 1) !== input.revision ||
          this.grafanaRevision(current) !== connection.hash)
        throw new HttpError(409, 'Grafana 连接配置已变化，请刷新后重新注入');
      if (this.security.resourceConfiguration(projectId, resourceId, 'network.fetch') !== policy)
        throw new HttpError(409, 'Grafana 项目权限已变化，请重新注入');
      this.security.network(projectId, connection.endpoint, resourceId);
      if (sourceRevision !== undefined) receiver.checkInjection(resourceId, sourceRevision);
    };
    guard();
    const saved = receiver.resourceSource(resourceId, deployment.origin)?.contactPoint;
    const publishedBase = deployment.receiverBase?.trim() || (saved?.localReceiver ? undefined : saved?.receiverBase);
    const externalBase = publishedBase ? this.grafanaPublishedBase(publishedBase, connection.endpoint) : undefined;
    if (this.grafanaInjections.has(connection.endpoint)) throw new HttpError(409, '此 Grafana 正在写入接入点');
    const controller = new AbortController();
    const requestSignal = AbortSignal.any([controller.signal, signal, AbortSignal.timeout(20000)]);
    this.grafanaInjections.set(connection.endpoint, controller);
    try {
      const client = new GrafanaClient(connection.endpoint, connection.token, requestSignal, guard);
      const resourceHash = digest(resource.id);
      const uid = 'lake-' + resourceHash.slice(0, 30);
      const ingressPath = grafanaIngressPath(resource.id);
      const resourceName = resource.name.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 140);
      const defaultName = saved?.name ?? `Lake · ${resourceName} · ${resourceHash.slice(0, 8)}`;
      const {name, existing} = await client.planContactPoint(uid, defaultName, ingressPath);
      if (name.length > 160 || /[\x00-\x1f\x7f]/.test(name) || this.redact(name) !== name)
        throw new HttpError(409, 'Grafana 接入点名称无效');
      const receiverBase = externalBase ?? await receiver.localReceiverBase(resourceId, connection.endpoint, requestSignal,
        (url, token) => client.testContactPoint(url, token));
      const prepared = await receiver.prepareInjection(resourceId, guard, externalBase ? undefined : receiverBase);
      sourceRevision = prepared.revision;
      await client.provisionContactPoint(uid, name, receiverBase + ingressPath, prepared.token, existing);
      return {source: receiver.recordInjection(resourceId, prepared.revision,
        {uid, name, receiverBase, ...(externalBase ? {} : {localReceiver: true})}, deployment.origin)};
    } finally {
      this.grafanaInjections.delete(connection.endpoint);
    }
  }
  private grafanaPublishedBase(base: string, endpoint: string) {
    let address: URL;
    try { address = new URL(base); }
    catch { throw new HttpError(409, 'Lake 部署的 Grafana 接收地址无效'); }
    if (!['http:', 'https:'].includes(address.protocol) || !address.hostname || address.username || address.password ||
        /[?#\\\s]/.test(base) || base.length > 2048 || address.port === '0' ||
        ['0.0.0.0', '[::]'].includes(address.hostname) || this.redact(address.href) !== address.href)
      throw new HttpError(409, 'Lake 部署的 Grafana 接收地址无效');
    if (loopbackHost(address.hostname) && !loopbackHost(new URL(endpoint).hostname))
      throw new HttpError(409, 'Grafana 在远端，Lake 需要使用 Grafana 可访问的接收地址');
    return address.href.replace(/\/+$/, '');
  }
  async readGrafana(projectId: string, resourceId: string, revision: number, input: GrafanaReadInput, signal?: AbortSignal, authorize?: () => void) {
    const resource = this.store.require<Resource>('resources',resourceId);
    if (resource.projectId !== projectId || resource.kind !== 'grafana')
      throw new HttpError(404, 'Grafana 资源不属于当前项目');
    const policy = authorize ? undefined : this.security.resourceConfiguration(projectId,resourceId,'network.fetch');
    authorize?.();
    const connection = this.grafanaConnection(resource);
    const guard = () => {
      authorize?.();
      if (!authorize && policy !== this.security.resourceConfiguration(projectId,resourceId,'network.fetch'))
        throw new HttpError(409, 'Grafana 访问策略已变化，请重新读取');
      const current = this.store.require<Resource>('resources',resourceId);
      if (current.projectId !== projectId || (this.store.get<number>('resourceRevisions',resourceId) ?? 1) !== revision ||
          this.grafanaRevision(current) !== connection.hash)
        throw new HttpError(409, 'Grafana 资源配置已变化，请刷新后重试');
    };
    guard();
    if (this.grafanaReads.size >= 8) throw new HttpError(429, 'Grafana 查询过多，请稍后重试');
    const controller = new AbortController();
    const requestSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000), ...(signal ? [signal] : [])]);
    this.grafanaReads.add(controller);
    try {
      const value = await new GrafanaClient(connection.endpoint,connection.token,requestSignal,guard).read(input);
      return redactGrafanaJson(value, text => this.redact(text.replaceAll(connection.token,'[REDACTED]'))) as typeof value;
    } finally {
      this.grafanaReads.delete(controller);
    }
  }
  private async testHTTP(
    kind: string,
    config: Settings,
    secrets: Secrets,
    signal: AbortSignal,
  ) {
    const suffix = kind === "apisix" ? "plugins/list" : "query";
    let endpoint = config.endpoint;
    if (kind === "apisix" && !endpoint.endsWith("/apisix/admin"))
      endpoint += "/apisix/admin";
    if (kind !== "apisix" && !endpoint.endsWith("/api/v1"))
      endpoint += "/api/v1";
    const url = new URL(endpoint + "/" + suffix);
    if (kind !== "apisix") url.searchParams.set("query", "1");
    const headers: Record<string, string> = { Accept: "application/json" };
    if (kind === "apisix" && secrets.apiKey)
      headers["X-API-KEY"] = secrets.apiKey;
    else if (secrets.token) headers.Authorization = "Bearer " + secrets.token;
    else if (config.username)
      headers.Authorization =
        "Basic " +
        Buffer.from(config.username + ":" + (secrets.password ?? "")).toString(
          "base64",
        );
    const response = await fetch(url, { signal, headers, redirect: "manual" });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new HttpError(502, "测试地址发生重定向，请填写准确服务地址后重试");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new HttpError(
        502,
        response.status === 401 || response.status === 403
          ? "认证失败或没有读取权限"
          : `服务未通过连接检查（HTTP ${response.status}）`,
      );
    }
    const reader = response.body?.getReader();
    if (!reader) throw new HttpError(502, "服务返回为空");
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const value = await reader.read();
      if (value.done) break;
      size += value.value.byteLength;
      if (size > 262144) {
        await reader.cancel();
        throw new HttpError(502, "连接测试响应过大");
      }
      chunks.push(value.value);
    }
    let value: any;
    try {
      value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new HttpError(502, "服务未返回有效的协议响应");
    }
    const sample = (value: any) =>
      Array.isArray(value) &&
      value.length === 2 &&
      Number.isFinite(Number(value[0])) &&
      typeof value[1] === "string" &&
      Number(value[1]) === 1;
    const metricResult = value?.data?.result;
    const validMetric =
      value?.status === "success" &&
      (value?.data?.resultType === "scalar"
        ? sample(metricResult)
        : value?.data?.resultType === "vector" &&
          Array.isArray(metricResult) &&
          metricResult.length === 1 &&
          sample(metricResult[0]?.value));
    if (
      kind === "apisix"
        ? !Array.isArray(value) ||
          !value.every((v: any) => typeof v === "string")
        : !validMetric
    )
      throw new HttpError(502, "返回内容与所选服务类型不符");
  }
}
