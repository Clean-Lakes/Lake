import {Socket} from "node:net";
import {checkServerIdentity} from "node:tls";
import {Client} from "pg";
import type {Resource} from "../../web-agent/shared/contracts";
import type {DatabaseScope, MySQLInput} from "./mysql";
import type {LakeSecurity} from "./security";
import type {LakeServiceResources} from "./service-resources";
import {redactModelValue} from "./model-errors";
import {boundResourceRevision} from "./resource-pin";
import {HttpError, LakeStore, now} from "./store";
import {digest, text} from "./tasks";

type PostgresValue = string | number | boolean | null;
type ColumnValue = {column: string; value: PostgresValue};
export type PostgresInput = MySQLInput & {
  metric?: "instance" | "connections" | "locks" | "replication";
  action?: "insert" | "update" | "delete";
  values?: ColumnValue[];
  where?: ColumnValue[];
  max_rows?: number;
};

const identifier = (value: unknown, field: string) => text(value, field, 63);
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
const boundedInteger = (value: unknown, fallback: number, min: number, max: number) => {
  const number = value ?? fallback;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number < min || number > max)
    throw new HttpError(400, `PostgreSQL 数量须在 ${min} 至 ${max} 之间`);
  return number;
};
const inspectionQueries = {
  instance: "SELECT current_database() AS database, current_setting('server_version') AS version, pg_is_in_recovery() AS in_recovery",
  connections: "SELECT current_database() AS database, count(*) AS connections, count(*) FILTER (WHERE state = 'active') AS active, current_setting('max_connections')::integer AS max_connections FROM pg_catalog.pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()",
  locks: "SELECT current_database() AS database, count(*) AS waiting_sessions FROM pg_catalog.pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()",
  replication: "SELECT pg_is_in_recovery() AS in_recovery, (SELECT count(*) FROM pg_catalog.pg_stat_replication) AS senders, (SELECT count(*) FROM pg_catalog.pg_stat_wal_receiver) AS receivers, (SELECT count(*) FROM pg_catalog.pg_replication_slots) AS slots",
};

function columnValues(value: unknown, field: string): ColumnValue[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 64 || Buffer.byteLength(JSON.stringify(value)) > 32768)
    throw new HttpError(400, `PostgreSQL ${field} 列数或数据量超出范围`);
  const seen = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== "object" || Array.isArray(item) ||
        Object.keys(item).length !== 2 || !Object.hasOwn(item, "column") || !Object.hasOwn(item, "value"))
      throw new HttpError(400, `PostgreSQL ${field} 需要明确的列和值`);
    const column = identifier(item.column, field);
    const value = item.value;
    if (seen.has(column) || (value !== null && typeof value !== "boolean" &&
        !(typeof value === "string" && !value.includes("\0")) &&
        !(typeof value === "number" && (Number.isSafeInteger(value) || Number.isFinite(value) && !Number.isInteger(value)))))
      throw new HttpError(400, `PostgreSQL ${field} 有重复列或无效值`);
    seen.add(column);
    return {column, value};
  });
}

function equalityFilter(where: ColumnValue[], parameters: PostgresValue[]) {
  if (!where.length) return "";
  return " WHERE " + where.map(item => {
    parameters.push(item.value);
    return `${quote(item.column)} IS NOT DISTINCT FROM $${parameters.length}`;
  }).join(" AND ");
}

function writeStatement(table: string, input: PostgresInput) {
  const values = columnValues(input.values, "values");
  const where = columnValues(input.where, "where");
  const parameters = values.map(item => item.value);
  if (input.action === "insert") {
    if (!values.length || where.length) throw new HttpError(400, "PostgreSQL 新增需要列值");
    return {sql: `INSERT INTO ${table} (${values.map(item => quote(item.column)).join(", ")}) VALUES (${values.map((_, index) => "$" + (index + 1)).join(", ")})`, parameters};
  }
  if (!where.length) throw new HttpError(400, "PostgreSQL 更新或删除需要明确的相等条件");
  const filter = equalityFilter(where, parameters);
  if (input.action === "delete" && !values.length) return {sql: `DELETE FROM ${table}${filter}`, parameters};
  if (input.action === "update" && values.length) {
    const assignments = values.map((item, index) => `${quote(item.column)} = $${index + 1}`).join(", ");
    return {sql: `UPDATE ${table} SET ${assignments}${filter}`, parameters};
  }
  throw new HttpError(400, "PostgreSQL 写入操作或列值无效");
}

export class LakePostgres {
  private stops = new Set<() => void>();

  constructor(
    private readonly store: LakeStore,
    private readonly security: LakeSecurity,
    private readonly items: LakeServiceResources,
    private readonly redact: (value: string) => string,
  ) {}

  revision(resource: Resource) {
    return digest([resource.id, resource.projectId, resource.settings?.credentialRef, this.items.postgresConnection(resource)]);
  }

  plan(resource: Resource, name: string, input: PostgresInput) {
    const config = this.items.postgresConnection(resource);
    if (input.db !== undefined && input.db !== config.database)
      throw new HttpError(403, "PostgreSQL 查询或变更须使用该资源配置的数据库");
    const writing = name === "write_db_rows";
    const inspection = name === "inspect_postgres";
    const objectType = input.query_type ?? (input.schema ? "table" : "schema");
    const listing = name === "list_db_objects";
    const schema = inspection || listing && (objectType === "database" || objectType === "schema" && !input.schema)
      ? "pg_catalog"
      : identifier(input.schema ?? "public", "schema");
    const scope: DatabaseScope = {
      database: config.database,
      schema,
      maxRows: writing ? boundedInteger(input.max_rows, 1, 1, 500)
        : inspection || input.mode === "count" ? 1
        : listing ? 1000
        : name === "db_table_ddl" ? 500
        : boundedInteger(input.limit, 100, 1, 500),
      maxDurationMS: 5000,
    };
    const capability = writing ? "db.write" : "db.read";
    const policy = this.security.database(resource.projectId, resource.id, scope, capability);
    scope.maxRows = policy.maxRows;
    scope.maxDurationMS = policy.maxDurationMS;
    const limit = scope.maxRows + 1;
    const common = {config, scope, policy: policy.decision, capability, provenReadOnly: !writing} as const;
    if (inspection) {
      const metric = input.metric ?? "instance";
      if (!Object.hasOwn(inspectionQueries, metric)) throw new HttpError(400, "PostgreSQL 检查项无效");
      return {...common, sql: inspectionQueries[metric], parameters: []};
    }
    if (listing) {
      if (objectType === "database") return {...common, sql: "SELECT current_database() AS name", parameters: []};
      if (objectType === "schema") {
        const filter = input.schema === undefined ? null : identifier(input.schema, "schema");
        return {...common,
          sql: "SELECT schema_name AS name FROM information_schema.schemata WHERE ($1::text IS NULL OR schema_name = $1) ORDER BY schema_name LIMIT $2",
          parameters: [filter, limit]};
      }
      if (!["table", "view", "object"].includes(objectType))
        throw new HttpError(400, "query_type 仅支持 database/schema/table/view/object");
      const typeFilter = objectType === "table" ? " AND table_type = 'BASE TABLE'" : objectType === "view" ? " AND table_type = 'VIEW'" : "";
      return {...common,
        sql: "SELECT table_name AS name, table_type AS type FROM information_schema.tables WHERE table_schema = $1" + typeFilter + " ORDER BY table_name LIMIT $2",
        parameters: [schema, limit]};
    }
    const tableName = identifier(input.table, "table");
    const table = `${quote(schema)}.${quote(tableName)}`;
    if (writing) return {...common, ...writeStatement(table, input)};
    if (name === "db_table_ddl") return {...common,
      sql: "SELECT column_name, data_type, udt_schema, udt_name, is_nullable, column_default FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position LIMIT $3",
      parameters: [schema, tableName, limit]};
    if (name !== "read_db_table" || input.mode !== undefined && !["rows", "count"].includes(input.mode))
      throw new HttpError(400, "PostgreSQL 表读取模式无效");
    const parameters: PostgresValue[] = [];
    const filter = equalityFilter(columnValues(input.where, "where"), parameters);
    if (input.mode === "count") return {...common, sql: `SELECT count(*) AS row_count FROM ${table}${filter}`, parameters};
    const columns = (items: unknown) => {
      if (items === undefined) return [];
      if (!Array.isArray(items) || items.length > 64) throw new HttpError(400, "PostgreSQL 列列表无效");
      return items.map(item => quote(identifier(item, "column")));
    };
    const fields = columns(input.columns);
    const order = columns(input.order_by);
    const offset = boundedInteger(input.offset, 0, 0, 1_000_000);
    const ordering = order.length ? " ORDER BY " + order.join(", ") : "";
    parameters.push(limit, offset);
    return {...common, sql: `SELECT ${fields.join(", ") || "*"} FROM ${table}${filter}${ordering} LIMIT $${parameters.length - 1} OFFSET $${parameters.length}`, parameters};
  }

  async execute(projectId: string, resource: Resource, name: string, input: PostgresInput, signal: AbortSignal, guard: () => void) {
    const plan = this.plan(resource, name, input);
    const revision = this.revision(resource);
    if (resource.projectId !== projectId) throw new HttpError(403, "PostgreSQL 资源不属于当前项目");
    if (!boundResourceRevision(this.store, resource, input.configuration_revision, revision))
      throw new HttpError(409, "PostgreSQL 配置或凭据版本已变化");
    const {host, port, user, database, tls, password} = plan.config;
    const scopeRevision = this.store.get<number>("resourceRevisions", resource.id) ?? 1;
    const validate = () => {
      guard();
      if (signal.aborted) throw new HttpError(409, "PostgreSQL 操作已取消");
      const scope = this.security.database(projectId, resource.id, plan.scope, plan.capability);
      if (scope.maxRows !== plan.scope.maxRows || scope.maxDurationMS !== plan.scope.maxDurationMS ||
          scope.decision !== plan.policy || (this.store.get<number>("resourceRevisions", resource.id) ?? 1) !== scopeRevision ||
          this.revision(this.store.require<Resource>("resources", resource.id)) !== revision)
        throw new HttpError(409, "PostgreSQL 连接、权限或范围已变化");
    };
    validate();

    const socket = new Socket();
    const timeout = plan.scope.maxDurationMS;
    const client = new Client({
      host, port, user, database, password: async () => password,
      ssl: tls ? {rejectUnauthorized: true, checkServerIdentity: (_host, cert) => checkServerIdentity(host, cert)} : false,
      stream: () => socket, connectionTimeoutMillis: timeout, statement_timeout: timeout,
      lock_timeout: timeout, idle_in_transaction_session_timeout: timeout,
      application_name: "Lake", options: "-c search_path=pg_catalog",
      types: {getTypeParser: () => (value: string) => value},
    });
    client.on("error", () => {});
    let rejectStop!: (error: HttpError) => void;
    const interrupted = new Promise<never>((_, reject) => { rejectStop = reject; });
    void interrupted.catch(() => {});
    const stop = (error: HttpError) => { rejectStop(error); socket.destroy(); };
    const abort = () => stop(new HttpError(409, "PostgreSQL 操作已取消"));
    const shutdown = () => stop(new HttpError(409, "PostgreSQL 操作随内核退出而取消"));
    this.stops.add(shutdown);
    signal.addEventListener("abort", abort, {once: true});
    const timer = setTimeout(() => stop(new HttpError(504, "PostgreSQL 操作超时")), timeout);
    let bytes = 0;
    socket.on("data", (data: Buffer) => {
      bytes += data.length;
      if (bytes > 512 * 1024) stop(new HttpError(413, "PostgreSQL 返回超过网络字节上限"));
    });
    const query = (sql: string, values?: PostgresValue[]) => {
      validate();
      return Promise.race([client.query({text: sql, values, rowMode: "array"}), interrupted]);
    };
    let awaitingCommit = false;
    try {
      if (signal.aborted) abort();
      await Promise.race([client.connect(), interrupted]);
      await query(plan.provenReadOnly ? "BEGIN READ ONLY" : "BEGIN READ WRITE");
      const result = await query(plan.sql, plan.parameters);
      const binding = {asset_ref: resource.id, configuration_revision: revision, observedAt: now(), database, schema: plan.scope.schema};
      if (!plan.provenReadOnly) {
        const affectedRows = result.rowCount;
        if (result.command !== input.action?.toUpperCase() || affectedRows === null)
          throw new HttpError(502, "PostgreSQL 未返回变更行数");
        if (affectedRows > plan.scope.maxRows) {
          await query("ROLLBACK");
          return {...binding, success: false, affectedRows, rolledBack: true, error: "实际匹配行数超过本次确认上限，事务已回滚"};
        }
        const committing = query("COMMIT");
        awaitingCommit = true;
        const commit = await committing;
        if (commit.command !== "COMMIT") throw new HttpError(409, "PostgreSQL 未返回提交成功回执");
        awaitingCommit = false;
        return {...binding, success: true, affectedRows, committed: true};
      }
      await query("ROLLBACK");
      const columns = result.fields.map(field => field.name);
      const rows = result.rows.slice(0, plan.scope.maxRows);
      const truncated = result.rows.length > plan.scope.maxRows;
      if (Buffer.byteLength(JSON.stringify([columns, rows])) > 96 * 1024)
        throw new HttpError(413, "PostgreSQL 结果超过读取预算");
      return redactModelValue({...binding, columns, rows, truncated,
        ...(name === "read_db_table" && input.mode !== "count" && {
          nextOffset: truncated ? (input.offset ?? 0) + plan.scope.maxRows : null,
          ordered: !!input.order_by?.length,
        })}, this.redact);
    } catch (error) {
      if (awaitingCommit) throw new HttpError(409, "PostgreSQL 提交结果未确认，请先查询当前数据再决定后续操作");
      if (error instanceof HttpError) throw error;
      const code = String((error as {code?:unknown})?.code ?? "");
      throw new HttpError(502, "PostgreSQL 操作失败" + (/^[A-Z0-9_]{1,64}$/.test(code) ? `（${code}）` : ""));
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      this.stops.delete(shutdown);
      socket.destroy();
      void client.end().catch(() => {});
    }
  }

  close() {
    for (const stop of this.stops) stop();
    this.stops.clear();
  }
}
