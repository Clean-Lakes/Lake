const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const net = require("node:net");
const { chmod, mkdir, mkdtemp, stat, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
process.env.LAKE_TS_IMPORT_ONLY = "1";
const { startLakeServer } = require("../../bin/lake-runtime/server.cjs");

const PASSWORD = "correct horse battery staple";

async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolvePort(port));
    });
  });
}

async function createHome() {
  const home = await mkdtemp(join(tmpdir(), "lake-web-auth-"));
  const web = join(home, "web");
  await mkdir(web);
  await writeFile(join(web, "index.html"), "<!doctype html><title>Lake Web fixture</title>");
  return { home, web, data: join(home, "data") };
}

async function passwordFile(home, password = PASSWORD, name = "password.txt") {
  const file = join(home, name);
  await writeFile(file, password + "\n", { mode: 0o600 });
  await chmod(file, 0o600);
  return file;
}

function raw(port, path, { method = "GET", headers = {}, body, host = `127.0.0.1:${port}`, connectHost = "127.0.0.1" } = {}) {
  return new Promise((resolveResponse, reject) => {
    const request = http.request({
      host: connectHost,
      port,
      path,
      method,
      headers: { Host: host, ...headers },
    }, response => {
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json;
        try { json = text ? JSON.parse(text) : undefined; } catch {}
        resolveResponse({ status: response.statusCode, headers: response.headers, text, json });
      });
    });
    request.on("error", reject);
    if (body !== undefined) request.write(typeof body === "string" ? body : JSON.stringify(body));
    request.end();
  });
}

function setCookies(response) {
  const value = response.headers["set-cookie"];
  return Array.isArray(value) ? value : value ? [value] : [];
}

function cookiePair(cookies, name) {
  const entry = cookies.find(value => value.startsWith(name + "="));
  return entry ? entry.split(";")[0] : undefined;
}

const jsonHeaders = { "Content-Type": "application/json" };

test("default loopback run keeps the per-process access token and token login form", async t => {
  const { home, web, data } = await createHome();
  const app = await startLakeServer({ home, data, port: 0, staticRoot: web });
  t.after(async () => { await app.close(); });
  const origin = new URL(app.origin);
  const port = origin.port;
  const connect = { connectHost: origin.hostname };
  const call = (path, options = {}) => raw(port, path, { ...connect, ...options });

  let response = await call("/api/auth/status");
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { mode: "token", authenticated: false });

  response = await call("/api/bootstrap");
  assert.equal(response.status, 401);

  response = await call("/api/auth/login", { method: "POST", headers: jsonHeaders, body: { password: PASSWORD } });
  assert.equal(response.status, 404);

  response = await call("/api/bootstrap", { headers: { Authorization: `Bearer ${app.token}` } });
  assert.equal(response.status, 200);
  assert.equal(response.json.authMode, "token");
  const cookies = setCookies(response);
  assert.match(cookies[0], /^lake_session=[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\/$/);
  const lakeCookie = cookiePair(cookies, "lake_session");

  response = await call("/api/catalog", { headers: { Cookie: lakeCookie } });
  assert.equal(response.status, 200);
  response = await call("/api/catalog");
  assert.equal(response.status, 401);
  response = await call("/api/catalog", { headers: { Authorization: "Bearer wrong" } });
  assert.equal(response.status, 401);
  response = await call("/api/bootstrap", { headers: { Origin: "https://evil.invalid" } });
  assert.equal(response.status, 403);
});

test("password mode signs in, persists sessions across restart and revokes on logout", async t => {
  const { home, web, data } = await createHome();
  const file = await passwordFile(home);
  const options = { home, data, port: 0, staticRoot: web, host: "127.0.0.1", webPasswordFile: file };
  let app = await startLakeServer(options);
  t.after(async () => { await app.close(); });
  let port = new URL(app.origin).port;

  let response = await raw(port, "/api/auth/status");
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { mode: "password", authenticated: false });

  response = await raw(port, "/api/bootstrap");
  assert.equal(response.status, 401);

  response = await raw(port, "/api/auth/login", { method: "POST", headers: jsonHeaders, body: { password: "wrong password value" } });
  assert.equal(response.status, 401);
  assert.equal(response.json.error, "管理员密码不正确");
  assert.equal(setCookies(response).length, 0);

  response = await raw(port, "/api/auth/login", { method: "POST", headers: jsonHeaders, body: { password: PASSWORD } });
  assert.equal(response.status, 200);
  assert.deepEqual(response.json, { mode: "password", authenticated: true });
  const cookies = setCookies(response);
  assert.match(cookies[0], /^lake_web_session=[A-Za-z0-9_-]{43}; Max-Age=604800; Path=\/; HttpOnly; SameSite=Lax$/);
  const sessionCookie = cookiePair(cookies, "lake_web_session");
  assert.ok(sessionCookie);
  const secrets = join(home, "secrets");
  for (const name of ["web-session.key", "web-sessions.json"]) {
    assert.equal((await stat(join(secrets, name))).mode & 0o777, 0o600, `${name} must stay private`);
  }
  const stored = require("node:fs").readFileSync(join(secrets, "web-sessions.json"), "utf8");
  assert.ok(!stored.includes(sessionCookie.split("=")[1]), "the session file stores only hashes");

  response = await raw(port, "/api/bootstrap", { headers: { Cookie: sessionCookie } });
  assert.equal(response.status, 200);
  assert.equal(response.json.authenticated, true);
  assert.equal(response.json.authMode, "password");
  assert.equal(cookiePair(setCookies(response), "lake_session"), undefined, "password sessions never expose the runtime token cookie");

  response = await raw(port, "/api/catalog", { headers: { Cookie: sessionCookie } });
  assert.equal(response.status, 200);
  const tampered = sessionCookie.replace(/.$/, character => character === "A" ? "B" : "A");
  response = await raw(port, "/api/catalog", { headers: { Cookie: tampered } });
  assert.equal(response.status, 401);
  response = await raw(port, "/api/auth/status", { headers: { Cookie: sessionCookie } });
  assert.deepEqual(response.json, { mode: "password", authenticated: true });

  await app.close();
  app = await startLakeServer(options);
  port = new URL(app.origin).port;
  response = await raw(port, "/api/catalog", { headers: { Cookie: sessionCookie } });
  assert.equal(response.status, 200, "existing sessions stay valid across restart");

  response = await raw(port, "/api/auth/logout", { method: "POST", headers: { ...jsonHeaders, Cookie: sessionCookie }, body: {} });
  assert.equal(response.status, 200);
  assert.match(setCookies(response)[0], /^lake_web_session=; Max-Age=0; Path=\/; HttpOnly; SameSite=Lax$/);
  response = await raw(port, "/api/catalog", { headers: { Cookie: sessionCookie } });
  assert.equal(response.status, 401, "logout revokes the session immediately");
}, { timeout: 30_000 });

test("changing the password file invalidates existing sessions", async t => {
  const { home, web, data } = await createHome();
  const file = await passwordFile(home, "first correct password value");
  const options = { home, data, port: 0, staticRoot: web, host: "127.0.0.1", webPasswordFile: file };
  let app = await startLakeServer(options);
  t.after(async () => { await app.close(); });
  let port = new URL(app.origin).port;
  let response = await raw(port, "/api/auth/login", { method: "POST", headers: jsonHeaders, body: { password: "first correct password value" } });
  assert.equal(response.status, 200);
  const sessionCookie = cookiePair(setCookies(response), "lake_web_session");

  await app.close();
  await writeFile(file, "second correct password value\n");
  await chmod(file, 0o600);
  app = await startLakeServer(options);
  port = new URL(app.origin).port;
  response = await raw(port, "/api/catalog", { headers: { Cookie: sessionCookie } });
  assert.equal(response.status, 401);
  response = await raw(port, "/api/auth/login", { method: "POST", headers: jsonHeaders, body: { password: "second correct password value" } });
  assert.equal(response.status, 200);
});

test("public origin enforces Host and Origin and marks https cookies Secure", async t => {
  const { home, web, data } = await createHome();
  const file = await passwordFile(home);
  const port = await freePort();
  const app = await startLakeServer({
    home, data, port, staticRoot: web, host: "127.0.0.1",
    publicOrigin: "https://lake.example.test", webPasswordFile: file,
  });
  t.after(async () => { await app.close(); });
  assert.equal(app.origin, "https://lake.example.test");

  let response = await raw(port, "/api/auth/status", { host: "lake.example.test" });
  assert.equal(response.status, 200);
  assert.equal(response.json.mode, "password");
  response = await raw(port, "/api/auth/status", { host: "evil.example.test" });
  assert.equal(response.status, 403);

  response = await raw(port, "/api/auth/login", {
    host: "lake.example.test", method: "POST",
    headers: { ...jsonHeaders, Origin: "https://evil.example.test" }, body: { password: PASSWORD },
  });
  assert.equal(response.status, 403);

  response = await raw(port, "/api/auth/login", {
    host: "lake.example.test", method: "POST",
    headers: { ...jsonHeaders, Origin: "https://lake.example.test" }, body: { password: PASSWORD },
  });
  assert.equal(response.status, 200);
  assert.match(setCookies(response)[0], /; Secure$/);
  const sessionCookie = cookiePair(setCookies(response), "lake_web_session");

  response = await raw(port, "/api/catalog", {
    host: "lake.example.test", headers: { Cookie: sessionCookie, Origin: "https://lake.example.test" },
  });
  assert.equal(response.status, 200);
  response = await raw(port, "/api/catalog", { host: "evil.example.test", headers: { Cookie: sessionCookie } });
  assert.equal(response.status, 403);
  response = await raw(port, "/api/catalog", { headers: { Cookie: sessionCookie } });
  assert.equal(response.status, 200, "loopback bind remains reachable locally");
  response = await raw(port, "/api/catalog", { headers: { Cookie: sessionCookie, Origin: "https://evil.example.test" } });
  assert.equal(response.status, 403);
});

test("failed password attempts are rate limited", async t => {
  const { home, web, data } = await createHome();
  const file = await passwordFile(home);
  const app = await startLakeServer({ home, data, port: 0, staticRoot: web, host: "127.0.0.1", webPasswordFile: file });
  t.after(async () => { await app.close(); });
  const port = new URL(app.origin).port;

  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await raw(port, "/api/auth/login", { method: "POST", headers: jsonHeaders, body: { password: "wrong password value" } });
    assert.equal(response.status, 401, `attempt ${attempt}`);
  }
  let response = await raw(port, "/api/auth/login", { method: "POST", headers: jsonHeaders, body: { password: "wrong password value" } });
  assert.equal(response.status, 429);
  assert.equal(response.headers["retry-after"], "60");
  response = await raw(port, "/api/auth/login", { method: "POST", headers: jsonHeaders, body: { password: PASSWORD } });
  assert.equal(response.status, 429, "blocked attempts do not validate the password");
}, { timeout: 30_000 });

test("web mode rejects unsafe configurations and private password rules are enforced", async () => {
  const { home, web, data } = await createHome();
  const file = await passwordFile(home);
  const base = { home, data, port: 0, staticRoot: web };

  await assert.rejects(() => startLakeServer({ ...base, host: "0.0.0.0" }), /管理员密码/);
  await assert.rejects(() => startLakeServer({ ...base, host: "0.0.0.0", webPasswordFile: file }), /public-origin/);
  await assert.rejects(() => startLakeServer({ ...base, publicOrigin: "https://lake.example.test" }), /管理员密码/);
  await assert.rejects(
    () => startLakeServer({ ...base, host: "0.0.0.0", publicOrigin: "https://lake.example.test", webPasswordFile: file }),
    /固定端口/,
  );
  await assert.rejects(
    () => startLakeServer({ ...base, publicOrigin: "https://lake.example.test/path", webPasswordFile: file }),
    /public-origin/,
  );

  const publicFile = join(home, "public-password.txt");
  await writeFile(publicFile, PASSWORD + "\n");
  await chmod(publicFile, 0o644);
  await assert.rejects(
    () => startLakeServer({ ...base, host: "127.0.0.1", webPasswordFile: publicFile }),
    /私有普通文件/,
  );
  const shortFile = await passwordFile(home, "short", "short.txt");
  await assert.rejects(
    () => startLakeServer({ ...base, host: "127.0.0.1", webPasswordFile: shortFile }),
    /至少需要 12/,
  );
});
