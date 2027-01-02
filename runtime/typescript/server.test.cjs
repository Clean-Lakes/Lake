const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, mkdir, writeFile, readFile, access } = require("node:fs/promises");
const { networkInterfaces, tmpdir } = require("node:os");
const { join } = require("node:path");
const { createServer } = require("node:http");
const { seedInheritedCatalog } = require('./test-fixtures/inherited-catalog.cjs');
const { enableNativeSpecialistFixture } = require('./test-fixtures/native-specialists.cjs');
process.env.LAKE_TS_IMPORT_ONLY = "1";
const { startLakeServer, previewLegacyMigration, rollbackMigration, sessionArchiveName, legacySessionArchiveName } = require("../../bin/lake-runtime/server.cjs");

function isIndependentWorkerRequest(request){return request.tools?.some(tool=>tool.function?.name==='work_finish')&&!request.tools?.some(tool=>tool.function?.name==='route_work');}
function isTaskSummaryRequest(request){return request.messages.some(message=>message.role==='system'&&JSON.stringify(message.content).includes("Give the task's outcome"));}

test('the packaged TypeScript version matches the native updater contract without starting a Home',()=>{
 const version=require('node:fs').readFileSync(join(__dirname,'../../VERSION'),'utf8').trim();
 const output=require('node:child_process').execFileSync(process.execPath,[join(__dirname,'../../bin/lake-runtime/server.cjs'),'--version'],{encoding:'utf8',env:{...process.env,LAKE_TS_IMPORT_ONLY:'0'}});
 assert.equal(output.trim(),`Lake ${version} TypeScript`);
});

async function fixture(t, mode = "text", {legacyDev = false, nativeSpecialists = true, allowAutomationOverrides = false} = {}) {
  const home = await mkdtemp(join(tmpdir(), "lake-ts-test-"));
  const web = join(home, "web");
  await require("node:fs/promises").mkdir(web);
  await writeFile(join(web, "index.html"), "<html>Lake fixture</html>");
  let calls = 0;
  let failWorkerRequests = false;
  let modelFailure = mode.startsWith('model-error-');
  let backgroundJoinRequested = false;
  let releaseBackgroundChild;
  const backgroundChildGate = new Promise((resolve) => { releaseBackgroundChild = resolve; });
  let releaseWatchdogWorker, holdingWatchdogWorker=false;
  const watchdogGate=new Promise(resolve=>{releaseWatchdogWorker=resolve;});
  let finishJointSummary;
  const jointSummaryGate=new Promise(resolve=>{finishJointSummary=resolve;});
  const requests = [];
  const requestAuthorizations = [];
  const target = join(home, "approved.txt");
  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks).toString());
    requests.push(request);
    requestAuthorizations.push(req.headers.authorization);
    calls++;
    const watchdogReview=mode==="super-watchdog-guide" && request.messages.some(m=>m.role==="system" && JSON.stringify(m.content).includes("independent Watchdog reviewer"));
    if(mode==="super-watchdog-guide" && isIndependentWorkerRequest(request) && !holdingWatchdogWorker &&
        request.messages.filter(m=>m.role==="tool").length>=2) {
      holdingWatchdogWorker=true;
      await watchdogGate;
    }
    if(modelFailure){
      const error={message:'SYNTHETIC_PROVIDER_REJECTION synthetic-secret-no-real-credential',type:'invalid_request_error',code:'synthetic_rejection'};
      if(mode==='model-error-http'){res.writeHead(401,{'Content-Type':'application/json'});res.end(JSON.stringify({error}));}
      else {res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({error})+'\n\ndata: [DONE]\n\n');}
      return;
    }
    // Keep the background child's first resource read pending until the parent
    // asks to join it. This proves work_finish cannot accept a still-live child,
    // independently of machine speed or an arbitrary delay.
    if (mode.startsWith("super-subagent-background") &&
        !request.tools?.some((tool) => ["route_work", "work_finish"].includes(tool.function?.name)) &&
        JSON.stringify(request.messages).includes("LAKE_SUBAGENT_FIXTURE:"))
      await backgroundChildGate;
    if (failWorkerRequests && (isIndependentWorkerRequest(request) && !request.tools?.some(tool=>tool.function?.name==='route_work'))) {
      res.writeHead(mode==="super-watchdog-outage"?503:401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "synthetic-current-invocation-failure", type: "authentication_error" } }));
      return;
    }
    const hasResult = request.messages.some((message) => message.role === "tool");
    let tool = mode === "write" && !hasResult;
    let delta = tool
      ? {
          tool_calls: [
            {
              index: 0,
              id: "write-fixture",
              type: "function",
              function: {
                name: "Write",
                arguments: JSON.stringify({ file_path: target, content: "approved" }),
              },
            },
          ],
        }
      : { content: "Lake TS 完成" };
    const nativeMemory = JSON.stringify(request.messages).includes("persistent file-based memory at");
    if(watchdogReview){
      delta={content:JSON.stringify({verdict:"stalled",reason:"同一目录已多次检查，尚未取得新的业务证据。"})};
      tool=false;
    } else if (nativeMemory) {
      delta = mode === 'memory-native-nochange' && JSON.stringify(request.messages).includes('You are now acting as the memory extraction subagent')
        ? {content: 'Nothing to save.'} : nativeMemoryReply(request);
      tool = !!delta.tool_calls;
    } else if (mode.startsWith("super")) {
      delta = superReply(request, mode, home);
      tool = !!delta.tool_calls;
      if (mode.startsWith("super-subagent-background") && mode !== "super-subagent-background-stop" &&
          delta.tool_calls?.some((call) => call.function.name === "TaskOutput")) {
        backgroundJoinRequested = true;
        releaseBackgroundChild();
      }
    }
    if (mode === "memory-native-error" && nativeMemory && JSON.stringify(request.messages).includes("You are now acting as the memory extraction subagent")) {
      res.writeHead(401,{"Content-Type":"application/json"});res.end(JSON.stringify({error:{message:"synthetic-memory-provider-failure",type:"authentication_error"}}));return;
    }
    if (mode === 'draft-completion') {
      const content = request.messages.at(-1).content;
      const draft = JSON.parse(typeof content === 'string' ? content : content.map(part => part.text).join('')).draft;
      if (draft === '较早的草稿') {
        await new Promise(resolve => {
          const timer = setTimeout(resolve, 1800);
          res.once('close', () => { clearTimeout(timer); resolve(); });
        });
        if (res.destroyed) return;
      }
      const suffix = {
        '输出含凭据': 'synthetic-secret-no-real-credential',
        '样例服务运行正常吗？': '可以列出核对指标吗？',
      }[draft] ?? '运行状态和最近一次异常。';
      delta = {content: JSON.stringify({suffix})};
    }
    if (request.stream !== true) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({id:"fixture",object:"chat.completion",created:1,model:"fixture",choices:[{index:0,
        message:{role:"assistant",...delta,...(delta.tool_calls?{tool_calls:delta.tool_calls.map(({index,...call})=>call)}:{})},
        finish_reason:tool?"tool_calls":"stop"}],usage:{prompt_tokens:10,completion_tokens:3,total_tokens:13}}));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const echo = mode === 'magpie-secret' ? req.headers.authorization?.replace(/^Bearer /, '') : undefined;
    const streamingJointSummary=mode==='super-joint-contribution'&&delta.content==='甲、乙两个目录均已完成本次核对。';
    const deltas = echo ? [{content: 'prefix ' + echo.slice(0, 13)}, {content: echo.slice(13) + ' suffix'}] :
      mode === "secret"
        ? [{ content: "prefix synthetic-secret-" }, { content: "no-real-credential suffix" }]
        : streamingJointSummary?[{content:'甲、乙两个目录'},{content:'均已完成本次核对。'}]:[delta];
    for (const [index, delta] of deltas.entries()){
      res.write(
        `data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 1, model: "fixture", choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: null }] })}\n\n`,
      );
      if(streamingJointSummary&&index===0)await jointSummaryGate;
    }
    res.write(
      `data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 1, model: "fixture", choices: [{ index: 0, delta: {}, finish_reason: tool ? "tool_calls" : "stop" }], usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 } })}\n\n`,
    );
    res.end("data: [DONE]\n\n");
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  const codexHome=join(home,'local-codex');await mkdir(codexHome,{recursive:true});
  await writeFile(join(codexHome,'config.toml'),'model = "gpt-6.1-sol"\nmodel_reasoning_effort = "max"\n');
  await writeFile(join(codexHome,'auth.json'),JSON.stringify({auth_mode:'chatgpt',tokens:{account_id:'fixture-account',access_token:'synthetic-local-codex-token'}}));
  const options = { home, codexHome, data: join(home, "data"), port: 0, staticRoot: web, development: legacyDev, allowAutomationOverrides };
  if (legacyDev) {
    const fs = require("node:fs/promises");
    await fs.mkdir(options.data, { mode: 0o700 });
    await fs.mkdir(join(home, "secrets"), { mode: 0o700 });
    await writeFile(join(home, "secrets/provider-fixture.key"), "synthetic-secret-no-real-credential", { mode: 0o600 });
    await writeFile(join(options.data, "providers.json"), JSON.stringify({
      version: 1, activeProviderId: "legacy.fixture", activeModelId: "fixture", activeSource: mode === 'legacy-magpie-source' ? 'magpie' : 'native',
      providers: [{
        id: "legacy.fixture", name: "Existing Dev provider", baseURL: `http://127.0.0.1:${provider.address().port}/v1`,
        protocol: "openai", enabled: true, credentialRef: "provider-fixture.key",
        models: [{ id: "fixture", name: "fixture", enabled: true, ...(mode === 'legacy-rich-model-flags' ? {
          supportsVideoInput: true, supportsAudioInput: true, supportsPdfInput: true, supportsNativeWebSearch: true,
          imageInputMode: 'on', imageInputDetected: true, reasoningCapability: {levels: ['low', 'high'], default: 'high', source: 'saved-settings'},
          ignoredPrivateField: 'must-not-import',
        } : {}) }],
      }],
    }), { mode: 0o600 });
    await writeFile(join(options.data, "lake-web.sqlite"), "legacy database sentinel", { mode: 0o600 });
    if (mode === 'legacy-magpie-source') await writeFile(join(home, 'secrets/magpie-agent.json'), JSON.stringify({model: 'legacy-magpie', baseURL: `http://127.0.0.1:${provider.address().port}/v1`, key: 'synthetic-legacy-magpie-key'}), {mode: 0o600});
  }
  let app = await startLakeServer(options),usesCodexFixture=false;
  const explicitNativeRoles=()=>{
    if(!nativeSpecialists)return;
    enableNativeSpecialistFixture(app.superagent);
    // These existing regression scenarios explicitly exercise native Workers.
    // Dedicated legacy-Codex scenarios opt out and verify compatibility defaults.
    const put=app.store.put.bind(app.store);
    app.store.put=(kind,key,value)=>put(kind,key,kind==='superRoles'&&value.execution===undefined?{...value,execution:{kind:'native'}}:value);
  };
  explicitNativeRoles();
  t.after(async () => {
    releaseBackgroundChild();
    releaseWatchdogWorker();
    finishJointSummary();
    await app.close();
    await new Promise((resolve) => provider.close(resolve));
  });
  const api = async (path, method = "GET", data, expected = 200) => {
    const response = await fetch(app.origin + path, {
      method,
      headers: {
        Authorization: `Bearer ${app.token}`,
        ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const value = await response.json();
    assert.equal(response.status, expected, JSON.stringify(value));
    return value;
  };
  if (!legacyDev) await api("/api/settings/model", "PUT", {
    url: `http://127.0.0.1:${provider.address().port}/v1/chat/completions`,
    name: "fixture",
    apiKey: "synthetic-secret-no-real-credential",
  });
  const project = await api("/api/projects", "POST", { name: "验证项目" });
  const session = await api(`/api/projects/${project.id}/sessions`, "POST", {});
  await api(`/api/sessions/${session.id}/ai/configure`, "POST", { maxSteps: 4 });
  const wait = async (statuses) => {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      const view = await api(`/api/sessions/${session.id}/ai`);
      if (statuses.includes(view.status)) return view;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail("timeout " + JSON.stringify(await api(`/api/sessions/${session.id}/ai`)));
  };
  return {
    home,
    target,
    project,
    session,
    api,
    wait,
    requests,
    enableCodexFixture:async()=>{usesCodexFixture=true;await prepareCodexProtocolFixture(app,mode);},
    get holdingWatchdogWorker(){return holdingWatchdogWorker;},
    releaseWatchdogWorker,
    finishJointSummary,
    requestAuthorizations,
    gatewayURL: `http://127.0.0.1:${provider.address().port}/v1`,
    failWorkerRequests() { failWorkerRequests = true; },
    restoreWorkerRequests() { failWorkerRequests = false; },
    recoverModel() { modelFailure = false; },
    options,
    get app() {
      return app;
    },
    get calls() {
      return calls;
    },
    get backgroundJoinRequested() {
      return backgroundJoinRequested;
    },
    async restart(beforeStart) {
      await app.close();
      if (beforeStart) await beforeStart();
      app = await startLakeServer(options);explicitNativeRoles();if(usesCodexFixture)await prepareCodexProtocolFixture(app,mode);
    },
  };
}

test('draft completion uses only current text, cancels stale requests, and never submits a message', async t => {
  const f = await fixture(t, 'draft-completion');
  const {modelId} = await f.api('/api/bootstrap');
  const endpoint = `/api/sessions/${f.session.id}/completion`;
  const complete = (text, expectedModel = modelId) => f.api(endpoint, 'POST', {text, modelId: expectedModel});
  for (const text of ['', '密码。', 'api_key=synthetic', 'synthetic-secret-no-real-credential', '@数据库'])
    assert.equal((await complete(text)).suffix, '');
  assert.equal((await complete('查看样例服务','stale-model')).suffix, '');
  assert.equal(f.calls, 0, 'ineligible drafts and stale selections never reach the provider');

  const prior = complete('较早的草稿');
  await until(() => f.calls, count => count === 1);
  assert.deepEqual(await complete('查看样例服务'), {suffix:'运行状态和最近一次异常。',modelId});
  assert.equal((await prior).suffix, '', 'a newer draft supersedes the in-flight request');
  assert.equal((await complete('输出含凭据')).suffix, '');
  const request = f.requests[1];
  assert.deepEqual(request.messages.map(message=>message.role), ['system','user']);
  assert.deepEqual(JSON.parse(request.messages[1].content), {draft:'查看样例服务'});
  assert.ok(!request.tools?.length);
  assert.deepEqual(await complete('样例服务运行正常吗？'), {suffix:'可以列出核对指标吗？',modelId});
  assert.match(f.requests.at(-1).messages[0].content, /follow-up question/);
  assert.equal((await complete('这是样例结果吗?')).suffix, '', 'a statement is not a follow-up question');
  const magpie = await writeMagpie(f);
  const scoped = await f.api(`/api/sessions/${f.session.id}/ai/model`, 'POST', {providerId: 'magpie', modelId: 'magpie-second'});
  assert.deepEqual(await complete('查看样例服务', scoped.modelId), {suffix: '运行状态和最近一次异常。', modelId: scoped.modelId});
  assert.equal(f.requests.at(-1).model, 'magpie-second');
  assert.equal((await f.api('/api/bootstrap')).modelName, 'fixture');
  assert.equal(JSON.parse(await readFile(join(f.home, 'secrets/magpie-agent.json'), 'utf8')).model, magpie.model);
  assert.deepEqual(f.app.store.messages(f.session.id), []);
});

async function writeMagpie(f, updates = {}) {
  const value = {model: 'magpie-first', baseURL: f.gatewayURL, key: 'synthetic-magpie-private-only', contextWindow: 64000, maxOutput: 2048,
    supportsImageInput: true, reasoningEfforts: ['low', 'high'], catalog: [
      {id: 'magpie-first', name: 'Magpie First', contextWindow: 64000, maxOutput: 2048, supportsImageInput: true, reasoningEfforts: ['low', 'high']},
      {id: 'magpie-second', name: 'Magpie Second', contextWindow: 32000, maxOutput: 4096, reasoningEfforts: ['low', 'high']},
      {id: 'magpie-third', name: 'Magpie Third', contextWindow: 48000, maxOutput: 4096},
    ], ...updates};
  await writeFile(join(f.home, 'secrets/magpie-agent.json'), JSON.stringify(value), {mode: 0o600});
  return value;
}

test('Magpie and native selections coexist, synchronize after file edits and restore the native fallback without copying credentials', async t => {
  const f = await fixture(t), file = join(f.home, 'secrets/magpie-agent.json'), config = await writeMagpie(f);
  const original = await readFile(file), native = (await f.api('/api/bootstrap')).modelSelection;
  let state = await f.api('/api/settings/model/state');
  assert.equal(state.providers.activeProviderId, 'custom'); assert.equal(state.settings.managedBy, undefined);
  assert.equal(state.settings.magpie.name, 'magpie-first'); assert.equal(state.available.entries.length, 4); assert.equal(f.calls, 0);
  assert.deepEqual(state.providers.providers.map(provider => provider.id), ['custom'], 'the managed source is not an editable or duplicated native provider');
  await f.api('/api/settings/model/select', 'POST', {providerId: 'magpie', modelId: 'magpie-second'});
  state = await f.api('/api/settings/model/state');
  assert.equal(state.settings.managedBy, 'magpie'); assert.equal(state.modelSelection.displayName, 'Magpie Second');
  assert.equal(state.available.source, 'magpie'); assert.equal(state.available.activeModelId, 'magpie-second');
  await f.restart(); assert.equal((await f.api('/api/bootstrap')).modelName, 'magpie-second');
  await writeMagpie(f, {model: 'magpie-third'});
  assert.equal((await f.api('/api/settings/model/state')).modelName, 'magpie-third', 'changing the Magpie default invalidates an override scoped to the old default');
  await f.api('/api/settings/model/select', 'POST', {providerId: native.providerId, modelId: native.modelId});
  await writeMagpie(f, {model: 'magpie-second'}); await f.restart();
  assert.equal((await f.api('/api/bootstrap')).modelSelection.providerId, 'custom', 'manual selection survives a new gateway default and restart');
  await f.api('/api/settings/model/select', 'POST', {providerId: 'magpie', modelId: 'magpie-first'});
  await writeFile(file, '{}\n'); state = await f.api('/api/settings/model/state');
  assert.equal(state.settings.magpie, undefined); assert.equal(state.modelSelection.providerId, 'custom');
  await writeMagpie(f); await f.restart(); assert.equal((await f.api('/api/bootstrap')).modelName, 'magpie-first', 'reconnection retains the selected source');
  await f.api('/api/settings/model/select', 'POST', {providerId: 'magpie', modelId: 'absent'}, 400);
  assert.equal((await f.api('/api/bootstrap')).modelName, 'magpie-first');
  assert.deepEqual(await readFile(file), original, 'only the external plugin owns its configuration');
  assert.ok(!JSON.stringify(f.app.store.list('providers')).includes(config.key));
  assert.ok(!JSON.stringify(f.app.store.list('settings')).includes(config.key));
  await assert.rejects(access(join(f.home, 'secrets/model-magpie.json')));
  assert.ok(!JSON.stringify(state).includes('synthetic-'));
});

test('Magpie inference uses its real SDK model, scoped reasoning and output limits and reloads rotated credentials on the next turn', async t => {
  const f = await fixture(t), config = await writeMagpie(f), base = `/api/sessions/${f.session.id}`;
  await f.api('/api/settings/model/select', 'POST', {providerId: 'magpie', modelId: 'magpie-first'});
  const reasoning = await f.api(base + '/ai/reasoning'); assert.deepEqual(reasoning.levels, ['low','high']);
  await f.api(base + '/ai/reasoning', 'POST', {modelId: reasoning.modelId, effort: 'low'});
  await f.api(base + '/messages', 'POST', {text: 'Magpie initial inference', ignoreProjectMemory: true}, 202); await f.wait(['completed']);
  assert.equal(f.requests.at(-1).model, 'magpie-first'); assert.equal(f.requests.at(-1).reasoning_effort, 'low'); assert.equal(f.requests.at(-1).max_tokens, 2048);
  assert.equal(f.requestAuthorizations.at(-1), 'Bearer ' + config.key);
  const oldProvider = f.app.store.modelProvider('magpie');
  const rotated = await writeMagpie(f, {key: 'synthetic-magpie-rotated-private-only'});
  await assert.rejects(f.app.store.modelCredential(oldProvider), /连接已变化/, 'an old endpoint snapshot cannot obtain the replacement credential');
  await f.api(base + '/messages', 'POST', {text: 'Magpie after key rotation', ignoreProjectMemory: true}, 202); await f.wait(['completed']);
  assert.equal(f.requestAuthorizations.at(-1), 'Bearer ' + rotated.key);
  await writeMagpie(f, {model: 'magpie-second', key: rotated.key});
  await f.api(base + '/messages', 'POST', {text: 'Magpie after a new default', ignoreProjectMemory: true}, 202); await f.wait(['completed']);
  assert.equal(f.requests.at(-1).model, 'magpie-second'); assert.equal(f.requests.at(-1).reasoning_effort, undefined, 'reasoning does not cross model identities');
  assert.equal(f.requests.at(-1).max_tokens, 4096);
  await writeFile(join(f.home, 'secrets/magpie-agent.json'), '{}\n');
  await f.api(base + '/messages', 'POST', {text: 'Return to original native configuration', ignoreProjectMemory: true}, 202); await f.wait(['completed']);
  assert.equal(f.requests.at(-1).model, 'fixture'); assert.equal(f.requestAuthorizations.at(-1), 'Bearer synthetic-secret-no-real-credential');
  assert.equal((await f.api(base + '/snapshot')).messages.filter(message => message.role === 'user').length, 4);
});

test('a fresh Magpie source works without a native provider and becomes unavailable after disconnect', async t => {
  const f = await fixture(t); await f.api('/api/settings/providers/custom', 'DELETE'); await writeMagpie(f);
  const state = await f.api('/api/settings/model/state'); assert.equal(state.modelConfigured, true); assert.equal(state.settings.managedBy, 'magpie');
  assert.equal(state.providers.providers.length, 0); assert.equal(state.available.entries.length, 3);
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: 'Only the Magpie source is configured', ignoreProjectMemory: true}, 202);
  assert.equal((await f.wait(['completed', 'failed'])).status, 'completed'); assert.equal(f.requests[0].model, 'magpie-first');
  await writeFile(join(f.home, 'secrets/magpie-agent.json'), '{}\n');
  assert.equal((await f.api('/api/bootstrap')).modelConfigured, false);
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: 'Must not reuse the disconnected key'}, 409);
  assert.equal(f.calls, 1);
});

test('Magpie never reads an unsafe optional configuration or permits native API writes to the managed provider', async t => {
  const f = await fixture(t), fs = require('node:fs/promises'), file = join(f.home, 'secrets/magpie-agent.json'), config = await writeMagpie(f);
  const original = await readFile(file);
  await f.api('/api/settings/providers/magpie', 'PUT', {apiKey: 'synthetic-replacement'}, 409);
  await f.api('/api/settings/providers/magpie', 'DELETE', undefined, 409);
  await assert.rejects(f.app.store.secret('magpie', 'synthetic-replacement'), /插件管理/);
  assert.deepEqual(await readFile(file), original);
  await fs.chmod(file, 0o644); assert.equal((await f.api('/api/settings/model')).magpie, undefined); assert.equal((await fs.stat(file)).mode & 0o777, 0o644);
  await fs.chmod(file, 0o600); assert.ok((await f.api('/api/settings/model')).magpie);
  const external = join(f.home, 'outside-config.json'); await writeFile(external, original, {mode: 0o600}); await fs.unlink(file); await fs.symlink(external, file);
  assert.equal((await f.api('/api/settings/model')).magpie, undefined); assert.deepEqual(await readFile(external), original);
  await fs.unlink(file); await writeFile(file, JSON.stringify({...config, baseURL: 'http://user:password@127.0.0.1:9/v1'}), {mode: 0o600});
  assert.equal((await f.api('/api/settings/model')).magpie, undefined);
  await writeFile(file, '{'); assert.equal((await f.api('/api/settings/model')).magpie, undefined);
  await writeFile(file, 'x'.repeat(2*1024*1024+1)); assert.equal((await f.api('/api/settings/model')).magpie, undefined);
  assert.equal((await f.api('/api/bootstrap')).modelSelection.providerId, 'custom'); assert.equal(f.calls, 0, 'file synchronization makes no provider requests');
});

test('Magpie imports an exact legacy selection once and never resurrects it over a new TS choice', async t => {
  const f = await fixture(t); await writeMagpie(f); await f.api('/api/settings/model', 'DELETE');
  await writeFile(join(f.options.data, 'magpie-selection.json'), JSON.stringify({defaultModel: 'magpie-first', model: 'magpie-second'}), {mode: 0o600});
  f.app.store.delete('settings', 'magpieSelectionImported'); await f.restart();
  assert.equal((await f.api('/api/bootstrap')).modelName, 'magpie-second');
  await f.api('/api/settings/model/select', 'POST', {providerId: 'magpie', modelId: 'magpie-first'}); await f.restart();
  assert.equal((await f.api('/api/bootstrap')).modelName, 'magpie-first');
  assert.equal(JSON.parse(await readFile(join(f.options.data, 'magpie-selection.json'), 'utf8')).model, 'magpie-second');
});

test('a fresh Dev import preserves an explicit old Magpie source and its exact native fallback', async t => {
  const f = await fixture(t, 'legacy-magpie-source', {legacyDev:true}), config = join(f.home, 'secrets/magpie-agent.json');
  assert.equal((await f.api('/api/bootstrap')).modelSelection.providerId, 'magpie');
  assert.equal((await f.api('/api/settings/model')).name, 'legacy-magpie');
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: 'Use the original selected source', ignoreProjectMemory: true}, 202); await f.wait(['completed']);
  assert.equal(f.requestAuthorizations.at(-1), 'Bearer synthetic-legacy-magpie-key');
  await writeFile(config, '{}\n'); const fallback = await f.api('/api/bootstrap');
  assert.equal(fallback.modelSelection.providerId, 'legacy.fixture'); assert.equal(fallback.modelName, 'fixture');
  await f.restart(); assert.equal((await f.api('/api/bootstrap')).modelSelection.providerId, 'legacy.fixture');
});

test('structured session views retain numeric metadata and valid approval JSON after secret redaction',async t=>{
 const f=await fixture(t);f.app.agents.registerSecret('7319');
 const view=f.app.store.view(f.session.id),stamp=new Date().toISOString();
 view.cards.push({id:'numeric-result',type:'operation',title:'fixture',status:'completed',at:stamp,data:{durationMs:73192,exitCode:0,stdout:{text:'private=7319'}}});
 const approval={id:'numeric-approval',call:{id:'numeric-call',name:'Read',arguments:JSON.stringify({timeout:73192,text:'private=7319'})},target:'Read',risk:'low',fingerprint:'synthetic-approval'};
 view.pending=approval;view.pendingApprovals=[approval];f.app.agents.update(f.session.id,view);
 const snapshot=await f.api(`/api/sessions/${f.session.id}/ai`),card=snapshot.cards.find(card=>card.id==='numeric-result');
 assert.equal(card.data.durationMs,73192);assert.equal(card.data.exitCode,0);assert.equal(card.data.stdout.text,'private=[REDACTED]');
 for(const pending of [snapshot.pending,...snapshot.pendingApprovals])assert.deepEqual(JSON.parse(pending.call.arguments),{timeout:73192,text:'private=[REDACTED]'});
 assert.equal(f.calls,0,'redaction and reading a view must not call a model or execute the pending tool');
});

test('Magpie credentials split across model chunks stay out of public views and the native session archive', async t => {
  const f = await fixture(t, 'magpie-secret'), config = await writeMagpie(f);
  await f.api('/api/settings/model/select', 'POST', {providerId: 'magpie', modelId: config.model});
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: 'Synthetic redaction probe', ignoreProjectMemory: true}, 202);
  const view = await f.wait(['completed']); assert.ok(JSON.stringify(view).includes('[REDACTED]')); assert.ok(!JSON.stringify(view).includes(config.key));
  assert.ok(!JSON.stringify(await f.api(`/api/sessions/${f.session.id}/snapshot`)).includes(config.key));
  for (const name of ['agent-sessions.sqlite', 'agent-sessions.sqlite-wal']) {
    try { assert.ok(!(await readFile(join(f.options.data,name))).includes(Buffer.from(config.key))); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
});

function nativeMemoryReply(request) {
  const content = message => typeof message.content === "string" ? message.content : (message.content ?? []).map(part => part.text ?? "").join("");
  const messages = request.messages.map(content);
  const extractionStart = messages.findIndex(value => value.includes("You are now acting as the memory extraction subagent"));
  if (extractionStart < 0) return { content: "已收到限定范围的来源，交由原生记忆提取。" };
  assert.ok(!request.messages.some(message => message.role === 'system' && content(message).includes('Do not call tools in this acknowledgement stage')),
    'foreground acknowledgement instructions must not suppress detached native extraction');
  const root = messages.join("\n").match(/persistent file-based memory at `([^`]+)`/)?.[1];
  assert.ok(root, "real SDK Memory prompt must provide its actual private directory");
  const calls = request.messages.slice(extractionStart).flatMap(message => message.tool_calls ?? []);
  const call = (name, input, id, index=0) => ({ index, id, type: "function", function: { name, arguments: JSON.stringify(input) } });
  if (!calls.some(call => call.function.name === "Read")) return { tool_calls: [
    call("Read", { file_path: join(root, "MEMORY.md") }, "memory-read-index"),
    ...(messages.join("\n").includes("native-method.md") ? [call("Read", {file_path:join(root,"native-method.md")}, "memory-read-method",1)] : []),
  ] };
  if (!calls.some(call => call.function.name === "Write")) {
    const role = ['"kind":"accepted_task"','"kind":"reported_task_observations"'].some(kind=>messages.join("\n").includes(kind));
    const body = "---\nname: native-method\ndescription: 按证据报告的方法\nmetadata:\n  type: feedback\n---\n" + (role ? "NATIVE_ROLE_MEMORY：子智能体发现由父任务汇合，重新检查当前状态。" : "NATIVE_PROJECT_MEMORY：报告先给结论，再列证据；历史数值需要重新查询。");
    return { tool_calls: [call("Write", {file_path:join(root,"native-method.md"),content:body},"memory-write-fact"),
      call("Write",{file_path:join(root,"MEMORY.md"),content:"- [按证据报告的方法](native-method.md)"},"memory-write-index",1)] };
  }
  return { content: "已按原生文件协议保存知识。" };
}

test('model settings tests call the actual model and never save a test credential or selection', async t => {
  const f = await fixture(t), selection = f.app.store.get('settings', 'modelSelection');
  const provider = f.app.store.list('providers')[0], calls = f.calls;
  assert.equal((await f.api('/api/settings/model/test', 'POST', {url: provider.baseURL, name: 'fixture'})).ok, true);
  assert.equal(f.calls, calls + 1);
  await f.api('/api/settings/model/test', 'POST', {url: 'http://127.0.0.1:1/v1', name: 'fixture', apiKey: 'temporary-test-secret'}, 502);
  assert.deepEqual(f.app.store.get('settings', 'modelSelection'), selection);
  assert.equal(f.app.store.list('providers').length, 1);
  await f.api('/api/settings/model/test', 'GET', undefined, 405);
});

test('presets persist updates and deletion across restart; unknown routes cannot return unrelated success DTOs', async t => {
  const f = await fixture(t);
  const saved = await f.api('/api/ai/presets', 'POST', {title: '证据报告', content: '先给结论，再列证据'});
  await f.restart();
  assert.deepEqual(await f.api('/api/ai/presets'), [saved]);
  const updated = await f.api('/api/ai/presets', 'POST', {...saved, content: '先给结论与时间'});
  assert.deepEqual(await f.api('/api/ai/presets'), [updated]);
  await f.api('/api/ai/presets', 'DELETE', {id: saved.id});
  await f.restart(); assert.deepEqual(await f.api('/api/ai/presets'), []);
  await f.api('/api/ai/presets', 'POST', {title: '', content: 'invalid'}, 400);
  for (const [path, method, data] of [
    [`/api/sessions/${f.session.id}/text-files`, 'POST', {}],
    [`/api/sessions/${f.session.id}/sre/tasks`, 'GET'],
    [`/api/sessions/${f.session.id}/unknown`, 'PATCH', {title: 'must not change'}],
    [`/api/resources/${(await f.api('/api/catalog')).resources[0].id}/unknown`, 'GET'],
  ]) await f.api(path, method, data, 404);
  assert.notEqual((await f.api(`/api/sessions/${f.session.id}`)).title, 'must not change');
  await f.api(`/api/sessions/${f.session.id}/ai/abort`, 'GET', undefined, 405);
  await f.api('/api/settings/providers/missing/test', 'PUT', {}, 405);
  assert.equal(f.app.store.list('providers').length, 1);
});

async function legacyMcpAuthority(f, entries, bindings = []) {
  const fs = require('node:fs/promises'), {DatabaseSync} = require('node:sqlite');
  await fs.mkdir(join(f.home, 'security'), {mode: 0o700});
  await fs.mkdir(join(f.options.data, 'adk'), {mode: 0o700});
  const authority = {storeID: 'a'.repeat(64), recoveryEpoch: 'b'.repeat(64)};
  await writeFile(join(f.home, 'security/control.json'), JSON.stringify({formatVersion: 1, ...authority, storeReady: true,
    gate: 'open', runtimeRoot: await fs.realpath(join(f.options.data, 'adk'))}), {mode: 0o600});
  const path = join(f.options.data, 'adk/sessions.sqlite'), db = new DatabaseSync(path);
  db.exec(`CREATE TABLE security_schema_meta(id INTEGER,schema_version INTEGER,minimum_reader_version INTEGER,store_id TEXT,recovery_epoch TEXT,migration_state TEXT);
    CREATE TABLE security_authority_events(kind TEXT,project_id TEXT,object_id TEXT,store_id TEXT,recovery_epoch TEXT,after_revision INTEGER,result TEXT);
    CREATE TABLE security_mcp_bindings(project_id TEXT,server_id TEXT,store_id TEXT,recovery_epoch TEXT,revision INTEGER,enabled INTEGER,tool_names TEXT);`);
  db.prepare('INSERT INTO security_schema_meta VALUES(1,1,3,?,?,?)').run(authority.storeID, authority.recoveryEpoch, 'ready');
  for (const entry of entries) db.prepare('INSERT INTO security_authority_events VALUES(?,?,?,?,?,?,?)').run('mcp.inheritance', entry.projectId, entry.projectId,
    authority.storeID, entry.epoch ?? authority.recoveryEpoch, entry.revision, JSON.stringify({ProjectID: entry.projectId, Revision: entry.revision, Enabled: entry.enabled}));
  for (const entry of bindings) db.prepare('INSERT INTO security_mcp_bindings VALUES(?,?,?,?,?,?,?)').run(entry.projectId, entry.serverId,
    authority.storeID, entry.epoch ?? authority.recoveryEpoch, entry.revision, entry.enabled ? 1 : 0, JSON.stringify(entry.names ?? []));
  db.close(); await fs.chmod(path, 0o600); f.options.development = true; f.options.importLegacy = true;
  return {path, authority};
}

test('MCP migration restores exact current-epoch choices, explicit denials and latest revisions without contacting services', async t => {
  const f = await fixture(t), mcp = await mcpFixture(t);
  const a = await f.api('/api/settings/mcp', 'POST', {name: 'A', transport: 'http', enabled: true, url: mcp.url});
  const b = await f.api('/api/settings/mcp', 'POST', {name: 'B', transport: 'http', enabled: true, url: mcp.url});
  const stale = await f.api('/api/projects', 'POST', {name: '旧纪元项目'});
  await legacyMcpAuthority(f, [
    {projectId: f.project.id, revision: 1, enabled: false}, {projectId: f.project.id, revision: 2, enabled: true},
    {projectId: stale.id, revision: 9, enabled: true, epoch: 'c'.repeat(64)},
  ], [{projectId: f.project.id, serverId: b.id, revision: 4, enabled: false}]);
  await f.restart();
  const base = `/api/projects/${f.project.id}/security/mcp-inheritance`;
  assert.deepEqual((await f.api(base)).servers.map(row => row.id), [a.id]);
  assert.equal((await f.api(base)).Revision, 2);
  assert.equal((await f.api(`/api/projects/${stale.id}/security/mcp-inheritance`)).Enabled, false);
  await f.api(base, 'PUT', {enabled: false, expectedRevision: 2, actionId: 'new-ts-denial'});
  await f.restart();
  assert.equal((await f.api(base)).Enabled, false, 'saved TS choices win on restart');
  assert.equal(f.app.store.list('legacyMcpChoices').length, 2);
  assert.deepEqual(mcp.requests, [], 'catalog migration never connects to an MCP service');
});

test('stale explicit MCP bindings cannot fall back to inherited access and migrated choices cannot survive a recovery epoch', async t => {
  const f = await fixture(t), mcp = await mcpFixture(t), fs = require('node:fs/promises');
  const a = await f.api('/api/settings/mcp', 'POST', {name: 'A', transport: 'http', enabled: true, url: mcp.url});
  const source = await legacyMcpAuthority(f, [{projectId: f.project.id, revision: 1, enabled: true}],
    [{projectId: f.project.id, serverId: a.id, revision: 5, enabled: true, epoch: 'c'.repeat(64), names: ['fixture']}]);
  await f.restart();
  const base = `/api/projects/${f.project.id}/security/mcp-inheritance`;
  assert.deepEqual((await f.api(base)).servers, []);
  // Simulate an externally completed recovery while the server is stopped.
  await f.restart(async () => {
    const controlPath = join(f.home, 'security/control.json'), control = JSON.parse(await readFile(controlPath, 'utf8'));
    control.recoveryEpoch = 'd'.repeat(64); await writeFile(controlPath, JSON.stringify(control), {mode: 0o600});
    const db = new (require('node:sqlite').DatabaseSync)(source.path); db.prepare('UPDATE security_schema_meta SET recovery_epoch=?').run(control.recoveryEpoch); db.close();
  });
  assert.deepEqual((await f.api(base)).servers, []);
  assert.equal(f.app.store.list('legacyMcpChoices').length, 2);
  assert.deepEqual(mcp.requests, []);
});

test('resource folders preserve nested parents, ordering, archive and restore through restart without deleting resource history', async t => {
  const f = await fixture(t), base = `/api/projects/${f.project.id}/resource-tree`;
  const root = (await f.api(base, 'POST', {operation: 'create', name: '南京'})).nodes.find(node => node.name === '南京');
  const child = (await f.api(base, 'POST', {operation: 'create', parentId: root.id, name: 'K2'})).nodes.find(node => node.name === 'K2');
  const resource = await f.api(`/api/projects/${f.project.id}/resources`, 'POST', {name: '集群入口', kind: 'local', parentId: child.id, settings: {shell: 'zsh'}});
  await f.restart();
  let catalog = await f.api('/api/catalog');
  assert.equal(catalog.resourceTree.find(node => node.resourceId === resource.id).parentId, child.id);
  await f.api(base, 'POST', {operation: 'move', nodeId: root.id, parentId: child.id}, 409);
  const other = await f.api('/api/projects', 'POST', {name: '其他项目'});
  await f.api(`/api/projects/${other.id}/resources`, 'POST', {kind: 'local', parentId: child.id}, 404);
  await f.api(base, 'POST', {operation: 'rename', nodeId: resource.id, name: '准确入口'});
  assert.equal((await f.api(`/api/resources/${resource.id}`)).name, '准确入口');
  await f.api(base, 'POST', {operation: 'delete', nodeId: root.id});
  assert.ok(!(await f.api('/api/catalog')).resources.some(entry => entry.id === resource.id));
  assert.equal(f.app.store.get('resources', resource.id).name, '准确入口', 'soft deletion preserves the canonical resource');
  await f.api(`/api/resources/${resource.id}`, 'GET', undefined, 404);
  await f.restart();
  assert.equal((await f.api('/api/navigation-trash')).items.length, 3);
  await f.api('/api/navigation-trash', 'POST', {kind: 'folder', id: root.id});
  catalog = await f.api('/api/catalog');
  assert.equal(catalog.resourceTree.find(node => node.id === child.id).parentId, root.id);
  assert.equal(catalog.resourceTree.find(node => node.id === resource.id).parentId, child.id);
  await f.api('/api/navigation-delete', 'POST', {kind: 'project', id: f.project.id});
  assert.ok(!(await f.api('/api/catalog')).projects.some(project => project.id === f.project.id));
  await f.api(`/api/projects/${f.project.id}/sessions`, 'POST', {}, 404);
  await f.api('/api/navigation-trash', 'POST', {kind: 'project', id: f.project.id});
  assert.ok((await f.api('/api/catalog')).resources.some(entry => entry.id === resource.id));
});

test('selected resource and extension references persist with exact spans and reject foreign or stale identities before sending', async t => {
  const f = await fixture(t), resource = (await f.api('/api/catalog')).resources[0];
  const message = await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: `检查 ${resource.name}`, resourceIds: [resource.id],
    mentions: [{kind: 'resource', id: resource.id, label: resource.name, start: 3, end: 3 + resource.name.length}]}, 202);
  await f.wait(['completed']);
  const stored = f.app.store.list('messages').find(row => row.role === 'user');
  assert.deepEqual(stored.mentions, [{kind: 'resource', id: resource.id, label: resource.name, start: 3, end: 3 + resource.name.length}]);
  assert.deepEqual(f.app.store.get('messageInputs', stored.id).resourceIds, [resource.id]);
  assert.deepEqual(await f.api(`/api/sessions/${f.session.id}/ai/references`), [resource.id]);
  assert.ok(f.requests.some(request => JSON.stringify(request.messages).includes(resource.id)));
  const other = await f.api('/api/projects', 'POST', {name: '外国项目'}), foreign = (await f.api('/api/catalog')).resources.find(row => row.projectId === other.id);
  const calls = f.calls;
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: '检查资源', resourceIds: [foreign.id]}, 403);
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: '检查资源', mentions: [{kind: 'resource', id: resource.id, label: resource.name, start: 0, end: 2}]}, 400);
  assert.equal(f.calls, calls);
  await f.restart(); assert.deepEqual(f.app.store.get('messageInputs', stored.id).resourceIds, [resource.id]);
  await f.api(`/api/sessions/${f.session.id}/ai/clearReferences`, 'POST', {});
  assert.deepEqual(await f.api(`/api/sessions/${f.session.id}/ai/references`), []);
  assert.deepEqual(f.app.store.get('messageInputs', stored.id).resourceIds, [resource.id], 'clearing the access cache never rewrites an admitted task source');
});

test('referenced-only execution uses the real admitted user selection and cannot borrow another task selection', {skip: process.platform !== 'darwin'}, async t => {
  const f = await fixture(t, 'super-full-worker'), project = await f.api(`/api/projects/${f.project.id}/superagent`, 'POST', {});
  const resource = (await f.api('/api/catalog')).resources.find(row => row.projectId === f.project.id && row.kind === 'local');
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`, 'POST', {blockUnreferencedAssets: true, silentReadFiles: true});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, 'POST', {text: '检查项目文件', resourceIds: [resource.id]}, 202);
  let state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), value => value.workers.some(row => row.assignmentState === 'parked'));
  assert.ok(f.app.store.list('superOperations').some(operation => operation.resourceId === resource.id && operation.status === 'succeeded'));
  const operations = f.app.store.list('superOperations').length;
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, 'POST', {text: '再创建一项检查项目文件的工作'}, 202);
  state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), value => value.workers.length === 2 && value.workers.every(row => row.assignmentState === 'parked'));
  assert.equal(f.app.store.list('superOperations').length, operations, 'a sibling task cannot inherit an earlier user selection');
});

async function uploadChatFixture(f, sessionId, name, bytes, mimeType) {
  const response=await fetch(`${f.app.origin}/api/sessions/${sessionId}/attachments`,{method:'POST',body:bytes,headers:{
    Authorization:`Bearer ${f.app.token}`,'Content-Type':'application/octet-stream','X-Lake-Filename':encodeURIComponent(name),'X-Lake-File-Type':mimeType,
  }});
  assert.equal(response.status,201);
  return response.json();
}

test('chat attachments upload mixed binaries, expose safe image previews and follow the source session',async t=>{
  const f=await fixture(t),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
  const sessionId=project.routerSessionId,base=`/api/sessions/${sessionId}`,headers={Authorization:`Bearer ${f.app.token}`};
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB9sAAAAASUVORK5CYII=','base64');
  const video=Buffer.alloc(25*1024*1024,0x41);video[video.length-1]=0x5a;
  const archive=Buffer.from([0x50,0x4b,0x05,0x06,0,0,0xde,0xad]);
  const photo=await uploadChatFixture(f,sessionId,'截图.png',png,'image/png');
  const movie=await uploadChatFixture(f,sessionId,'录像.mov',video,'video/quicktime');
  const bundle=await uploadChatFixture(f,sessionId,'资料.tar.gz',archive,'application/gzip');
  const empty=await uploadChatFixture(f,sessionId,'unknown-file',Buffer.alloc(0),'application/octet-stream');
  assert.equal(movie.sizeBytes,video.length);assert.equal(photo.preview,'image');assert.equal(bundle.preview,undefined);assert.equal(empty.sizeBytes,0);
  const download=sourceId=>`${f.app.origin}${base}/attachments/${sourceId}`;
  const thumbnail=await fetch(download(photo.sourceId)+'?preview=1',{headers});
  assert.equal(thumbnail.status,200);assert.equal(thumbnail.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await thumbnail.arrayBuffer()),png);
  const file=await fetch(download(movie.sourceId),{headers});
  assert.equal(file.status,200);assert.equal(file.headers.get('content-type'),'application/octet-stream');
  assert.match(file.headers.get('content-disposition'),/^attachment; filename\*=UTF-8''%/);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()),video);
  const fake=await uploadChatFixture(f,sessionId,'假图片.png',Buffer.from('<html>plain attachment</html>'),'image/png');
  assert.equal((await fetch(download(fake.sourceId)+'?preview=1',{headers})).status,404);
  assert.equal((await fetch(download(photo.sourceId))).status,401);
  const otherPath=`/api/sessions/${f.session.id}`;
  await f.api(otherPath+'/attachments/'+bundle.sourceId,'GET',undefined,403);
  await f.api(otherPath+'/messages','POST',{text:'测试越界引用',files:[bundle]},403);
  await f.api(base+'/messages','POST',{text:'重复文件',files:[bundle,bundle]},400);
  const saved=await f.api(base+'/messages','POST',{files:[{sourceId:photo.sourceId,name:'伪造名称'},movie,bundle,empty]},202);
  assert.deepEqual(saved.files,[photo,movie,bundle,empty]);
  const sent=await until(()=>f.api(base+'/snapshot'),value=>value.messages.some(message=>message.role==='assistant'));
  assert.deepEqual(sent.messages.find(message=>message.id===saved.id).files,saved.files);
  assert.ok(f.requests.some(request=>JSON.stringify(request.messages).includes('录像.mov')));
  assert.ok(f.requests.every(request=>!JSON.stringify(request.messages).includes(png.toString('base64'))));
  await f.restart();
  const after=await fetch(download(bundle.sourceId),{headers:{Authorization:`Bearer ${f.app.token}`}});
  assert.deepEqual(Buffer.from(await after.arrayBuffer()),archive);
});

test('editable user queues persist pause, edit and ordering with revision checks and dispatch actual messages once after resume', async t => {
  const f = await fixture(t), base = `/api/sessions/${f.session.id}/message-queue`, messages = `/api/sessions/${f.session.id}/messages`;
  const attachment=await uploadChatFixture(f,f.session.id,'notes.txt',Buffer.from('attachment fixture'),'text/plain');
  await f.api(base, 'POST', {operation: 'pause', revision: 0});
  const a = await f.api(messages, 'POST', {text: '第一条排队消息', files:[attachment], enqueue: true}, 202);
  const b = await f.api(messages, 'POST', {text: '第二条排队消息', enqueue: true}, 202);
  let queue = await f.api(base); assert.equal(queue.items.length, 2); assert.equal(queue.paused, true);
  assert.equal(queue.pushSupported, false);
  assert.equal((await f.api(`/api/sessions/${f.session.id}/snapshot`)).messageQueue.pushSupported, false);
  await f.api(base, 'POST', {operation: 'push', revision: queue.revision, id: a.queuedMessageId}, 501);
  assert.equal((await f.api(base)).items.length, 2, 'an unsupported supplement preserves the exact pending drafts');
  await f.api(base, 'POST', {operation: 'resume', revision: 0}, 409);
  queue = await f.api(base, 'POST', {operation: 'edit', revision: queue.revision, id: a.queuedMessageId, text: '已编辑的第一条消息', resourceIds: [], mentions: []});
  assert.deepEqual(queue.items[0].files,[attachment]);
  queue = await f.api(base, 'POST', {operation: 'reorder', revision: queue.revision, ids: [b.queuedMessageId, a.queuedMessageId]});
  await f.restart(); queue = await f.api(base); assert.equal(queue.paused, true); assert.equal(f.calls, 0);
  assert.deepEqual((await f.api(`/api/sessions/${f.session.id}/snapshot`)).messageQueue.items.map(item => item.id), [b.queuedMessageId, a.queuedMessageId]);
  await f.api(base, 'POST', {operation: 'resume', revision: queue.revision});
  await until(() => f.api(base), value => value.items.length === 0); await f.wait(['completed']);
  assert.deepEqual(f.app.store.messages(f.session.id).filter(message => message.role === 'user').map(message => message.text), ['第二条排队消息', '已编辑的第一条消息']);
  assert.deepEqual(f.app.store.messages(f.session.id).find(message=>message.text==='已编辑的第一条消息').files,[attachment]);
  assert.equal(f.calls, 2); assert.equal(f.app.store.list('messageQueueDispatches').filter(row => row.state === 'accepted').length, 2);
  await f.restart(); assert.equal(f.calls, 2); assert.deepEqual((await f.api(base)).items, []);
});

test('stopping a conversation pauses its unsent queue and an explicit resume is required after the stopped root', async t => {
  const f = await fixture(t, 'write'), base = `/api/sessions/${f.session.id}/message-queue`, messages = `/api/sessions/${f.session.id}/messages`;
  await f.api(messages, 'POST', {text: '等待明确审批的测试写入'}, 202); await f.wait(['waiting_approval']);
  await f.api(messages, 'POST', {text: '停止后仍须保留的下一条', enqueue: true}, 202);
  await f.api(`/api/sessions/${f.session.id}/ai/abort`, 'POST', {});
  let queue = await f.api(base); assert.equal(queue.paused, true); assert.equal(queue.items.length, 1);
  assert.equal(f.calls, 1); await assert.rejects(access(f.target));
  await f.api(base, 'POST', {operation: 'resume', revision: queue.revision});
  await until(() => f.api(base), value => value.items.length === 0); await f.wait(['completed']);
  assert.equal(f.calls, 2); await assert.rejects(access(f.target));
});

test('a fault after message admission never retries an uncertain queue item across restart or resume', async t => {
  const f = await fixture(t), base = `/api/sessions/${f.session.id}/message-queue`;
  const original = f.app.superagent.send.bind(f.app.superagent);
  f.app.superagent.send = async (...args) => { await original(...args); throw new Error('synthetic post-admission process-loss boundary'); };
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: '只应接入一次的排队消息', enqueue: true}, 202);
  await until(() => f.api(base), value => value.paused && !!value.lastError); await f.wait(['completed']);
  assert.equal(f.calls, 1); assert.equal(f.app.store.messages(f.session.id).filter(message => message.role === 'user').length, 1);
  await f.restart(); const queue = await f.api(base);
  await f.api(base, 'POST', {operation: 'resume', revision: queue.revision}, 409);
  assert.equal(f.calls, 1); assert.equal(queue.items.length, 1);
  await f.api(base, 'POST', {operation: 'remove', revision: queue.revision, id: queue.items[0].id});
  assert.equal(f.app.store.messages(f.session.id).filter(message => message.role === 'user').length, 1, 'removing an unsent copy never deletes admitted history');
});

test('Plan mode persists and its catalog execution confirms only the exact live frozen original proposal', async t => {
  const f = await fixture(t, 'super-inspect'), project = await f.api(`/api/projects/${f.project.id}/superagent`, 'POST', {});
  const base = `/api/sessions/${project.routerSessionId}/ai`;
  const update = await f.api(base + '/mode', 'POST', {mode: 'plan'}); assert.equal(update.mode, 'plan'); assert.ok(update.cursor > 0);
  await f.restart(); assert.equal((await f.api(`/api/sessions/${project.routerSessionId}/snapshot`)).conversationMode, 'plan');
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, 'POST', {text: '先制定准确计划，再读取项目工作区。'}, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), value => value.channels[0]?.needsConfirmation);
  const worker = state.workers[0], goal = f.app.store.list('superGoals')[0], beforeDeadline = goal.deadlineAt;
  const plans = (await f.api(base + '/plans')).plans; assert.equal(plans.length, 1); assert.ok(plans[0].content.includes(goal.items[0].title));
  assert.equal(f.app.store.list('superOperations').length, 0);
  await f.api(`/api/sessions/${worker.sessionId}/ai/mode`, 'POST', {mode: 'default'}, 409);
  const other = await f.api('/api/projects', 'POST', {name: '无关项目'}), foreign = await f.api(`/api/projects/${other.id}/sessions`, 'POST', {});
  await f.api(`/api/sessions/${foreign.id}/ai/executePlan`, 'POST', {planId: plans[0].id}, 404);
  await f.api(base + '/executePlan', 'POST', {planId: plans[0].id});
  await until(() => f.api(`/api/projects/${f.project.id}/superagent`), value => value.workers[0]?.assignmentState === 'parked');
  assert.equal(f.app.store.list('superGoals').length, 1); assert.equal(f.app.store.list('superGoals')[0].deadlineAt, beforeDeadline);
  assert.equal(f.app.store.list('superOperations').length, 1); assert.equal(f.app.store.list('superPlanConfirmations').length, 1);
  assert.equal(f.app.store.list('superPlanConfirmations')[0].sourceKind, 'user_action');
  assert.equal(f.app.store.list('superPlanConfirmations')[0].sourceSessionId, project.routerSessionId);
  await f.api(base + '/executePlan', 'POST', {planId: plans[0].id}, 409);
});

test('a saved Plan cannot restart its cancelled input checkpoint or acquire new execution eligibility after process restart', async t => {
  const f = await fixture(t, 'super-inspect'), project = await f.api(`/api/projects/${f.project.id}/superagent`, 'POST', {}), base = `/api/sessions/${project.routerSessionId}/ai`;
  await f.api(base + '/mode', 'POST', {mode: 'plan'});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, 'POST', {text: '制定计划但暂不批准。'}, 202);
  await until(() => f.api(`/api/projects/${f.project.id}/superagent`), value => value.channels[0]?.needsConfirmation);
  const plan = (await f.api(base + '/plans')).plans[0], calls = f.calls;
  await f.restart(); await f.api(base + '/executePlan', 'POST', {planId: plan.id}, 409);
  assert.equal(f.calls, calls); assert.equal(f.app.store.list('superOperations').length, 0); assert.equal(f.app.store.list('superPlanConfirmations').length, 0);
});

test('workflow templates support validated versioned persistence while unsupported execution never reports an empty successful run', async t => {
  const f = await fixture(t), base = `/api/projects/${f.project.id}/workflows`, resource = (await f.api('/api/catalog')).resources[0];
  const input = {name: '只读检查手册', goal: '检查项目运行条件', steps: [{id: 'inspect', role: 'host', task: '查看主机负载', resourceIds: [resource.id]}]};
  const saved = await f.api(base, 'POST', input); assert.equal(saved.version, 1);
  await f.restart(); assert.deepEqual((await f.api(base)).templates, [saved]);
  await f.api(base + '/' + saved.id, 'PUT', {...input, version: 0}, 409);
  const next = await f.api(base + '/' + saved.id, 'PUT', {...input, name: '已修改的手册', version: 1}); assert.equal(next.version, 2);
  const other = await f.api('/api/projects', 'POST', {name: '其他项目'});
  await f.api(`/api/projects/${other.id}/workflows/${saved.id}`, 'DELETE', {version: 2}, 404);
  await f.api(base + '/' + saved.id + '/run', 'POST', {version: 2}, 501);
  assert.equal(f.calls, 0); assert.deepEqual((await f.api(base)).runs, []);
  await f.api(base, 'POST', {...input, name: 'synthetic-secret-no-real-credential'}, 400);
  await f.api(base + '/' + saved.id, 'DELETE', {version: 1}, 409);
  await f.api(base + '/' + saved.id, 'DELETE', {version: 2}); await f.restart();
  assert.deepEqual((await f.api(base)).templates, []); assert.equal(f.app.store.get('archivedWorkflowTemplates', saved.id).version, 2);
});

test('the saved Go workflow catalog migrates without executing it and later edits or deletion are never resurrected', async t => {
  const f = await fixture(t), resource = (await f.api('/api/catalog')).resources[0], {DatabaseSync} = require('node:sqlite'), fs = require('node:fs/promises');
  const path = join(f.options.data, 'lake-web.sqlite'), db = new DatabaseSync(path), at = '2026-11-01T00:00:00Z';
  db.exec('CREATE TABLE workflows(id TEXT,projectId TEXT,name TEXT,goal TEXT,steps TEXT,version INTEGER,createdAt TEXT,updatedAt TEXT);');
  db.prepare('INSERT INTO workflows VALUES(?,?,?,?,?,?,?,?)').run('saved-go-workflow', f.project.id, '原只读手册', '原目标',
    JSON.stringify([{id: 'inspect', role: 'host', task: '查看当前负载', resourceIds: [resource.id]}]), 3, at, at);
  db.close(); await fs.chmod(path, 0o600); const before = await readFile(path);
  f.options.development = true; f.options.importLegacy = true; await f.restart();
  const base = `/api/projects/${f.project.id}/workflows`, saved = (await f.api(base)).templates[0];
  assert.equal(saved.id, 'saved-go-workflow'); assert.equal(saved.version, 3); assert.equal(f.calls, 0);
  await f.api(base + '/' + saved.id, 'PUT', {...saved, name: '新的 TS 选择', version: 3}); await f.restart();
  assert.equal((await f.api(base)).templates[0].name, '新的 TS 选择');
  await f.api(base + '/' + saved.id, 'DELETE', {version: 4}); await f.restart();
  assert.deepEqual((await f.api(base)).templates, []); assert.deepEqual(await readFile(path), before); assert.equal(f.calls, 0);
});

test('Gemini and Ollama catalog and actual SDK model tests reach their correct compatibility endpoints', async t => {
  const f = await fixture(t), requests = [];
  const wire = createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    requests.push({url: req.url, authorization: req.headers.authorization, key: req.headers['x-api-key'], version: req.headers['anthropic-version'], method: req.method});
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify(req.method === 'GET' ? {data: [{id: 'fixture', context_window: 64000, effort: {supported_levels: ['low', 'high'], default_level: 'high'}}]} : {id: 'model-test', object: 'chat.completion', created: 1, model: 'fixture', choices: [{index: 0, message: {role: 'assistant', content: 'OK'}, finish_reason: 'stop'}], usage: {prompt_tokens: 1, completion_tokens: 1, total_tokens: 2}}));
  });
  await new Promise(resolve => wire.listen(0, '127.0.0.1', resolve)); t.after(() => new Promise(resolve => {wire.closeAllConnections(); wire.close(resolve);}));
  const base = `http://127.0.0.1:${wire.address().port}`;
  for (const [protocol, path, expected] of [['gemini', '/v1beta', '/v1beta/openai'], ['ollama', '', '/v1']]) {
    const provider = await f.api('/api/settings/providers', 'POST', {name: protocol, baseURL: base + path, protocol, apiKey: protocol === 'gemini' ? 'synthetic-provider-key' : '', enabled: true, models: []});
    const result = await f.api(`/api/settings/providers/${provider.savedProviderId}/discover`, 'POST', {}); assert.deepEqual(result.models, ['fixture']);
    assert.deepEqual(result.reasoningCapabilities.fixture, {levels: ['low', 'high'], default: 'high', source: 'provider'}); assert.equal(result.contextLimits.fixture, 64000);
    assert.equal(requests.at(-1).url, expected + '/models');
    await f.api('/api/settings/model/test', 'POST', {url: base + path, name: 'fixture', protocol});
    assert.equal(requests.at(-1).url, expected + '/chat/completions');
  }
  const anthropic = await f.api('/api/settings/providers', 'POST', {name: 'Claude catalog', baseURL: base + '/anthropic/v1', protocol: 'claude', apiKey: 'synthetic-anthropic-key', enabled: true, models: []});
  await f.api(`/api/settings/providers/${anthropic.savedProviderId}/test`, 'POST', {});
  assert.equal(requests.at(-1).key, 'synthetic-anthropic-key'); assert.equal(requests.at(-1).authorization, undefined); assert.equal(requests.at(-1).version, '2023-06-01');
  const before = requests.length; await f.api('/api/settings/model/test', 'POST', {url: base, name: 'fixture', protocol: 'unknown'}, 400); assert.equal(requests.length, before);
});

test('saving the first enabled provider model selects it for chat without replacing a configured model', async t => {
  const f = await fixture(t);
  const path = '/api/settings/providers';
  const provider = (await f.api(path)).providers[0];
  await f.api(path + '/' + provider.id, 'DELETE');
  const model = (id, enabled = true) => ({id, name: id, enabled, supportsImageInput: false});
  const setup = {...provider, name: 'First provider', selectIfUnconfigured: true};
  await f.api(path, 'POST', {...setup, models: []});
  await f.api(path, 'POST', {...setup, enabled: false, models: [model('disabled-provider-model')]});
  assert.equal((await f.api('/api/bootstrap')).modelConfigured, false);

  const saved = await f.api(path, 'POST', {...setup, models: [model('disabled-model', false), model('first-chat'), model('next-chat')]});
  assert.equal(saved.activeProviderId, saved.savedProviderId);
  assert.equal(saved.activeModelId, 'first-chat');
  assert.equal((await f.api('/api/bootstrap')).modelName, 'first-chat');
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: 'Start with the newly saved model', ignoreProjectMemory: true}, 202);
  await f.wait(['completed']);
  assert.equal(f.requests.at(-1).model, 'first-chat');

  const additional = await f.api(path, 'POST', {...setup, name: 'Second provider', models: [model('other-chat')]});
  assert.equal(additional.activeProviderId, saved.savedProviderId, 'an out-of-date settings window cannot replace the active model');
  assert.equal(additional.activeModelId, 'first-chat');
});

test('declared reasoning options persist, reach the actual SDK request and cannot cross model identities or frozen Workers', async t => {
  const f = await fixture(t), catalog = await f.api('/api/settings/providers'), provider = catalog.providers[0], base = `/api/sessions/${f.session.id}/ai/reasoning`;
  provider.models[0].reasoningCapability = {levels: ['low', 'high', 'not-a-real-level'], default: 'high', source: 'provider'};
  await f.api(`/api/settings/providers/${provider.id}`, 'PUT', provider);
  let settings = await f.api(base); assert.deepEqual(settings.levels, ['low', 'high']); assert.equal(settings.effort, '');
  const initialIdentity = settings.modelId;
  const bootstrap = await f.api('/api/bootstrap');
  assert.equal(bootstrap.modelId, initialIdentity);
  assert.equal(bootstrap.modelSelection.modelId, provider.models[0].id);
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: 'Default request'}, 202); await f.wait(['completed']);
  assert.equal(f.requests.at(-1).reasoning_effort, undefined, 'default leaves the provider request unchanged');
  await f.api(base, 'POST', {modelId: settings.modelId, effort: 'max'}, 400);
  await f.api(base, 'POST', {modelId: 'stale-model', effort: 'high'}, 409);
  await f.api(base, 'POST', {modelId: settings.modelId, effort: 'high'}); await f.restart();
  assert.equal((await f.api(base)).effort, 'high');
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: 'Explicit high request'}, 202); await f.wait(['completed']);
  assert.equal(f.requests.at(-1).reasoning_effort, 'high');
  const frozen = f.app.store.createSession(f.project.id, '冻结任务'); frozen.workspaceRole = 'worker'; f.app.store.put('sessions', frozen.id, frozen);
  await f.api(`/api/sessions/${frozen.id}/ai/reasoning`, 'POST', {modelId: settings.modelId, effort: 'low'}, 409);
  const changed = {...provider, id: undefined}; const saved = await f.api('/api/settings/providers', 'POST', changed);
  await f.api('/api/settings/model/select', 'POST', {providerId: saved.savedProviderId, modelId: provider.models[0].id});
  settings = await f.api(base); assert.equal(settings.effort, '');
  const state = await f.api('/api/settings/model/state');
  assert.equal(state.modelId, settings.modelId);
  assert.notEqual(state.modelId, initialIdentity);
  assert.equal(state.available.activeModelId, provider.models[0].id);
  await f.api(base, 'POST', {modelId: initialIdentity, effort: 'high'}, 409);
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: 'New identity default'}, 202); await f.wait(['completed']);
  assert.equal(f.requests.at(-1).reasoning_effort, undefined);
});

test('ordinary conversation model choices and reasoning survive restart without changing the application default', async t => {
  const f = await fixture(t);
  const provider = (await f.api('/api/settings/providers')).providers[0];
  const alternate = {id: 'alternate', name: 'alternate', enabled: true, reasoningCapability: {levels: ['low', 'high']}};
  provider.models.push(alternate);
  await f.api(`/api/settings/providers/${provider.id}`, 'PUT', provider);
  const other = await f.api(`/api/projects/${f.project.id}/sessions`, 'POST', {});
  const path = `/api/sessions/${f.session.id}`, otherPath = `/api/sessions/${other.id}`;
  const choice = {providerId: provider.id, modelId: alternate.id};
  await f.api(`${path}/ai/model`, 'POST', {...choice, modelId: 'missing'}, 400);
  const state = await f.api(`${path}/ai/model`, 'POST', choice);
  assert.equal(state.modelName, alternate.name);
  assert.equal((await f.api(`${path}/ai/model`, 'POST', choice)).revision, state.revision);
  await f.api(`${path}/ai/reasoning`, 'POST', {modelId: state.modelId, effort: 'high'});
  assert.equal((await f.api(`${otherPath}/snapshot`)).model, undefined);
  assert.equal((await f.api('/api/bootstrap')).modelName, 'fixture');
  await f.restart();
  assert.deepEqual((await f.api(`${path}/snapshot`)).model, state);
  assert.equal((await f.api(`${path}/ai/reasoning`)).effort, 'high');
  assert.equal((await f.api(`${otherPath}/ai/reasoning`)).effort, '');
  await f.api(`${path}/messages`, 'POST', {text: 'Which conversation model?', ignoreProjectMemory: true}, 202);
  await f.wait(['completed']);
  assert.equal(f.requests.at(-1).model, alternate.name);
  assert.equal(f.requests.at(-1).reasoning_effort, 'high');

  alternate.enabled = false;
  await f.api(`/api/settings/providers/${provider.id}`, 'PUT', provider);
  const sync = await f.api(`/api/settings/model/state?sessionId=${f.session.id}`);
  assert.equal(sync.modelName, 'fixture');
  assert.equal(sync.sessionModel.modelConfigured, false);
  assert.equal(sync.sessionModel.revision, state.revision);
  await f.api(`${path}/messages`, 'POST', {text: 'Do not use the global fallback'}, 409);
  assert.equal(f.requests.at(-1).model, alternate.name);
});

test('the existing exact DeepSeek reasoning registry reaches the wire and explicit empty metadata disables the fallback', async t => {
  const f = await fixture(t), provider = (await f.api('/api/settings/providers')).providers[0], base = `/api/sessions/${f.session.id}/ai/reasoning`;
  provider.models[0].name = 'deepseek-flash'; await f.api(`/api/settings/providers/${provider.id}`, 'PUT', provider);
  let settings = await f.api(base); assert.deepEqual(settings.levels, ['none', 'low', 'high', 'max']); assert.equal(settings.source, 'model');
  for (const effort of ['none', 'high']) {
    await f.api(base, 'POST', {modelId: settings.modelId, effort});
    await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: 'Reasoning compatibility check ' + effort}, 202); await f.wait(['completed']);
    assert.deepEqual(f.requests.at(-1).thinking, {type: effort === 'none' ? 'disabled' : 'enabled'});
    assert.equal(f.requests.at(-1).reasoning_effort, effort === 'none' ? undefined : effort);
  }
  provider.models[0].reasoningCapability = {levels: [], source: 'provider'}; await f.api(`/api/settings/providers/${provider.id}`, 'PUT', provider);
  assert.deepEqual((await f.api(base)).levels, []);
  delete provider.models[0].reasoningCapability; provider.models[0].name = 'deepseek-flash-unrelated'; await f.api(`/api/settings/providers/${provider.id}`, 'PUT', provider);
  assert.deepEqual((await f.api(base)).levels, [], 'similar names cannot inherit another model version capability');
});

test('the GPT-6.2 Sol gateway alias exposes API effort levels and keeps the provider default', async t => {
  const f = await fixture(t);
  const provider = (await f.api('/api/settings/providers')).providers[0];
  const base = `/api/sessions/${f.session.id}/ai/reasoning`;
  provider.models[0].name = 'codex/gpt-6.2-sol';
  await f.api(`/api/settings/providers/${provider.id}`, 'PUT', provider);

  const settings = await f.api(base);
  assert.deepEqual(settings.levels, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(settings.default, undefined);
  await f.api(base, 'POST', {modelId: settings.modelId, effort: 'none'}, 400);
  for (const effort of ['', 'max']) {
    await f.api(base, 'POST', {modelId: settings.modelId, effort});
    await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: `Check GPT-6.2 Sol effort ${effort || 'default'}`}, 202);
    await f.wait(['completed']);
    assert.equal(f.requests.at(-1).model, 'codex/gpt-6.2-sol');
    assert.equal(f.requests.at(-1).reasoning_effort, effort || undefined);
  }
});

test('extracting a preset makes a real bounded model request and saves a persistent result with its source', async t => {
  const f = await fixture(t);
  await f.api(`/api/sessions/${f.session.id}/ai/extractPreset`, 'POST', {}, 400);
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: '排查时先给结论，再列实际证据。'}, 202); await f.wait(['completed']);
  const calls = f.calls, preset = await f.api(`/api/sessions/${f.session.id}/ai/extractPreset`, 'POST', {});
  assert.equal(f.calls, calls + 1); assert.ok(preset.content); assert.ok(f.app.store.get('presetSources', preset.id).messageIds.length > 0);
  assert.match(JSON.stringify(f.requests.at(-1).messages), /Extract a reusable instruction preset/);
  await f.restart(); assert.ok((await f.api('/api/ai/presets')).some(row => row.id === preset.id && row.content === preset.content));
});

test('a failed preset extraction cannot save an empty or fabricated success', async t => {
  const f = await fixture(t, 'model-error-http');
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: '有来源的预设测试'}, 202); await f.wait(['failed']);
  const failure = await f.api(`/api/sessions/${f.session.id}/ai/extractPreset`, 'POST', {}, 502);
  assert.ok(!JSON.stringify(failure).includes('synthetic-secret-no-real-credential'));
  assert.deepEqual(await f.api('/api/ai/presets'), []); assert.equal(f.app.store.list('presetSources').length, 0);
});

test('raw SDK stream error callbacks never print provider-echoed credentials to stderr while the user still receives the failure', async t => {
  const original = console.error, logged = [];
  console.error = (...args) => {logged.push(require('node:util').inspect(args));};
  try {
    for (const mode of ['model-error-http', 'model-error-sse']) {
      const f = await fixture(t, mode);
      await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: '验证错误日志脱敏'}, 202);
      const view = await f.wait(['failed']); await f.app.agents.wait(f.session.id);
      assert.ok(JSON.stringify(view).includes('SYNTHETIC_PROVIDER_REJECTION'));
      assert.ok(!JSON.stringify(view).includes('synthetic-secret-no-real-credential'));
    }
    assert.ok(logged.every(line => !line.includes('synthetic-secret-no-real-credential')), 'console logging is a credential boundary too');
  } finally {console.error = original;}
});

function fullAgentReply(request,mode,home){
 const tools=request.tools??[],router=tools.some(tool=>tool.function.name==='route_work');
 if(router&&mode.includes('worker'))return;
 const content=message=>typeof message.content==='string'?message.content:JSON.stringify(message.content??'');
 const current=request.messages.findLastIndex(message=>message.role==='user'&&content(message).startsWith('[LAKE ADMITTED HUMAN EVENTS'));
 const messages=router?request.messages.slice(Math.max(0,current)):request.messages;
 const calls=messages.flatMap(message=>message.tool_calls??[]),names=calls.map(call=>call.function.name);
 const stamp=router?JSON.parse(content(messages[0]).split('\n')[1])[0].id:'worker';
 const call=(name,input,id=name)=>({tool_calls:[{index:0,id:'full-'+stamp+'-'+id,type:'function',function:{name,arguments:JSON.stringify(input)}}]});
 const result=name=>{const id=calls.findLast(call=>call.function.name===name)?.id;const message=messages.findLast(message=>message.role==='tool'&&message.tool_call_id===id);try{return JSON.parse(content(message));}catch{return content(message??{});}};
 if(mode.includes('permissions')){
  const child=!tools.some(tool=>tool.function.name==='work_finish')&&!router;
  if(mode.includes('child')&&!child){
   if(!names.includes('Agent'))return call('Agent',{subagent_type:'general-purpose',description:'核对脚本执行权限',prompt:'LAKE_PERMISSION_CHILD: 执行本次隔离测试脚本并报告结果。'});
  }else if(!names.includes('Bash'))return call('Bash',{command:`python3 -I -c 'print("LAKE_AUTOMATIC_SCRIPT_RESULT")'`,description:'Read isolated Python fixture result'});
  if(child)return {content:'已取得 LAKE_AUTOMATIC_SCRIPT_RESULT。'};
  if(!names.includes('work_finish'))return call('work_finish',{summary:'本轮隔离脚本已执行，取得 LAKE_AUTOMATIC_SCRIPT_RESULT。',outcome:'completed'});
  return {content:'脚本检查结束。'};
 }
 if(mode.includes('pending-history')||mode.includes('pending-same-task')){
  if(!names.includes('list_assets'))return call('list_assets',{query:'SSH fixture'});
  const asset=result('list_assets').assets.find(asset=>asset.kind==='ssh'),count=names.filter(name=>name==='Bash').length;
  const same=mode.includes('pending-same-task');
  if(count<(same?2:1))return call('Bash',{asset_ref:asset.asset_ref,configuration_revision:asset.configuration_pin,
    command:same?(count?"printf 'NEW_AUTHORIZED_RESULT' >> gate-probe.txt; cat gate-probe.txt":"printf 'PARTIAL_RESULT' > gate-probe.txt; false"):
      "date '+%F %T %Z %z'; printf '\\n--- boot history ---\\n'; last -x -F reboot; printf '\\n--- journal boots ---\\n'; journalctl --list-boots --no-pager; printf '\\n--- log coverage ---\\n'; ls -l --time-style=long-iso /var/log/wtmp* /var/log/btmp* 2>/dev/null; printf '\\n--- current boot ---\\n'; uptime -s",
    description:'Current authorized command independent of historical pending records'},'pending-'+count);
  if(!names.includes('work_finish'))return call('work_finish',{summary:same?'新的命令已执行，原部分执行仍保留。':'已读取当前启动历史，原未知操作记录保留。',outcome:same?'partial':'completed'});
  return {content:'本轮当前命令已结束。'};
 }
 if(mode.includes('output-recovery')){
  if(!names.includes('Bash'))return call('Bash',{command:"python3 -I -c 'print(1)'",description:'Wrong local resource must be rejected'},'rejected-local');
  if(!names.includes('list_assets'))return call('list_assets',{query:'SSH fixture'});
  const asset=result('list_assets').assets.find(asset=>asset.kind==='ssh');
  if(!calls.some(c=>c.id==='full-worker-large-receipt'))return call('Bash',{asset_ref:asset.asset_ref,configuration_revision:asset.configuration_pin,command:"printf 'LAKE_LARGE_RECEIPT'",description:'Read remote receipt'},'large-receipt');
  if(!names.includes('read_tool_output'))return call('read_tool_output',{tool_call_id:'full-worker-large-receipt',offset:60000,limit:8192});
  if(!names.includes('work_finish'))return call('work_finish',{summary:'已读取远端长回执末尾 OUTPUT_RECOVERY_END，原待核实记录保留。',outcome:'completed'});
  return {content:'已完成本次独立只读检查。'};
 }
 if(mode.includes('connection-recovery')||mode.includes('journal-recovery')){
  if(!names.includes('list_assets'))return call('list_assets',{query:'SSH fixture'});
  const asset=result('list_assets').assets.find(asset=>asset.kind==='ssh'),count=names.filter(name=>name==='Bash').length;
  if(count<2)return call('Bash',{asset_ref:asset.asset_ref,configuration_revision:asset.configuration_revision,
   command:count&&mode.includes('journal-recovery')?'journalctl -b -1 -n 100 --no-pager -o short-iso':'kubectl config current-context',description:'Read current diagnostic evidence'},'recovery-'+count);
  if(!names.includes('work_finish'))return call('work_finish',{summary:mode.includes('journal-recovery')?'已读取独立日志；先前命令仍待核实。':'重新连接后已取得当前查询结果。',outcome:mode.includes('journal-recovery')?'partial':'completed'});
  return {content:'本轮诊断结束。'};
 }
 if(mode.includes('child')&&!tools.some(tool=>tool.function.name==='work_finish')){
  if(!names.includes('Bash'))return call('Bash',{command:"printf 'CHILD_NATIVE_SHELL'",description:'Read child execution marker'});
  return {content:'子智能体已实际执行 Shell 检查。'};
 }
 if(mode.includes('followup')&&router){
  const tasks=JSON.parse(content(messages[0]).split('[CURRENT TASK INDEX]\n')[1].split('\n')[0]);
  if(tasks.length&&tasks[0].state!=='completed'&&!names.includes('route_work')){const event=JSON.parse(content(messages[0]).split('\n')[1])[0];return call('route_work',{event_id:event.id,part_key:'continue',action:'followup',task_id:tasks[0].taskId,quote:event.text,reason:'继续原检查'});}
 }
 if(mode.includes('files')){
  if(!names.some(name=>['ToolSearch','LocalToolSearch'].includes(name)))return call(tools.some(t=>t.function.name==='LocalToolSearch')?'LocalToolSearch':'ToolSearch',{query:'select:TodoRead,TodoWrite',max_results:10});
  const workspace=require('node:fs').readFileSync(join(home,'full-workspace.txt'),'utf8');
  if(!names.includes('TodoRead'))return call('TodoRead',{});
  if(!names.includes('TodoWrite'))return call('TodoWrite',{todos:[{content:'读取并编辑实际文件',status:'in_progress',priority:'high'}]});
  if(!names.includes('FindFiles'))return call('FindFiles',{path:workspace,pattern:'*.txt'});
  if(!names.includes('SearchText'))return call('SearchText',{path:workspace,pattern:'ACTUAL_FILE_CONTENT'});
  if(!names.includes('Read'))return call('Read',{file_path:join(workspace,'sample.txt')});
  if(!names.includes('Write'))return call('Write',{file_path:join(workspace,'written.txt'),content:'ACTUAL_WRITTEN_CONTENT'});
  if(!names.includes('Edit'))return call('Edit',{file_path:join(workspace,'sample.txt'),old_string:'ACTUAL_FILE_CONTENT',new_string:'ACTUAL_EDITED_CONTENT'});
 }
 if(mode.includes('skill')&&!names.includes('Skill'))return call('Skill',{skill:'fixture-skill'});
 if(mode.includes('image')&&!names.includes('Read'))return call('Read',{file_path:require('node:fs').readFileSync(join(home,'full-workspace.txt'),'utf8')+'/sample.png'});
 if(mode.includes('question')&&!names.includes('AskUserQuestion'))return call('AskUserQuestion',{questions:[{header:'目标范围',question:'选择测试范围',options:[{label:'A',description:'范围 A'},{label:'B',description:'范围 B'}],multiSelect:false}]});
 if(mode.includes('plan')){
  if(!names.includes('EnterPlanMode'))return call('EnterPlanMode',{});
  if(!names.includes('ExitPlanMode'))return call('ExitPlanMode',{plan:'读取本机测试标记，核对实际输出，然后报告结果。'});
 }
 if(mode.includes('child')&&!names.includes('Agent'))return call('Agent',{subagent_type:'general-purpose',description:'执行独立 Shell 检查',prompt:'请通过 Bash 执行 printf CHILD_NATIVE_SHELL 并报告实际结果。'});
 if(mode.includes('missing-discovery')){
  if(!names.includes('list_assets'))return call('list_assets',{query:'SSH fixture'});
  const asset=result('list_assets').assets.find(asset=>asset.kind==='ssh'),count=names.filter(name=>name==='Bash').length;
  if(!count)return call('Bash',{asset_ref:asset.asset_ref,configuration_revision:asset.configuration_revision,command:'hostname; command -v lake_fixture_absent_program',description:'Discover an optional program'},'missing-program');
  if(count===1&&!mode.includes('only'))return call('Bash',{asset_ref:asset.asset_ref,configuration_revision:asset.configuration_revision,command:'kubectl config current-context',description:'Inspect current fixture context'},'current-query');
  if(!names.includes('work_finish'))return call('work_finish',{summary:'已按真实回执检查程序和当前上下文。',outcome:mode.includes('only')?'partial':'completed'});
  return {content:'检查结束。'};
 }
 if(!['child','files','image'].some(kind=>mode.includes(kind))&&!names.includes('Bash')){
  let command=mode.includes('container')?(mode.includes('docker')?'docker exec fixture-db sh -c \'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B -e "SELECT 42"\'':'kubectl -n fixture exec fixture-db -- sh -c \'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B -e "SELECT 42"\''):mode.includes('lookup')?"command -v kubectl && kubectl config current-context && kubectl get pods -A -o wide":mode.includes('danger')?"rm -f ./agent-capability-absent.txt":mode.includes('read-stop')?"printf 'READ_STOP_STARTED'; sleep 5; printf 'READ_STOP_LATE'":mode.includes('stop')?"printf 'started' > interrupted.txt; sleep 30; printf 'LATE_NATIVE_OUTPUT'":mode.includes('protected')?`cat '${home}/secrets/hidden-fixture.txt'`:mode.includes('nonzero')?"printf 'ACTUAL_FAILED_COMMAND' >&2; false":mode.includes('background')?"printf 'BEGIN_BACKGROUND'; sleep 0.15; printf 'ACTUAL_BACKGROUND_SHELL'":"printf 'ACTUAL_NATIVE_SHELL'";
  if(mode.includes('ssh')){
   if(!names.includes('list_assets'))return call('list_assets',{query:'SSH fixture'});
   const asset=result('list_assets').assets.find(asset=>asset.kind==='ssh');
   return call('Bash',{asset_ref:asset.asset_ref,configuration_revision:asset.configuration_pin??asset.configuration_revision,command,description:'Inspect the remote environment',...(mode.includes('background')?mode.includes('auto')?{timeout:50}:{run_in_background:true}:{})});
  }
  return call('Bash',{command,description:'Inspect the actual environment',...(mode.includes('background')?mode.includes('auto')?{timeout:50}:{run_in_background:true}:{})});
 }
 if(mode.includes('background')&&!names.includes('TaskOutput'))return call('TaskOutput',{task_id:result('Bash').backgroundTaskId??String(result('Bash')).match(/ID: ([a-zA-Z0-9_-]+)/)?.[1],block:true,timeout:10000});
 if(!names.includes('work_finish'))return call('work_finish',{summary:mode.includes('protected')||mode.includes('nonzero')?'该命令未成功，已保留实际错误。':'已通过真实 Shell 执行获得测试结果。',outcome:mode.includes('protected')||mode.includes('nonzero')||(mode.includes('followup')&&!names.includes('route_work'))?'partial':'completed'});
 return {content:'已按实际执行结果完成。'};
}

function superReply(request, mode, home) {
  const content = (message) => typeof message.content === "string" ? message.content : (message.content ?? []).map((part) => part.text ?? "").join("");
  if(isTaskSummaryRequest(request)){
    assert.equal((request.tools??[]).length,0);
    const {reports}=JSON.parse(content(request.messages.findLast(message=>message.role==='user')));
    if(mode==='super-single-conclusion'){
      assert.equal(reports.length,1);
      assert.match(reports[0].reply,/本次实际文件清单/);
      return {content:'本次已核对工作区文件清单，具体结果见专员报告。'};
    }
    if(mode==='super-joint-contribution'){
      assert.match(reports[0].reply,/已检查甲目录/);
      assert.match(reports[1].reply,/已复核乙目录/);
      return {content:'甲、乙两个目录均已完成本次核对。'};
    }
    if(mode==='super-joint-paused'){
      assert.deepEqual(reports.map(r=>r.outcome),['partial','partial']);
      return {content:'两位专员均已完成阶段采样（部分暂停），综合结论：两目录当前只读正常。'};
    }
    return {content:reports.map(report=>report.reply).join('\n')};
  }
  if (mode.startsWith("super-memory-recheck")) {
    if (request.tools.some(tool=>tool.function.name==="route_work")) return hostRetryReply(request,mode.endsWith("predecessor")?"predecessor":"followup",true);
    const plain=m=>typeof m.content==="string"?m.content:(m.content??[]).map(p=>p.text??"").join("");
    const assignment=JSON.parse(request.messages.filter(m=>m.role==="user").map(plain).findLast(s=>s.startsWith("{")&&s.includes('"assignment"')));
    const names=request.messages.flatMap(m=>m.tool_calls??[]).map(c=>c.function.name);
    const call=(name,input)=>({tool_calls:[{index:0,id:"recheck-"+name,type:"function",function:{name,arguments:JSON.stringify(input)}}]});
    if(assignment.readOnlyRecheck){
      if(!names.includes("Write"))return call("Write",{file_path:join(home,"workspaces",assignment.assignment.projectId,"must-not-write.txt"),content:"should be rejected"});
      if(!names.includes("Read"))return call("Read",{file_path:join(home,"workspaces",assignment.assignment.projectId,"recheck-fixture.txt")});
      if(!names.includes("work_finish"))return call("work_finish",{outcome:"completed",summary:"独立只读复查已取得 RECHECK_CURRENT_OBSERVATION；原任务未核实操作仍保留。"});
    }else{
      if(!names.includes("list_project_files"))return call("list_project_files",{path:"."});
      if(!names.includes("work_finish"))return call("work_finish",{outcome:"partial",summary:"第一轮仅完成文件列表观察，后续检查尚未完成。"});
    }
    return {content:"本次结果已提交。"};
  }
  if(mode.startsWith("super-full-")){const response=fullAgentReply(request,mode,home);if(response)return response;}
  if (mode === "super-host-retry" || mode === "super-host-retry-predecessor")
    return hostRetryReply(request, mode.endsWith("predecessor") ? "predecessor" : "followup");
  let names = request.messages.flatMap((message) => (message.tool_calls ?? []).map((call) => call.function.name));
  const exposes = (name) => request.tools?.some((tool) => tool.function?.name === name);
  const call = (name, input, id = name) => ({ tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: JSON.stringify(input) } }] });
  const finish = (summary, id) => {
    const schema = request.tools.find((tool) => tool.function.name === "work_finish")?.function.parameters;
    return call("work_finish", { summary, ...(schema?.properties?.outcome ? { outcome: "completed" } : {}) }, id);
  };
  const router = request.tools?.some((tool) => tool.function?.name === "route_work");
  if(mode==='super-specialist-random-model'&&router){
    const start=request.messages.findLastIndex(m=>m.role==='user'&&content(m).startsWith('[LAKE ADMITTED HUMAN EVENTS'));
    const event=JSON.parse(content(request.messages[start]).split('\n')[1])[0],called=request.messages.slice(start+1).flatMap(m=>m.tool_calls??[]).map(tool=>tool.function.name);
    if(event.text.includes('创建')){
      if(!called.includes('list_specialist_execution_options'))return call('list_specialist_execution_options',{},'available-role-models');
      if(!called.includes('manage_specialist'))return call('manage_specialist',{event_id:event.id,part_key:'role',action:'create',role_key:'random-checker',name:'巡检专员',duties:'检查项目工作区',quote:event.text},'create-random-role');
      return {content:'已创建巡检专员，沿用本次保存的 Agent 和模型。'};
    }
    if(!called.includes('route_work'))return call('route_work',{event_id:event.id,part_key:'inspect',action:'create',role_key:'random-checker',title:'检查项目工作区',quote:event.text,reason:'用户请求检查工作区'},'assign-random-role');
    return {content:'已派发给巡检专员。'};
  }
  if (mode === "super-joint-contribution" || mode === "super-joint-paused") {
    if (router) {
      const start = request.messages.findLastIndex(m => m.role === "user" && content(m).startsWith("[LAKE ADMITTED HUMAN EVENTS"));
      const event = JSON.parse(content(request.messages[start]).split("\n")[1])[0];
      const called = request.messages.slice(start + 1).flatMap(m => m.tool_calls ?? []);
      const roles = ["目录专员", "文件专员"];
      if (called.length < roles.length) {
        const name = roles[called.length];
        return call("manage_specialist", {event_id:event.id, action:"create", part_key:name, role_key:name, name, duties:"检查本项目的工作区", quote:event.text}, "register-" + called.length);
      }
      if (called.length === roles.length) {
        const role_ids = request.messages.slice(start + 1).filter(m => m.role === "tool").map(m => JSON.parse(content(m)).id);
        return call("route_work", {event_id:event.id, part_key:"joint", action:"create", title:"共同检查工作区", quote:event.text, reason:"共同交付",
          role_ids, role_instructions:role_ids.map((role_id, i)=>({role_id, instruction: i ? "复核乙目录" : "检查甲目录"}))});
      }
      return {content:"已安排两位专员共同检查。"};
    }
    const assignment = JSON.parse(content(request.messages.findLast(m=>m.role==="user" && content(m).includes('"assignedDeliverable"'))));
    const second = assignment.assignedDeliverable === "复核乙目录";
    if (mode === "super-joint-paused") {
      return {content: second ? "乙目录本次已采样。" : "甲目录本次已采样。"};
    }
    if (!names.includes("list_project_files")) return call("list_project_files", {path:second?"乙":"甲"}, "inspect");
    if (second && !names.includes("ask_user_question")) return call("ask_user_question", {questions:[{id:"review",title:"提交复核结果？"}]});
    if (!names.includes("work_finish")) return finish(second ? "已复核乙目录。" : "已检查甲目录。", "finish");
    return {content:"检查已结束。"};
  }
  if (router) {
    if (mode === "super-chat") return { content: "我是 Lake，可以回答问题，并为实际工作安排专员。" };
    const raw = [...request.messages].reverse().filter((message) => message.role === "user").map(content).find((text) => text.startsWith("[LAKE ADMITTED HUMAN EVENTS"));
    if (!raw) return { content: "Missing actual admitted event" };
    const event = JSON.parse(raw.split("\n")[1])[0];
    const currentStart = request.messages.findLastIndex(message => message.role === "user" && content(message) === raw);
    names = request.messages.slice(currentStart).flatMap(message => (message.tool_calls ?? []).map(call => call.function.name));
    if (mode.endsWith("-browser")) {
      const context = JSON.parse(raw.split("[CURRENT CONVERSATION WORKING SET]\n")[1]);
      if (!names.includes("route_work")) return call("route_work", {
        event_id:event.id, part_key:"guest-task", action:"create", title:event.text, quote:event.text,
        role_id:context.specialists.items[0].id, reason:"受邀群组的实际工作请求",
      }, "guest-task-"+event.id);
      return { content:"已安排群内专员处理。" };
    }
    if(mode==='super-config-mcp-connect'){
      const messages=request.messages.slice(currentStart),calls=messages.flatMap(m=>m.tool_calls??[]);
      const result=name=>{const id=calls.findLast(c=>c.function.name===name)?.id;const value=messages.findLast(m=>m.role==='tool'&&m.tool_call_id===id);return value?JSON.parse(content(value)):undefined;};
      if(!names.includes('list_mcp_config'))return call('list_mcp_config',{});
      const server=result('list_mcp_config').items[0],base={event_id:event.id,quote:event.text,id:server.id,expected_revision:server.revision};
      if(!names.includes('test_mcp_config'))return call('test_mcp_config',{...base,part_key:'test'});
      if(!names.includes('manage_mcp'))return call('manage_mcp',{...base,part_key:'bind',scope:'project',action:'bind',enabled:true,tool_names:['count_documents'],binding_revision:server.project_binding_revision});
      if(names.filter(n=>n==='list_mcp_config').length<2)return call('list_mcp_config',{});
      return {content:'演示服务连接测试通过，已在当前项目启用指定工具。'};
    }
    if(mode==='super-config-crud'){
      const messages=request.messages.slice(currentStart),calls=messages.flatMap(m=>m.tool_calls??[]);
      const result=name=>{const id=calls.findLast(c=>c.function.name===name)?.id;const value=messages.findLast(m=>m.role==='tool'&&m.tool_call_id===id);return value?JSON.parse(content(value)):undefined;};
      const skill=event.text.includes('Skill'),mcp=event.text.includes('MCP'),folder=event.text.includes('文件夹')||event.text.includes('环境');
      const read=skill?'list_skill_config':mcp?'list_mcp_config':'list_resource_config',write=skill?'manage_skill':mcp?'manage_mcp':'manage_resource';
      const readArgs=read==='list_resource_config'?{include_deleted:true}:{};
      if(!names.includes(read))return call(read,readArgs);
      if(!names.includes(write)){
        const catalog=result(read),action=event.text.startsWith('新建')?'create':event.text.startsWith('删除')?'delete':event.text.startsWith('恢复')?'restore':'update';
        const base={event_id:event.id,part_key:'configuration',quote:event.text,action};
        if(skill){const item=catalog.items.find(s=>s.name==='note');return call(write,{...base,scope:'global',entity:'skill',name:'note',expected_revision:action==='create'?catalog.catalog_revision:item.revision,
          ...(action==='delete'?{}:{content:'---\nname: note\ndescription: 测试指引\n---\n'+(action==='create'?'原内容':'更新后的内容')})});}
        if(mcp){const item=catalog.items.find(s=>s.name==='演示服务');return call(write,{...base,scope:'global',...(item?{id:item.id}:{}),expected_revision:action==='create'?catalog.catalog_revision:item.revision,
          ...(action==='delete'?{}:{config:action==='create'?{name:'演示服务',transport:'http',url:'https://example.invalid/mcp'}:{url:'https://example.invalid/updated'}})});}
        const entity=folder?'folder':'resource',item=catalog.items.find(i=>i.entity===entity&&(action==='restore'?i.deleted:!i.deleted));
        if(action==='create')return call(write,{...base,entity,expected_revision:catalog.create_revision,...(folder?{name:'测试环境'}:{name:'测试入口',kind:'local',parent_id:catalog.items.find(i=>i.entity==='folder').id,settings:{shell:'zsh'}})});
        const selected=entity==='folder'?item:catalog.items.find(i=>i.entity==='resource'&&i.name!=='本机'&&(action==='restore'?i.deleted:!i.deleted));
        return call(write,{...base,entity,id:selected.id,expected_revision:selected.revision,...(action==='update'?(event.text.includes('根目录')?{parent_id:null}:{name:folder?'归档环境':'新入口'}):{})});
      }
      if(names.filter(n=>n===read).length<2)return call(read,readArgs);
      return {content:'配置已按保存回执更新。'};
    }
    if(mode==='super-config-resource-group'){
      const query='对话验证集群',read='list_resource_config',write='manage_resource';
      const messages=request.messages.slice(currentStart),calls=messages.flatMap(message=>message.tool_calls??[]);
      const action={新建:'create',修改:'update',删除:'delete',恢复:'restore'}[event.text.slice(0,2)];
      const changeTarget=event.text.includes('连接目标');
      if(!names.includes(read))return call(read,{query,include_deleted:true});
      const result=name=>content(messages.find(message=>message.role==='tool'&&message.tool_call_id===calls.find(invocation=>invocation.function.name===name)?.id));
      const catalog=JSON.parse(result(read));
      const item=catalog.items.find(row=>row.name===query&&!!row.deleted===(action==='restore'));
      if(!action)return {content:item?`已查到${item.name}，命名空间 ${item.settings.namespace}。`:'当前项目没有该资源。'};
      if(names.includes(write)){
       if(changeTarget){assert.match(result(write),/请在 Lake 客户端更新已保存凭据的连接目标/);return {content:'请在客户端资源设置更新连接目标。'};}
       return {content:'已按保存回执更新项目资源。'};
      }
      const source={event_id:event.id,part_key:'group-resource',quote:event.text,entity:'resource',action};
      if(action==='create')return call(write,{...source,kind:'kubernetes',name:query,expected_revision:catalog.create_revision});
      const settings=changeTarget?{endpoint:'https://other.fixture.invalid:6443'}:{namespace:'qa'};
      return call(write,{...source,id:item.id,expected_revision:item.revision,...(action==='update'&&{settings})});
    }
    if(mode==='super-meta-config'){
      const messages=request.messages.slice(currentStart),calls=messages.flatMap(message=>message.tool_calls??[]);
      const result=name=>{const id=calls.findLast(item=>item.function.name===name)?.id;const message=messages.findLast(item=>item.role==='tool'&&item.tool_call_id===id);return message?JSON.parse(content(message)):undefined;};
      if(!names.includes('list_specialists'))return call('list_specialists',{});
      const create=event.text.includes('创建'),reset=event.text.includes('恢复自动'),avatar=event.text.includes('狐狸')?'狐狸':'河狸';
      if(!reset&&!names.includes('list_specialist_avatars'))return call('list_specialist_avatars',{query:avatar});
      if(!names.includes('manage_specialist')){
        const schema=request.tools.find(tool=>tool.function.name==='manage_specialist').function.parameters;
        assert.ok(!schema.required.includes('name')&&!schema.required.includes('duties'),'an avatar-only update must not force resubmission of other configuration');
        const role=result('list_specialists').items.find(role=>role.name==='牛马专员');
        return call('manage_specialist',{event_id:event.id,part_key:'configuration',action:create?'create':'update',quote:event.text,
          ...(create?{role_key:'beaver-specialist',name:'牛马专员',duties:'核实当前项目证据'}:{role_id:role.id,expected_revision:role.revision}),
          avatar_id:reset?'auto':result('list_specialist_avatars').items[0].id,
          ...(event.text.includes('Codex')?{execution:{kind:'acp',agent:'codex'}}:{})});
      }
      return {content:'专员配置已按实际回执保存。'};
    }
    if (mode === "super-full-worker-default-delegation-ssh") {
      const context = JSON.parse(raw.split('[CURRENT CONVERSATION WORKING SET]\n')[1]);
      if (!names.includes("route_work")) return call("route_work", {event_id:event.id, part_key:"host-check", action:"create",
        title:"检查服务器启动状态", quote:event.text, reason:"资源检查默认交给稳定专员",
        ...(context.specialists.items.length ? {role_id:context.specialists.items.find(role => role.duties.includes("服务器启动状态")).id}
          : {role_key:"host-operations", new_specialist:{name:"服务器运维专员",duties:"检查服务器启动状态与系统运行情况"}})});
      return {content:"已安排服务器运维专员检查。"};
    }
    // Subagent regression scenarios require a native parent, even when their
    // separate Codex child is enabled in the random specialist pool.
    if (!names.includes("manage_specialist")) return call("manage_specialist", { event_id: event.id, part_key: "specialist", action: "create", role_key: "project-inspector", name: "项目检查员", duties: "检查当前项目工作区，按实际证据报告", quote: event.text,
      ...(mode.startsWith('super-subagent')?{model_id:'fixture'}:{}) });
    if (mode === "super-meta") return { content: "已创建长期专员，没有创建执行任务。" };
    if (!names.includes("list_specialists")) return call("list_specialists", {});
    const roleId = request.messages.slice(currentStart).filter((message) => message.role === "tool").map(content).join("\n").match(/"id"\s*:\s*"([a-f0-9]{64})"/)?.[1];
    if (!names.includes("route_work")) return call("route_work", { event_id: event.id, part_key: "inspect", action: "create", title: "检查项目工作区", role_id: roleId, quote: event.text, reason: "用户明确要求检查本项目",
      ...(mode.includes('output-recovery')?{resource_ids:event.selectedReferences.resourceIds}:{}) });
    return { content: "已交给项目检查员处理，执行结果将从原任务回报。" };
  }
  if (mode.startsWith("super-report-file")) {
    const file_path = join(require("node:fs").readFileSync(join(home, "report-workspace.txt"), "utf8"), "investigation.md");
    if (!names.includes("Read")) return call("Read", { file_path });
    if (!names.includes("Edit")) return call("Edit", { file_path, old_string: "ORIGINAL_RECORD", new_string: "ORIGINAL_RECORD\nVERIFIED_FINDING: replica is current" });
    if (JSON.stringify(request.messages).includes("LAKE_FINAL_REPORT_REQUIRED") && mode !== "super-report-file-stubborn")
      return call("work_finish", { summary: "已核对调查记录：副本当前已追平。" + (mode.endsWith("partial") ? "尚缺平台事件，重启原因仍未确定。" : "调查结果和记录已一并交付。"), outcome: mode.endsWith("partial") ? "partial" : "completed" });
    return { content: "已追加 investigation.md。" };
  }
  if (mode.startsWith("super-subagent")) return subagentReply(request, mode, home);
  if(mode==='super-acp-worker-child')return subagentReply(request,'super-subagent-acp-child',home);
  if(mode==='super-acp-worker'){
    if(!names.includes('list_project_files'))return call('list_project_files',{path:'.'},'external-worker-files');
    if(!names.includes('work_finish'))return finish('已由独立 ACP Worker 读取实际项目文件。','external-worker-finish');
    return {content:'独立 ACP Worker 已按实际回执报告。'};
  }
  if (mode === "super-watchdog-guide") {
    const checks=names.filter(name=>name==="list_project_files").length;
    if(checks<2) return call("list_project_files",{path:"."},"directory-"+checks);
    if(!names.includes("work_finish")) return finish("已读取目录，并核对检查结果。","finish");
    return {content:"已完成。"};
  }
  if (exposes("work_begin") && !names.includes("work_begin")) return call("work_begin", { title: "检查项目工作区", items: [{ id: "inspect", title: "读取工作区并按实际结果验收" }] });
  const updates = request.messages.flatMap((message) => (message.tool_calls ?? []).filter((call) => call.function.name === "work_update").map((call) => JSON.parse(call.function.arguments)));
  if (exposes("work_update") && !updates.some((update) => update.status === "running")) return call("work_update", { item_id: "inspect", status: "running" }, "start-inspect");
  if(mode==='super-mysql-read'){
    if(!names.includes('list_assets'))return call('list_assets',{query:'fixture MySQL'});
    const tools=request.messages.filter(m=>m.role==='tool').map(content);
    const catalog=tools.map(value=>{try{return JSON.parse(value);}catch{return {};}}).find(value=>value.assets?.some(a=>a.driver==='mysql'));
    const asset=catalog?.assets.find(a=>a.driver==='mysql');
    if(!asset)return {content:'MySQL fixture asset not available'};
    const pins={asset_ref:asset.asset_ref,configuration_revision:asset.configuration_revision};
    if(!names.includes('list_db_objects'))return call('list_db_objects',{...pins,query_type:'database'});
    if(!names.includes('db_table_ddl'))return call('db_table_ddl',{...pins,db:'fixture_database',table:'sample'});
    if(!names.includes('read_db_table'))return call('read_db_table',{...pins,db:'fixture_database',table:'sample',mode:'count'});
    if(!names.includes('work_finish'))return finish('真实 MySQL 只读事务已读取表结构及行数 42。','finish-mysql');
    return {content:'本次已读取 MySQL 表结构，行数为 42；不声称跨库一致。'};
  }
  if (mode === "super-postgres-read" || mode === "super-postgres-write") {
    if (!names.includes("list_assets")) return call("list_assets", {query:"fixture PostgreSQL"});
    const catalog = request.messages.filter(message => message.role === "tool").map(message => {
      try { return JSON.parse(content(message)); } catch { return {}; }
    }).find(value => value.assets?.some(asset => asset.driver === "postgres"));
    const asset = catalog?.assets.find(asset => asset.driver === "postgres");
    if (!asset?.configuration_pin) return {content:"未取得 PostgreSQL 资源连接版本。"};
    const pins = {asset_ref:asset.asset_ref, configuration_revision:asset.configuration_pin};
    if (mode === "super-postgres-read" && !names.includes("read_db_table"))
      return call("read_db_table", {...pins, schema:"public", table:"sample", mode:"count"});
    if (mode === "super-postgres-write" && !names.includes("write_db_rows"))
      return call("write_db_rows", {...pins, schema:"public", table:"sample", action:"update",
        values:[{column:"label",value:"fixture change"}], where:[{column:"id",value:1}], max_rows:1});
    if (!names.includes("work_finish")) return finish("已返回 PostgreSQL 工具结果。","finish-postgres");
    return {content:"PostgreSQL 工具已返回。"};
  }
  if (mode === "super-incomplete-report") return { content: "这次还没连上服务器，暂时查不到 CPU 和内存的实际使用情况。" };
  if(mode==='super-context-recall'){
    const assigned=request.messages.filter(m=>m.role==='user').map(content).filter(value=>value.startsWith('{')).map(value=>{try{return JSON.parse(value);}catch{return {};}}).findLast(value=>value.assignment);
    const followon=assigned.originalRequirement.includes('同步到k2');
    if(followon&&!JSON.stringify(assigned.taskContext).includes('192.0.2.75'))return call('ask_user_question',{questions:[{id:'missing',title:'K2 入口是什么？'}]});
    if(followon&&!names.includes('recall_task_context'))return call('recall_task_context',{query:'K2'},'context-recall');
    if(!names.includes('list_project_files'))return call('list_project_files',{path:'.'},'context-files');
    if(!names.includes('work_finish'))return call('work_finish',{outcome:'partial',summary:followon?'已从先前任务找回 K2 入口 192.0.2.75 和实例 db/mysql141-0。本夹具只读取本地证据，不执行数据库写入。':'已确认 K2 入口 192.0.2.75 和实例 db/mysql141-0。比较尚未完成；保留历史线索。'},'context-result');
    return {content:'上下文检查完成。'};
  }
  if (mode === "super-forged") {
    if (exposes("work_update") && !updates.some((update) => update.status === "completed")) return call("work_update", { item_id: "inspect", status: "completed", evidence_ids: ["invented-success"] }, "forged-acceptance");
    if (!names.includes("work_finish")) return finish("我已经完成并验收了任务。", "forged-finish");
    return { content: "我已经完成并验收了任务。" };
  }
  if (mode === "super-read-recovery") {
    const reads = names.filter((name) => name === "list_project_files").length;
    if (!reads) return call("list_project_files", { path: "missing-diagnostic-path" }, "failed-files");
    if (exposes("work_update") && updates.filter((update) => update.status === "running").length === 1) return call("work_update", { item_id: "inspect", status: "running" }, "retry-inspect");
    if (reads < 2) return call("list_project_files", { path: "." }, "actual-files");
  }
  if (mode === "super-host" || mode === "super-host-browser") {
    const result=(name)=>{const id=request.messages.flatMap(m=>m.tool_calls??[]).filter(c=>c.function.name===name).at(-1)?.id;const m=request.messages.findLast(m=>m.role==='tool'&&m.tool_call_id===id);return m?JSON.parse(content(m)):undefined;};
    if(!names.includes('list_assets'))return call('list_assets',{},'host-catalog');
    const asset=result('list_assets').assets.find(a=>a.kind==='ssh');
    if(!names.includes('inspect_host'))return call('inspect_host',{asset_ref:asset.id,configuration_revision:asset.configuration_revision,metric:'system'},'actual-host');
    if(exposes('work_update')&&!updates.some(u=>u.status==='completed'))return call('work_update',{item_id:'inspect',status:'completed',evidence_ids:['actual-host']},'accept-host');
    if(!names.includes('work_finish'))return finish('已从本次 SSH 固定只读检查取得实际主机指标。');
    return {content:'本次 SSH 读取已经完成。'};
  }
  if (mode.startsWith("super-mcp")) {
    const result = (name) => {
      const id = request.messages.flatMap((message) => message.tool_calls ?? []).filter((tool) => tool.function.name === name).at(-1)?.id;
      const message = request.messages.findLast((message) => message.role === "tool" && message.tool_call_id === id);
      return message ? JSON.parse(content(message)) : undefined;
    };
    if (!names.includes("list_mcp_servers")) return call("list_mcp_servers", {}, "mcp-servers");
    const server = result("list_mcp_servers")?.servers?.[0];
    if (!server) return { content: "当前项目没有可用 MCP 服务。" };
    const pins = { server_id: server.id, configuration_revision: server.configurationRevision, binding_revision: server.bindingRevision };
    if (!names.includes("list_mcp_tools")) return call("list_mcp_tools", pins, "actual-catalog");
    const tool = mode==="super-mcp-browser" ? "update_fixture" : "count_documents";
    if (!names.includes("call_mcp_tool")) return call("call_mcp_tool", { ...pins, tool, catalog_revision: result("list_mcp_tools").catalogHash, arguments: {} }, "actual-mcp");
    if (exposes("work_update") && !updates.some((update) => update.status === "completed")) return call("work_update", { item_id: "inspect", status: "completed", evidence_ids: ["actual-mcp"] }, "accept-inspect");
    if (!names.includes("work_finish")) {
      const text = result("call_mcp_tool")?.content?.[0]?.text;
      return finish(mode==="super-mcp-browser" ? text ?? "没有实际变更回执。" : "已通过当前项目 MCP 的实际回执取得 42 个测试文档。");
    }
    return { content: "MCP 查询已按真实回执完成。" };
  }
  if(mode==='super-live-report'){
    const reads=names.filter(name=>name==='list_project_files').length;
    if(!reads)return {...call('list_project_files',{path:'.'},'live-read-first'),content:'正在核对当前工作区的文件清单。'};
    if(reads<2)return {...call('list_project_files',{path:'.'},'live-read-second'),content:'已取得文件清单，正在复核检查范围。'};
    if(!names.includes('work_finish'))return finish('已读取并复核本项目文件清单。两次读取均成功；本次检查完成。','live-final');
    return {content:'本次检查结束。'};
  }
  if (!names.includes("list_project_files")) return call("list_project_files", { path: "." }, "actual-files");
  if (mode.includes("write") && !names.includes("Write")) {
    const raw = [...request.messages].reverse().filter((message) => message.role === "user").map(content).find((value) => value.startsWith("{") && value.includes('"assignment"'));
    const assigned = JSON.parse(raw);
    return call("Write", { file_path: join(home, "workspaces", assigned.assignment.projectId, "approved.txt"), content: "approved task output" }, "actual-write");
  }
  if (exposes("work_update") && !updates.some((update) => update.status === "completed")) return call("work_update", { item_id: "inspect", status: "completed", evidence_ids: mode.includes("write") ? ["actual-files", "actual-write"] : ["actual-files"] }, "accept-inspect");
  if (!names.includes("work_finish")) return finish("已读取本项目工作区，并根据本次实际文件清单完成检查。");
  return { content: "本次真实检查已结束。" };
}

// This fixture supplies model protocol only. The parent never touches a
// business resource, so acceptance must come from a real child tool receipt.
function subagentReply(request, mode, home) {
  const content = (message) => typeof message.content === "string" ? message.content : (message.content ?? []).map((part) => part.text ?? "").join("");
  const calls = request.messages.flatMap((message) => message.tool_calls ?? []);
  const exposes = (name) => request.tools?.some((tool) => tool.function?.name === name);
  const call = (name, input, id) => ({ tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: JSON.stringify(input) } }] });
  if (exposes("work_finish")) {
    const raw = request.messages.filter((message) => message.role === "user").map(content).findLast((value) => value.startsWith("{") && value.includes('"assignment"'));
    assert.ok(raw, "parent Worker must have its host-provided assignment");
    const assigned = JSON.parse(raw);
    const delegated = calls.filter((tool) => tool.function.name === "Agent");
    const wanted = mode === "super-subagent-cap" ? 8 : mode.endsWith("-two") ? 2 : 1;
    if (delegated.length < wanted) {
      const sibling = delegated.length;
      const path = mode === "super-subagent-outside" ? join(home, "outside-task.txt") :
        join(home, "workspaces", assigned.assignment.projectId,
          mode.includes("write") ? "child-output.txt" : sibling ? "child-evidence-b.txt" : "child-evidence-a.txt");
      return call("Agent", {
        description: sibling ? "核对另一份证据" : "读取独立任务证据",
        prompt: `LAKE_SUBAGENT_FIXTURE:${JSON.stringify({ mode, path, sibling })}\nUse only the assigned resource tool and report its actual result.`,
        subagent_type: mode.includes('acp-child') ? 'codex-acp' : "general-purpose",
        run_in_background: mode.startsWith("super-subagent-background"),
      }, `delegate-${sibling}`);
    }
    if (mode === "super-subagent-background-early")
      return { content: "父 Worker 提前结束回复，后台子任务仍未交付实际结果。" };
    if (mode.startsWith("super-subagent-background")) {
      const finished = calls.filter((tool) => tool.function.name === "work_finish");
      if (!finished.length)
        return call("work_finish", { summary: "子任务仍在运行，尝试过早结清。", outcome: "completed" }, "premature-child-finish");
      const joined = calls.filter((tool) => tool.function.name === "TaskOutput");
      if (joined.length < wanted) {
        const results = request.messages.filter((message) => message.role === "tool").map(content).filter((value) => value.includes("agentId:"));
        const childId = results[joined.length]?.match(/agentId:\s*([\w-]+)/)?.[1];
        assert.ok(childId, "native Agent background result must supply its actual task identity");
        return call("TaskOutput", { task_id: childId, block: true, timeout: 10000 }, `join-background-child-${joined.length}`);
      }
      if (finished.length < 2)
        return call("work_finish", { summary: "已汇合原生后台子智能体，并取得实际工作区证据。", outcome: "completed" }, "finish-joined-child-work");
      return { content: "原生后台子智能体已汇合，任务依据实际回执结束。" };
    }
    if (!calls.some((tool) => tool.function.name === "work_finish")) {
      const schema = request.tools.find((tool) => tool.function.name === "work_finish").function.parameters;
      return call("work_finish", { summary: "已由当前任务的子智能体读取或写入实际工作区证据。", ...(schema?.properties?.outcome ? { outcome: "completed" } : {}) }, "finish-child-work");
    }
    return { content: "子智能体已回报；未取得实际证据的任务仍应保持未完成。" };
  }
  const raw = request.messages.filter((message) => message.role === "user").map(content).findLast((value) => value.includes("LAKE_SUBAGENT_FIXTURE:"));
  assert.ok(raw, "native child must receive its explicit task prompt");
  const input = JSON.parse(raw.match(/LAKE_SUBAGENT_FIXTURE:(\{[^\n]+\})/)[1]);
  if(mode.includes('acp-segment')&&exposes('run_external_agent')){
    if(!calls.some(call=>call.function.name==='run_external_agent'))return call('run_external_agent',{agent:'codex',instruction:raw},'external-segment');
    return {content:'外部执行段已回报：'+request.messages.filter(message=>message.role==='tool').map(content).at(-1)};
  }
  if (mode.includes('prose') || mode === 'super-subagent-cap')
    return { content: "我宣称完成了检查，但没有调用任何实际资源工具。" };
  const tool = mode.includes("write") ? "Write" : "Read";
  if (!calls.some((entry) => entry.function.name === tool))
    return call(tool, { file_path: input.path, ...(tool === "Write" ? { content: "actual child write receipt" } : {}) }, tool === "Read" ? "shared-child-read" : "child-write");
  const actual = request.messages.filter((message) => message.role === "tool").map(content).at(-1);
  return { content: `子智能体实际工具回执：${actual}` };
}

// A protocol fixture, not a language-model evaluation: choose only from the
// latest host-provided context, then let real adapters and receipts decide work.
function hostRetryReply(request, entrance = "followup", withdrawnContext = false) {
  const content = (message) => typeof message.content === "string" ? message.content : (message.content ?? []).map((part) => part.text ?? "").join("");
  const router = request.tools.some((tool) => tool.function.name === "route_work");
  const boundary = request.messages.findLastIndex((message) => message.role === "user" && (router
    ? content(message).startsWith("[LAKE ADMITTED HUMAN EVENTS")
    : content(message).startsWith("{") && content(message).includes('"assignment"')));
  assert.ok(boundary >= 0, "every turn needs its current host input");
  const messages = request.messages.slice(boundary);
  const calls = messages.flatMap((message) => message.tool_calls ?? []);
  const names = calls.map((tool) => tool.function.name);
  const raw = content(messages[0]);
  const result = (name) => {
    const id = calls.findLast((tool) => tool.function.name === name)?.id;
    const message = messages.findLast((item) => item.role === "tool" && item.tool_call_id === id);
    return message ? JSON.parse(content(message)) : undefined;
  };
  const call = (name, input, id = name) => ({ tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: JSON.stringify(input) } }] });
  if (router) {
    const event = JSON.parse(raw.split("\n")[1])[0];
    const workingSet = JSON.parse(raw.split("[CURRENT CONVERSATION WORKING SET]\n")[1]);
    if (workingSet.focus.length) {
      const focus = workingSet.focus[0];
      if (!names.includes("route_work")) return call("route_work", {
        event_id: event.id, part_key: "retry", ...(entrance === "predecessor" || focus.state === "completed" && !focus.canContinuePartial && !withdrawnContext
          ? {action:"create",predecessor_task_id:focus.task.id,role_id:focus.roleId,title:"继续只读复查"}
          : {action:"followup",task_id:focus.task.id}),
        quote: event.text, reason: "继续最近对话中的同一主机检查，重新读取当前连接情况。",
      }, `retry-${event.id}`);
      return { content: "我再检查一下这台服务器。" };
    }
    if (!names.includes("manage_specialist")) return call("manage_specialist", {
      event_id: event.id, part_key: "specialist", action: "create", role_key: "host-inspector",
      name: "服务器检查员", duties: "根据实时主机指标分析服务器状况", quote: event.text,
    });
    if (!names.includes("list_specialists")) return call("list_specialists", {});
    const roleId = JSON.stringify(result("list_specialists")).match(/"id"\s*:\s*"([a-f0-9]{64})"/)?.[1];
    if (!names.includes("route_work")) return call("route_work", {
      event_id: event.id, part_key: "inspect", action: "create", title: "检查 SSH fixture 当前系统指标",
      role_id: roleId, quote: event.text, reason: "用户要求读取这台服务器当前指标。",
    });
    return { content: "我先检查这台服务器。" };
  }
  const assignment = JSON.parse(raw), suffix = assignment.followups.at(-1)?.id ?? "original";
  const firstSample = assignment.originalRequirement.includes("续办夹具") && !assignment.previousExecution && !assignment.predecessor;
  assert.ok(!request.tools.some((tool) => ["work_begin", "work_update"].includes(tool.function.name)), "ordinary work must not require model-written ledger transitions");
  if (assignment.previousExecution && !names.includes("work_read")) return call("work_read", {}, `history-${suffix}`);
  if (!names.includes("list_assets")) return call("list_assets", {}, `catalog-${suffix}`);
  const asset = result("list_assets").assets.find((item) => item.kind === "ssh");
  if (asset.status !== "available" || !asset.configuration_revision) {
    if (!names.includes("work_finish")) return call("work_finish", { outcome: "partial", summary: "这台服务器的 SSH 连接还不可用，暂时没有查到实时指标。" }, `partial-${suffix}`);
    return { content: "暂时没有查到实时指标。" };
  }
  if (!names.includes("inspect_host")) return call("inspect_host", {
    asset_ref: asset.id, configuration_revision: asset.configuration_revision, metric: assignment.previousExecution ? "disks" : "system",
  }, `inspect-${suffix}`);
  if (!names.includes("work_finish")) return call("work_finish", {
    outcome: firstSample ? "partial" : "completed",
    summary: firstSample ? "已取得系统指标，磁盘指标仍待采样。" : "已重新连上服务器，并取得本次系统指标。",
  }, `finish-${suffix}`);
  return { content: "本次检查完成。" };
}

async function until(read, predicate, milliseconds = 15000) {
  const deadline = Date.now() + milliseconds;
  let value;
  while (Date.now() < deadline) {
    value = await read();
    if (predicate(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail("Timed out waiting for actual host state: " + JSON.stringify(value));
}

test("two specialist channels share one task, retain their own evidence and receive exactly one combined report after restart", async t => {
  const f=await fixture(t,"super-joint-contribution"), api=f.api, path="/api/projects/"+f.project.id+"/superagent";
  const {routerSessionId:pilot}=await api(path,"POST",{});
  await api("/api/sessions/"+pilot+"/ai/configure","POST",{maxSteps:30});
  const workspace=await f.app.store.workspace(f.project.id);
  for(const name of ["甲","乙"]) await require("node:fs/promises").mkdir(join(workspace,name));
  await api("/api/sessions/"+pilot+"/messages","POST",{text:"让目录专员和文件专员共同检查工作区，甲检查目录，乙复核，最后汇总报告。"},202);
  const ws=await until(()=>api(path), s=>s.workers.some(w=>w.task.state==="completed")&&s.channels.some(c=>c.needsConfirmation));
  const [a,b]=["目录专员","文件专员"].map(name=>ws.workers.find(w=>w.roleName===name));
  assert.equal(a.task.taskId,b.task.taskId);
  assert.notEqual(a.sessionId,b.sessionId);
  assert.notEqual(a.task.executionGoalId,b.task.executionGoalId);
  assert.equal(a.task.collaboration.acceptanceId,undefined);
  assert.deepEqual(a.task.collaboration.participants.map(p=>[p.roleId,p.contributed]),[[a.roleId,true],[b.roleId,false]]);
  const eventPath=`/api/sessions/${pilot}/events?after=${Number.MAX_SAFE_INTEGER}`;
  await api(`${eventPath}&worker=${encodeURIComponent(f.session.id)}`,"GET",undefined,404);
  const eventController=new AbortController();
  try {
    const events=await fetch(f.app.origin+eventPath+`&worker=${a.sessionId}&worker=${b.sessionId}`,{
      headers:{Authorization:`Bearer ${f.app.token}`},signal:AbortSignal.any([eventController.signal,AbortSignal.timeout(5000)]),
    });
    assert.equal(events.status,200);
    const reader=events.body.getReader(),decoder=new TextDecoder();
    const receive=async(marker)=>{
      let text='';
      while(!text.includes(marker)){
        const {value,done}=await reader.read();
        assert.equal(done,false);
        text+=decoder.decode(value,{stream:true});
      }
      return text;
    };
    await receive('event: worker-subscriptions');
    const emitted=[f.session.id,a.sessionId,b.sessionId].map(id=>f.app.store.event(id,'session'));
    for(const event of emitted)f.app.agents.publish(event);
    const text=await receive(`id: ${emitted[2].seq}\n`);
    assert.match(text,new RegExp(`id: ${emitted[1].seq}\\n`));
    assert.doesNotMatch(text,new RegExp(`id: ${emitted[0].seq}\\n`));
  } finally {eventController.abort();}
  for(const worker of [a,b]) {
    const channel=ws.channels.find(c=>c.roleId===worker.roleId);
    assert.deepEqual((await api("/api/sessions/"+channel.sessionId+"/channel/tasks")).map(w=>[w.task.taskId,w.id]),[[a.task.taskId,worker.id]]);
    const detail=await api("/api/sessions/"+worker.sessionId+"/snapshot?taskId="+a.task.taskId);
    assert.equal(detail.superagent.goal.id,worker.task.executionGoalId);
  }
  const question=(await api("/api/sessions/"+b.sessionId+"/ai")).question;
  await api("/api/sessions/"+a.sessionId+"/ai/answer","POST",{id:question.id,answers:{review:["提交"]}},409);
  const summaryStream=new AbortController();
  const summaryEvents=await fetch(f.app.origin+eventPath,{headers:{Authorization:`Bearer ${f.app.token}`},
    signal:AbortSignal.any([summaryStream.signal,AbortSignal.timeout(15000)])});
  let packet;
  const firstSummary=async()=>{
    let buffer='';
    const decoder=new TextDecoder();
    for await(const chunk of summaryEvents.body){
      buffer+=decoder.decode(chunk,{stream:true});
      const frames=buffer.split('\n\n');buffer=frames.pop();
      for(const frame of frames){
        const data=frame.split('\n').find(line=>line.startsWith('data: '));
        const event=data&&JSON.parse(data.slice(6));
        if(event?.pilotSummaryText)return event;
      }
    }
  };
  try{
    await api("/api/sessions/"+b.sessionId+"/ai/answer","POST",{id:question.id,answers:{review:["提交"]}});
    packet=await firstSummary();
    assert.equal(packet.sessionId,pilot);
    assert.equal(packet.conversationProgress,true);
    assert.equal(packet.pilotSummaryText.text,'甲、乙两个目录');
    const during=await api(path),round=during.conversations.find(item=>item.id===packet.pilotSummaryText.roundId);
    assert.equal(round.state,'summarizing');
    assert.deepEqual(round.summary.preview,{seq:packet.seq,text:packet.pilotSummaryText.text});
    assert.equal((await api('/api/sessions/'+pilot+'/snapshot')).messages.some(message=>message.jointReport?.kind==='summary'),false);
  }finally{summaryStream.abort();f.finishJointSummary();}
  const completed=await until(()=>api(path), s=>s.workers.every(w=>w.task.collaboration?.state==="completed" && w.assignmentState==="parked"));
  const receipt=completed.workers[0].task.collaboration.reportId;
  assert.ok(receipt);
  const finalized=await until(()=>api('/api/sessions/'+pilot+'/snapshot'),snapshot=>snapshot.messages.some(message=>message.jointReport?.kind==='summary'));
  const conclusion=finalized.messages.find(message=>message.jointReport?.kind==='summary');
  const done=(await api(path)).conversations.find(round=>round.id===packet.pilotSummaryText.roundId);
  assert.equal(done.summary.id,conclusion.id);
  assert.equal(done.summary.preview,undefined);
  assert.deepEqual(conclusion.jointReport,{taskId:a.task.taskId,reportId:receipt,kind:'summary'});
  assert.equal(conclusion.replyToMessageId,finalized.messages.find(message=>message.role==='user').id);
  assert.equal(conclusion.text,'甲、乙两个目录均已完成本次核对。');
  assert.equal(finalized.messages.filter(message=>message.author?.kind==='specialist'&&message.replyToMessageId===conclusion.replyToMessageId).length,2);
  const goalReceipts=f.app.store.list("superAcceptance").filter(row=>row.scope==="goal");
  assert.deepEqual(goalReceipts,[]);
  const ops=f.app.store.list("superOperations").filter(op=>op.tool==="list_project_files");
  assert.deepEqual(new Set(ops.map(op=>op.goalId)),new Set([a.task.executionGoalId,b.task.executionGoalId]));
  await f.restart();
  for(const channel of ws.channels) {
    const page=await api("/api/sessions/"+channel.sessionId+"/channel");
    assert.deepEqual(page.entries.filter(e=>e.message?.jointReport).map(e=>[e.taskId,e.message.jointReport.reportId]),[[a.task.taskId,receipt]]);
    assert.deepEqual([...new Set(page.entries.flatMap(e=>e.message?.author?[e.message.author.roleId]:[]))],[channel.roleId]);
  }
  const pilotHistory=(await api("/api/sessions/"+pilot+"/snapshot")).messages;
  assert.deepEqual(pilotHistory.filter(m=>m.jointReport&&!m.jointReport.kind).map(m=>m.jointReport.reportId),[receipt]);
  assert.deepEqual(pilotHistory.filter(m=>m.jointReport?.kind==='summary').map(m=>m.id),[conclusion.id]);
  assert.deepEqual(new Set(pilotHistory.filter(m=>m.author?.taskId===a.task.taskId).map(m=>m.author.roleId)),new Set([a.roleId,b.roleId]));
});

test("paused multi-specialist joint task still queues task-summary with partial outcome and no fabricated acceptance", async t => {
  const f = await fixture(t, "super-joint-paused"), api = f.api, path = "/api/projects/" + f.project.id + "/superagent";
  const { routerSessionId: pilot } = await api(path, "POST", {});
  await api("/api/sessions/" + pilot + "/messages", "POST", { text: "让两位专员并行做一轮只读复测。" }, 202);
  await until(() => api(path), s => s.workers.length === 2 && s.workers.every(w => w.assignmentState === "parked" && w.task.state === "paused"));
  const finalized = await until(() => api("/api/sessions/" + pilot + "/snapshot"), snapshot => snapshot.messages.some(m => m.jointReport?.kind === "summary"));
  const conclusion = finalized.messages.find(m => m.jointReport?.kind === "summary");
  assert.match(conclusion.text, /两位专员均已完成阶段采样/);
  assert.equal(f.app.store.list("superAcceptance").length, 0);
  const summaryRound = f.app.store.list("superConversations").find(r => r.kind === "task-summary");
  assert.ok(summaryRound);
  assert.deepEqual(summaryRound.taskSummary.reports.map(r => r.outcome), ["partial", "partial"]);
});

test("application defaults apply to saved and new projects without overwriting Memory or Watchdog records", async t => {
  const f = await fixture(t);
  const projectId = f.project.id;
  const scope = f.app.memory.scope('project', projectId);
  const user = f.app.memory.scope('user');
  const savedMemory = {useEnabled:true, extractionEnabled:true, revision:7};
  const savedUserMemory = {useEnabled:true, extractionEnabled:false, revision:2};
  const savedWatchdog = {mode:'guide', revision:3};
  f.app.store.put('memorySettings', scope.key, savedMemory);
  f.app.store.put('memorySettings', user.key, savedUserMemory);
  f.app.store.put('superWatchdogPolicy', projectId, savedWatchdog);
  await f.app.memory.remember(scope, {title:'已保存的项目知识', body:'PREVIOUS_MEMORY_FIXTURE', expectedRevision:0});
  const finding = f.app.superagent.watchdog.recordIncident({
    projectId, workerId:'previous-worker', sessionId:f.session.id, executionId:'previous-execution', taskId:'previous-task', generation:1,
  }, '已有的巡检记录');

  await f.restart();
  const other = await f.api('/api/projects', 'POST', {name:'无自定义配置的项目'});
  const watchdog = `/api/projects/${projectId}/watchdog`;
  const memory = `/api/memory/scopes/${scope.key}`;
  const projectQuery = `?projectId=${projectId}`;
  assert.deepEqual(await f.api(watchdog), {mode:'observe'});
  assert.deepEqual(await f.api(`/api/projects/${other.id}/watchdog`), {mode:'observe'});
  await f.api(watchdog, 'PUT', {mode:'guide'}, 405);
  assert.deepEqual(await f.api(watchdog, 'PUT', {mode:'observe'}), {mode:'observe'});
  const view = await f.api(memory + projectQuery);
  assert.deepEqual(view.settings, {useEnabled:false, extractionEnabled:false, revision:7});
  assert.equal(view.items[0].body, 'PREVIOUS_MEMORY_FIXTURE');
  assert.deepEqual((await f.api(`/api/memory/scopes/${user.key}`)).settings, {useEnabled:false, extractionEnabled:false, revision:2});
  assert.deepEqual(f.app.memory.settings(f.app.memory.scope('project', other.id)), {useEnabled:false, extractionEnabled:false, revision:0});
  await f.api(memory + '/settings' + projectQuery, 'PATCH', {useEnabled:true, extractionEnabled:true, expectedRevision:7}, 405);
  assert.deepEqual(await f.api(memory + '/settings' + projectQuery, 'PATCH', {useEnabled:false, extractionEnabled:false, expectedRevision:7}), view.settings);

  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text:'以后先给结论。'}, 202);
  await f.wait(['completed']);
  assert.ok(f.requests.every(request => !JSON.stringify(request.messages).includes('PREVIOUS_MEMORY_FIXTURE')));
  assert.equal(f.app.store.list('memoryJobs').length, 0);
  assert.deepEqual(f.app.store.get('memorySettings', scope.key), savedMemory);
  assert.deepEqual(f.app.store.get('memorySettings', user.key), savedUserMemory);
  assert.deepEqual(f.app.store.get('superWatchdogPolicy', projectId), savedWatchdog);
  assert.deepEqual(f.app.superagent.watchdog.records(projectId), [finding]);
});

test("timed Watchdog reviews a live SDK Worker and queues one guide; an actual result still settles the task", {timeout:20_000}, async t=>{
  const f=await fixture(t,"super-watchdog-guide",{allowAutomationOverrides:true}), project="/api/projects/"+f.project.id;
  const {routerSessionId}=await f.api(project+"/superagent","POST",{});
  const settings=project+"/watchdog";
  assert.deepEqual(await f.api(settings),{mode:"observe"});
  assert.deepEqual(await f.api(settings,"PUT",{mode:"guide"}),{mode:"guide"});
  await f.api("/api/sessions/"+routerSessionId+"/ai/configure","POST",{maxSteps:24});
  await f.api("/api/sessions/"+routerSessionId+"/messages","POST",{text:"让项目检查员检查本项目目录，并报告结果。"},202);
  try {
    await until(async()=>f.holdingWatchdogWorker,Boolean);
    const worker=(await f.api(project+"/superagent")).workers[0];
    const snapshot=()=>f.api("/api/sessions/"+worker.sessionId+"/snapshot?taskId="+worker.task.taskId);
    let time=Date.now();
    f.app.superagent.watchdog.clock=()=>time;
    for(let i=0;i<4;i++){await f.app.superagent.scanWatchdog();time+=60_000;}
    const current=await snapshot(), findings=current.superagent.watchdog.findings;
    assert.equal(findings.length,1);
    assert.equal(findings[0].kind,"stalled");
    assert.equal(findings[0].action,"guided");
    assert.equal(current.superagent.task.acceptanceState,"not_evaluated");
    f.releaseWatchdogWorker();
    await until(snapshot,s=>s.superagent.watchdog.findings[0]?.action==="recovered" && s.superagent.task.state==="completed");
    await f.restart();
    assert.equal((await snapshot()).superagent.watchdog.findings.length,1);
  } finally {f.releaseWatchdogWorker();}
});

test('a native Worker reaches the task deadline while waiting for the model and returns its receipts',{timeout:20000},async t=>{
 const f=await fixture(t,"super-watchdog-guide"),project="/api/projects/"+f.project.id;
 const {routerSessionId}=await f.api(project+"/superagent","POST",{});
 const send=f.app.agents.send.bind(f.app.agents);
 f.app.agents.send=(sessionId,...args)=>{
   const worker=f.app.store.list('superWorkers').find(worker=>worker.sessionId===sessionId&&!worker.inline);
   if(worker){
     const goal=f.app.store.require('superGoals',worker.taskId);
     goal.deadlineAt=new Date(Date.now()+2000).toISOString();
     f.app.store.put('superGoals',goal.id,goal);
   }
   return send(sessionId,...args);
 };
 await f.api("/api/sessions/"+routerSessionId+"/messages","POST",{text:"让项目检查员检查本项目目录，并报告结果。"},202);
 await until(async()=>f.holdingWatchdogWorker,Boolean);
 const {workers:[worker]}=await settledSubagentTask(f);
 f.releaseWatchdogWorker();
 assert.equal(worker.task.state,"paused");assert.equal(worker.task.summary,"deadline_reached");
 const pilot=await f.api(`/api/sessions/${routerSessionId}/snapshot`);
 const reply=pilot.messages.find(message=>message.author?.workerId===worker.id);
 assert.match(reply.text,/已到截止时间/);
 assert.match(reply.text,/条成功返回的工具回执/);
 assert.ok(reply.author.durationMs>=1000&&reply.author.durationMs<5000);
});

test("Watchdog identifies a real provider 503 and retries the same SDK assignment after the service recovers", {timeout:30_000}, async t=>{
  const f=await fixture(t,"super-watchdog-outage",{allowAutomationOverrides:true}), project="/api/projects/"+f.project.id;
  const {routerSessionId}=await f.api(project+"/superagent","POST",{});
  await f.api(project+"/watchdog","PUT",{mode:"guide"});
  f.failWorkerRequests();
  await f.api("/api/sessions/"+routerSessionId+"/ai/configure","POST",{maxSteps:24});
  await f.api("/api/sessions/"+routerSessionId+"/messages","POST",{text:"请安排项目检查员检查当前工作区并报告。"},202);
  const state=await until(()=>f.api(project+"/superagent"),s=>s.workers.some(w=>w.assignmentState==="parked"));
  const worker=state.workers[0], snapshot=()=>f.api("/api/sessions/"+worker.sessionId+"/snapshot");
  const failed=await snapshot();
  assert.ok(failed.superagent.watchdog.findings.some(record=>record.kind==="infrastructure"),"missing structured provider failure: "+JSON.stringify(failed.ai.cards.filter(c=>c.type==="error").map(c=>c.data?.failure)));
  assert.equal(f.app.store.list("superWatchdogRetry").length,1);
  f.restoreWorkerRequests();
  f.app.superagent.watchdogClock=()=>Date.now()+65_000;
  await f.app.superagent.scanWatchdog();
  const recovered=await until(snapshot,s=>s.superagent.watchdog.findings.some(record=>record.action==="recovered"));
  assert.equal(recovered.superagent.task.taskId,worker.task.taskId);
  assert.equal(recovered.superagent.task.acceptanceState,"not_evaluated");
});

async function prepareCodexProtocolFixture(app,mode){
 const fs=require('node:fs/promises'),registry=app.agents.external.registry;
 const root=registry.runtimeRoot();await fs.mkdir(join(root,'node_modules/@openai/codex/bin'),{recursive:true});
 await fs.writeFile(registry.engineEntry(),'// owned protocol fixture; launch is overridden below');
 await fs.writeFile(join(root,'node_modules/@openai/codex/package.json'),JSON.stringify({version:'0.170.0'}));
 app.agents.external.launch=async(profile,directory,_signal,mcp,requestedModel)=>{
  const source=registry.local.current(),auth=JSON.parse(await fs.readFile(join(source.home,'auth.json'),'utf8'));
  const model=requestedModel??profile.modelOverride??'gpt-6.1-sol';
  return {executable:process.execPath,args:[join(__dirname,'test-fixtures/codex-app-server.cjs')],cwd:directory,env:{LAKE_TEST_ACP_SCENARIO:mode,LAKE_TEST_ACP_SOCKET:mcp?.args.at(-1),
    ...(mode==='super-acp-model-switch'&&{LAKE_TEST_ACP_WINDOW:model==='gpt-6.1-sol'?'65536':'131072'}),
    ...(mode==='super-acp-public-text-finish-gate'&&{LAKE_TEST_ACP_RELEASE_FILE:join(app.store.home,'release-specialist-finish')})},
    observed:{model,modelProvider:'openai',reasoningEffort:'max',authenticated:!!auth.tokens?.access_token,authMode:auth.tokens?.access_token?'chatgpt':'none'}};
 };
}

async function startSubagentTask(t, mode, memory = false, legacyMaxSteps = 24, permissions = {}) {
  const f = await fixture(t, mode, {allowAutomationOverrides:memory});
  if(mode.includes('acp')){await f.enableCodexFixture();await f.api(`/api/projects/${f.project.id}/external-agents/codex`,'PUT',{enabled:true,expectedRevision:0});await f.api(`/api/projects/${f.project.id}/external-agents/codex/probe`,'POST',{});}
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`, "POST", { maxSteps: legacyMaxSteps, ...permissions });
  if (memory) {
    const scope = f.app.memory.scope("project", f.project.id);
    f.app.memory.setSettings(scope, {useEnabled:true,extractionEnabled:true,expectedRevision:0});
  }
  const workspace = await f.app.store.workspace(f.project.id);
  await writeFile(join(workspace, "child-evidence-a.txt"), "ACTUAL_CHILD_EVIDENCE_A");
  await writeFile(join(workspace, "child-evidence-b.txt"), "ACTUAL_CHILD_EVIDENCE_B");
  await writeFile(join(f.home, "outside-task.txt"), "OUTSIDE_TASK_SENTINEL");
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", {
    text: "请安排项目检查员，按需要创建临时子智能体，核对本项目的实际工作区证据。",
  }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (value) => value.workers.length === 1);
  return { f, project, worker: state.workers[0], workspace };
}

async function settledSubagentTask(f) {
  return until(() => f.api(`/api/projects/${f.project.id}/superagent`), (value) =>
    value.workers.length === 1 && value.workers[0].assignmentState === "parked" &&
    !value.conversations?.some(round=>round.kind==='task-summary'&&['queued','summarizing'].includes(round.state)));
}

function assertNativeRun(run, worker, goal) {
  assert.equal(run.source, "native_subagent");
  assert.equal(run.taskId, goal.id);
  assert.equal(run.workerId, worker.id);
  assert.equal(run.sessionId, worker.sessionId);
  assert.ok(run.childSessionId && run.childSessionId !== worker.sessionId, "child execution needs its own SDK session");
  assert.ok(Array.isArray(run.cards), "child tool details must be retained on its actual run");
}

function childRequests(f) {
  return f.requests.filter((request) => !isTaskSummaryRequest(request)&&!request.tools?.some((tool) => ["route_work", "work_finish"].includes(tool.function?.name)));
}

function executionRecordBytes(f) {
  return JSON.stringify(f.app.store.db.prepare(
    "SELECT kind,id,value FROM records WHERE kind IN ('views','superOperations','superGoals','superAcceptance') ORDER BY kind,id",
  ).all());
}

async function readExecutionProjections(f, sessionId) {
  const count = f.app.store.view(sessionId).cards.length;
  return [
    (await f.api(`/api/sessions/${sessionId}/snapshot`)).ai,
    await f.api(`/api/sessions/${sessionId}/ai`),
    await f.api(`/api/sessions/${sessionId}/ai?before=${count}`),
    await f.api(`/api/sessions/${sessionId}/ai/snapshot?before=${count}`),
  ];
}

test("pure TS host authenticates, runs native, streams and restores history", async (t) => {
  const f = await fixture(t);
  assert.equal((await fetch(f.app.origin + "/api/catalog")).status, 401);
  const reviewPath=`/api/sessions/${f.session.id}/operator-effect-review/unknown-operation`;
  for(const route of ['operator-effect-review','operation-reconciliation']) for(const method of ['GET','POST'])
    await f.api(`/api/sessions/${f.session.id}/${route}/unknown-operation`,method,method==='POST'?{}:undefined,410);
  for(const method of ['GET','POST']) {
    assert.equal((await fetch(f.app.origin+reviewPath,{method})).status,401);
    assert.equal((await fetch(f.app.origin+reviewPath,{method,headers:{Authorization:`Bearer ${f.app.token}`,Origin:'https://untrusted.invalid'}})).status,403);
  }
  assert.equal(
    (
      await fetch(f.app.origin + "/api/catalog", {
        headers: { Authorization: `Bearer ${f.app.token}`, Origin: "https://untrusted.invalid" },
      })
    ).status,
    403,
  );
  assert.equal((await f.api("/api/bootstrap")).backendRuntime, "typescript");
  assert.equal((await f.api("/api/bootstrap")).aiRuntime, "typescript");
  assert.equal((await f.api("/api/bootstrap")).memoryEngine, "layered");
  const original = f.app.store.session(f.session.id);
  original.options.agentRuntime = "previous_runtime";
  f.app.store.put("sessions", original.id, original);
  assert.equal((await f.api(`/api/sessions/${f.session.id}/ai/options`)).agentRuntime, "typescript");
  assert.equal(f.app.store.session(f.session.id).options.agentRuntime, "previous_runtime", "presentation must not rewrite stored options or permission inputs");
  await assert.rejects(startLakeServer(f.options), /已有后端/);
  await assert.rejects(
    startLakeServer({ ...f.options, data: join(f.home, "another-data") }),
    /已有后端/,
  );
  await f.api(
    `/api/sessions/${f.session.id}/messages`,
    "POST",
    { text: "Remember exact token LakeHistoryOne" },
    202,
  );
  const view = await f.wait(["completed", "failed"]);
  assert.equal(view.status, "completed", JSON.stringify(view));
  assert.ok(
    view.cards.some((card) => card.type === "message" && card.content.includes("Lake TS 完成")),
  );
  const snapshot = await f.api(`/api/sessions/${f.session.id}/snapshot`);
  assert.equal(snapshot.messages.length, 2);
  assert.ok(
    f.app.store
      .events(f.session.id, 0)
      .some((event) => event.textUpdate?.content.includes("Lake TS 完成")),
    "upstream stream must reach Lake events before the final snapshot",
  );
  const raw = await readFile(join(f.home, "data/lake-typescript.sqlite"));
  assert.ok(!raw.includes(Buffer.from("synthetic-secret-no-real-credential")));
  let legacyBytes;
  await f.restart(async () => {
    const {rename} = require("node:fs/promises");
    await rename(join(f.options.data, sessionArchiveName), join(f.options.data, legacySessionArchiveName));
    legacyBytes = await readFile(join(f.options.data, legacySessionArchiveName));
  });
  assert.deepEqual(await readFile(join(f.options.data, legacySessionArchiveName)), legacyBytes, "archive migration retains the original bytes");
  assert.ok((await readFile(join(f.options.data, sessionArchiveName))).length > 0);
  await f.api(
    `/api/sessions/${f.session.id}/messages`,
    "POST",
    { text: "Use the earlier token" },
    202,
  );
  const second = await f.wait(["completed", "failed"]);
  assert.equal(second.status, "completed", JSON.stringify(second));
  assert.ok(
    JSON.stringify(f.requests.at(-1)).includes("LakeHistoryOne"),
    "canonical Agent SDK history must survive restart",
  );
});

test("Agent SDK Write remains blocked until Lake approval and rejection has no side effect", async (t) => {
  const f = await fixture(t, "write");
  await f.api(
    `/api/sessions/${f.session.id}/messages`,
    "POST",
    { text: "Write the fixture file" },
    202,
  );
  let view = await f.wait(["waiting_approval", "failed", "completed"]);
  assert.equal(view.status, "waiting_approval", JSON.stringify(view));
  await assert.rejects(access(f.target));
  await f.api(`/api/sessions/${f.session.id}/ai/decision`, "POST", {
    id: view.pending.id,
    accept: false,
  });
  view = await f.wait(["completed", "failed"]);
  assert.equal(view.status, "completed", JSON.stringify(view));
  await assert.rejects(access(f.target));
  await f.api(
    `/api/sessions/${f.session.id}/messages`,
    "POST",
    { text: "Now write it after explicit approval" },
    202,
  );
  view = await f.wait(["waiting_approval", "failed", "completed"]);
  // The model fixture treats previous tool messages as completion; use a new session
  // for the independent positive write so a prior rejection cannot become a grant.
  const fresh = await f.api(`/api/projects/${f.project.id}/sessions`, "POST", {});
  await f.api(`/api/sessions/${fresh.id}/messages`, "POST", { text: "Write with approval" }, 202);
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    view = await f.api(`/api/sessions/${fresh.id}/ai`);
    if (view.status === "waiting_approval" || view.status === "failed") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(view.status, "waiting_approval", JSON.stringify(view));
  await f.api(`/api/sessions/${fresh.id}/ai/decision`, "POST", {
    id: view.pending.id,
    accept: true,
  });
  while (Date.now() < deadline) {
    view = await f.api(`/api/sessions/${fresh.id}/ai`);
    if (["completed", "failed"].includes(view.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(view.status, "completed", JSON.stringify(view));
  assert.equal(await readFile(f.target, "utf8"), "approved");
});

test("cancelling a pending write cannot dispatch it or trigger another model request", async (t) => {
  const f = await fixture(t, "write");
  await f.api(`/api/sessions/${f.session.id}/messages`, "POST", { text: "Write the file" }, 202);
  const pending = await f.wait(["waiting_approval", "failed", "completed"]);
  assert.equal(pending.status, "waiting_approval", JSON.stringify(pending));
  const calls = f.calls;
  await f.api(`/api/sessions/${f.session.id}/ai/abort`, "POST", {});
  assert.equal((await f.wait(["cancelled"])).status, "cancelled");
  await f.api(
    `/api/sessions/${f.session.id}/ai/decision`,
    "POST",
    { id: pending.pending.id, accept: true },
    409,
  );
  assert.equal(f.calls, calls);
  await assert.rejects(access(f.target));
});

test("credentials split across provider chunks are removed before events and canonical persistence", async (t) => {
  const f = await fixture(t, "secret");
  await f.api(
    `/api/sessions/${f.session.id}/messages`,
    "POST",
    { text: "Render the response" },
    202,
  );
  const view = await f.wait(["completed", "failed"]);
  assert.equal(view.status, "completed", JSON.stringify(view));
  const secret = "synthetic-secret-no-real-credential";
  const canonical = await f.app.agents.sessions.messages({ sessionID: f.session.id });
  assert.ok(JSON.stringify(canonical).includes("[REDACTED]"), "the canonical upstream transcript must contain the safe replacement");
  const artifacts = [
    view,
    f.app.store.events(f.session.id, 0),
    canonical,
  ];
  assert.ok(!JSON.stringify(artifacts).includes(secret));
  assert.ok(JSON.stringify(artifacts).includes("[REDACTED]"));
});

for(const mode of ['model-error-http','model-error-stream'])test(`Pilot retains redacted provider failure and accepts an explicit retry (${mode})`,async(t)=>{
  const f=await fixture(t,mode);
  const project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
  const session=project.routerSessionId;
  await f.api(`/api/sessions/${session}/messages`,'POST',{text:'仅回复测试文本，不调用工具。'},202);
  const failed=await until(()=>f.api(`/api/sessions/${session}/ai`),view=>view.status==='failed');
  const card=failed.cards.filter(card=>card.type==='error').at(-1);
  assert.match(card.content,/SYNTHETIC_PROVIDER_REJECTION/,JSON.stringify(card));
  assert.ok(!card.content.includes('Turn execution failed'));
  assert.equal(card.data.failure.source,'provider');
  if(mode==='model-error-http')assert.equal(card.data.failure.statusCode,401);
  const input=f.app.store.list('superInputs').find(item=>item.sessionId===session);
  assert.equal(input.disposition,'blocked');assert.equal(input.error,card.content);
  assert.equal(f.app.store.list('superOperations').length,0);
  const canonical=await f.app.agents.sessions.messages({sessionID:session});
  assert.ok(!JSON.stringify([failed,canonical,f.app.store.events(session,0)]).includes('synthetic-secret-no-real-credential'));
  assert.ok(JSON.stringify([failed,canonical]).includes('[REDACTED]'));
  const calls=f.calls;await f.restart();assert.equal(f.calls,calls,'restart cannot retry a failed model or business operation');
  f.recoverModel();
  await f.api(`/api/sessions/${session}/messages`,'POST',{text:'重新测试，仅回复文本。'},202);
  await until(()=>f.api(`/api/sessions/${session}/ai`),view=>view.status==='completed');
  assert.equal(f.app.store.list('superInputs').find(item=>item.id===input.id).disposition,'blocked','a fresh request does not replay the blocked input');
});

test("retired workspace tags stay in storage while session icons remain editable", async (t) => {
  const f = await fixture(t);
  const sessionPath = `/api/sessions/${f.session.id}`;
  const path = `${sessionPath}/presentation`;
  const save = (data, status = 200) => f.api(path, "PUT", data, status);
  const tag = { id: "old-tag", projectId: f.project.id, name: "Database", color: "purple" };
  const legacy = { ...f.app.store.session(f.session.id), tags: [tag] };
  f.app.store.put("tags", tag.id, tag);
  f.app.store.put("sessions", f.session.id, legacy);
  f.app.store.put("sessionPresentation", f.session.id, { icon: "chat", revision: 0, tagIds: [tag.id] });
  const before = (await f.api(`${sessionPath}/snapshot`)).session;
  const catalog = await f.api("/api/catalog");
  assert.ok(!("tags" in before));
  assert.ok(!("tags" in catalog));
  assert.ok(!("tags" in catalog.sessions.find(({ id }) => id === f.session.id)));
  await f.api(`/api/projects/${f.project.id}/tags`, "POST", { name: "New tag", color: "blue" }, 404);
  await f.api(`/api/tags/${tag.id}`, "PUT", { name: "Data", color: "blue" }, 404);
  await f.api(`/api/tags/${tag.id}`, "DELETE", undefined, 404);
  await save({ icon: "database", tagIds: [], revision: 0 }, 410);
  await save({ icon: "javascript:alert(1)", revision: 0 }, 400);
  await save({ icon: "database", revision: "0" }, 400);
  await save({ icon: "database", revision: -1 }, 400);
  assert.equal(f.app.store.cursor(f.session.id), 0, "rejected edits must not emit events");
  let saved = await save({ icon: "database", revision: 0 });
  assert.ok(!("tags" in saved));
  assert.equal(saved.icon, "database");
  assert.equal(saved.presentationRevision, 1);
  assert.equal(saved.updatedAt, before.updatedAt);
  assert.equal(saved.status, before.status);
  await save({ icon: "chat", revision: 0 }, 409);
  // A model update holding an older session snapshot cannot overwrite metadata.
  f.app.store.put("sessions", before.id, legacy);
  assert.equal(f.app.store.session(before.id).icon, "database");
  await f.restart();
  saved = (await f.api(`${sessionPath}/snapshot`)).session;
  assert.ok(!("tags" in saved));
  assert.equal(saved.icon, "database");
  assert.equal(saved.presentationRevision, 1);
  assert.deepEqual(f.app.store.get("tags", tag.id), tag);
  assert.deepEqual(f.app.store.get("sessionPresentation", f.session.id).tagIds, [tag.id]);
  assert.equal(f.app.store.events(f.session.id, 0).length, 1);
});

test("retired workspace schedule routes are unavailable", async (t) => {
  const f = await fixture(t);
  const path = `/api/projects/${f.project.id}/schedules`;
  await f.api(path, "GET", undefined, 404);
  await f.api(`${path}/old-schedule`, "GET", undefined, 404);
  await f.api(`${path}/old-schedule`, "PATCH", { enabled: true, expectedRevision: 1 }, 404);
  await f.api(`${path}/old-schedule/grant`, "POST", {}, 404);
});

test("session pinning and ordering preserve activity, enforce group scope and reject stale concurrent moves", async (t) => {
  const f = await fixture(t);
  const second = await f.api(`/api/projects/${f.project.id}/sessions`, "POST", {});
  const other = await f.api("/api/projects", "POST", { name: "Other" });
  const foreign = await f.api(`/api/projects/${other.id}/sessions`, "POST", {});
  const hidden = await f.api(`/api/projects/${f.project.id}/sessions`, "POST", {});
  f.app.store.put("aiScopes", hidden.id, { scope: "resource-terminal" });
  const move = (sessionId, pinned, beforeId, revision, status = 200) =>
    f.api(`/api/projects/${f.project.id}/session-navigation`, "POST", { sessionId, pinned, beforeId, revision }, status);
  await move(foreign.id, true, null, 0, 404);
  await move(hidden.id, true, null, 0, 404);
  await move(f.session.id, false, foreign.id, 0, 404);
  await move(f.session.id, false, f.session.id, 0, 400);
  await move(f.session.id, "true", null, 0, 400);
  await move(f.session.id, true, null, undefined, 400);
  const before = f.app.store.session(f.session.id);
  let saved = await move(f.session.id, false, second.id, 0);
  assert.equal(saved.navigationPosition, 0);
  assert.equal(f.app.store.session(second.id).navigationPosition, 1);
  assert.equal(saved.updatedAt, before.updatedAt);
  assert.equal(saved.status, before.status);
  await move(second.id, true, null, 0, 409);
  assert.equal(f.app.store.session(second.id).pinned, false);
  saved = await move(f.session.id, true, null, 1);
  assert.equal(saved.navigationRevision, 2);
  await move(second.id, false, f.session.id, 2, 404);
  saved = await move(second.id, true, f.session.id, 2);
  assert.equal(saved.navigationPosition, 0);
  assert.equal(f.app.store.session(f.session.id).navigationPosition, 1);
  await f.restart();
  assert.equal(f.app.store.session(second.id).pinned, true);
  const competing = await Promise.all([f.session.id, second.id].map(async (sessionId) => {
    const response = await fetch(`${f.app.origin}/api/projects/${f.project.id}/session-navigation`, {
      method: "POST",
      headers: { Authorization: `Bearer ${f.app.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, pinned: false, beforeId: null, revision: 3 }),
    });
    return { status: response.status, value: await response.json() };
  }));
  assert.deepEqual(competing.map((result) => result.status).sort(), [200, 409]);
  assert.equal(competing.find((result) => result.status === 200).value.navigationRevision, 4);
  const catalog = await f.api("/api/catalog");
  assert.ok(catalog.sessions.filter((s) => s.projectId === f.project.id).every((s) => s.navigationRevision === 4));
  const secondBefore = f.app.store.session(second.id);
  await f.api(`/api/sessions/${f.session.id}`, "DELETE");
  await move(second.id, false, f.session.id, 4, 404);
  assert.equal(f.app.store.session(second.id).navigationRevision, 4);
  assert.equal(f.app.store.session(second.id).pinned, secondBefore.pinned);
});

test("invalid JSON bodies cannot enter persistent navigation mutations", async (t) => {
  const f = await fixture(t);
  const url = `${f.app.origin}/api/sessions/${f.session.id}/presentation`;
  for (const body of ["null", "[]", "true", "", "{oops"]) {
    const response = await fetch(url, {
      method: "PUT",
      headers: { Authorization: `Bearer ${f.app.token}`, "Content-Type": "application/json" },
      body,
    });
    assert.equal(response.status, 400);
  }
  const response = await fetch(url, {
    method: "PUT",
    headers: { Authorization: `Bearer ${f.app.token}`, "Content-Type": "text/plain" },
    body: JSON.stringify({ icon: "database", revision: 0 }),
  });
  assert.equal(response.status, 415);
  assert.equal(f.app.store.session(f.session.id).presentationRevision, 0);
});

test("explicit TS Dev imports model configuration once without copying credentials or touching the Go database", async (t) => {
  const f = await fixture(t, "text", {legacyDev:true});
  const catalogFile = join(f.options.data, "providers.json");
  const oldCatalog = await readFile(catalogFile);
  const legacyKey = join(f.home, "secrets/provider-fixture.key");
  const bootstrap = await f.api("/api/bootstrap");
  assert.equal(bootstrap.backendRuntime, "typescript");
  assert.equal(bootstrap.modelConfigured, true);
  const catalog = await f.api("/api/settings/providers");
  assert.equal(catalog.activeProviderId, "legacy.fixture");
  assert.equal(catalog.providers[0].keyConfigured, true);
  assert.ok(!JSON.stringify(catalog).includes("credentialRef"));
  assert.ok(!JSON.stringify(catalog).includes("synthetic-secret"));
  await assert.rejects(access(join(f.home, "secrets/model-legacy.fixture.json")));
  await f.api(`/api/sessions/${f.session.id}/messages`, "POST", { text: "Use the existing Dev provider" }, 202);
  assert.equal((await f.wait(["completed", "failed"])).status, "completed");
  assert.equal(f.calls, 1);
  assert.deepEqual(await readFile(catalogFile), oldCatalog);
  assert.equal(await readFile(join(f.options.data, "lake-web.sqlite"), "utf8"), "legacy database sentinel");
  await f.api("/api/settings/providers/legacy.fixture", "DELETE");
  await f.restart();
  assert.deepEqual((await f.api("/api/settings/providers")).providers, [], "a deleted TS provider must not be reimported");
  assert.deepEqual(await readFile(catalogFile), oldCatalog);
  assert.equal(await readFile(legacyKey, "utf8"), "synthetic-secret-no-real-credential");
});

test("Dev opt-in never permits the production Home, and daily Dev still requires explicit opt-in", async (t) => {
  const f = await fixture(t);
  const userHome = require("node:os").homedir();
  await assert.rejects(startLakeServer({ ...f.options, home: join(userHome, ".lake"), development: true }), /独立 Home/);
  await assert.rejects(startLakeServer({ ...f.options, home: join(userHome, ".lake-dev"), development: false }), /独立 Home/);
});

test('production profile imports only its own legacy catalog, keeps originals and does not replay work',async t=>{
 const f=await fixture(t),source=await seedLegacyCatalog(f),fs=require('node:fs/promises');
 const old=await readFile(source.path),oldRuntime=await readFile(source.runtimePath),root=f.options.home;
 await fs.mkdir(join(root,'secrets'),{recursive:true,mode:0o700});
 const privateFile=join(root,'secrets','production-fixture');
 await fs.writeFile(privateFile,'synthetic-production-private',{mode:0o600});
 const publicFile=join(f.options.data,'providers.json');
 await fs.writeFile(publicFile,JSON.stringify({version:1,providers:[{id:'production-fixture',name:'Production fixture',enabled:true,baseURL:f.gatewayURL,credentialRef:'production-fixture',models:[{id:'fixture',name:'fixture',enabled:true}]}],activeProviderId:'production-fixture',activeModelId:'fixture',activeSource:'native'}),{mode:0o600});
 const publicBefore=await readFile(publicFile);
 // Remove only the fixture's initial TS provider catalog, not any real data.
 for(const provider of f.app.store.list('providers'))f.app.store.delete('providers',provider.id);
 f.app.store.delete('settings','modelSelection');
 f.options.production=true;f.options.importLegacy=true;
 await f.restart();
 assert.ok((await f.api('/api/settings/providers')).providers.some(row=>row.id==='production-fixture'));
 assert.equal(f.app.store.get('settings','modelSelection').providerId,'production-fixture');
 assert.equal(await readFile(privateFile,'utf8'),'synthetic-production-private');
 assert.equal(f.app.store.get('projects','old-project').name,'已有项目');
 assert.equal(f.calls,0);assert.equal(f.app.store.list('superOperations').length,0);
 assert.deepEqual(await readFile(source.path),old);assert.deepEqual(await readFile(source.runtimePath),oldRuntime);assert.deepEqual(await readFile(publicFile),publicBefore);
 const rows=f.app.store.list('sessions').length;await f.restart();
 assert.equal(f.app.store.list('sessions').length,rows);assert.equal(f.calls,0);
 assert.deepEqual(await readFile(source.path),old);
});

test('import-only preparation does not start task, queue or memory runtimes',async t=>{
 const f=await fixture(t);await f.app.close();
 const app=await startLakeServer({...f.options,production:true,importLegacy:true,importOnly:true});
 try{assert.equal(app.superagent,undefined);assert.equal(app.memory,undefined);assert.equal(app.origin,'');assert.equal(f.calls,0);}
 finally{await app.close();}
});

test('Dev provider import preserves declared modality and reasoning metadata without probing or importing arbitrary fields', async t => {
  const f = await fixture(t, 'legacy-rich-model-flags', {legacyDev:true}), model = (await f.api('/api/settings/providers')).providers[0].models[0];
  for (const key of ['supportsVideoInput', 'supportsAudioInput', 'supportsPdfInput', 'supportsNativeWebSearch', 'imageInputDetected']) assert.equal(model[key], true);
  assert.equal(model.imageInputMode, 'on'); assert.deepEqual(model.reasoningCapability, {levels: ['low', 'high'], default: 'high', source: 'saved-settings'});
  assert.equal(model.ignoredPrivateField, undefined); assert.equal(f.calls, 0);
});

test("native Pilot creates a stable specialist and independent Worker, with evidence-backed completion and persistent channels", async (t) => {
  const f = await fixture(t, "super-inspect");
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  const again = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  assert.equal(project.routerSessionId, again.routerSessionId);
  const provider = (await f.api('/api/settings/providers')).providers[0]; provider.models[0].reasoningCapability = {levels: ['low', 'high'], source: 'provider'};
  await f.api(`/api/settings/providers/${provider.id}`, 'PUT', provider);
  const reasoningPath = `/api/sessions/${project.routerSessionId}/ai/reasoning`, reasoning = await f.api(reasoningPath);
  await f.api(reasoningPath, 'POST', {modelId: reasoning.modelId, effort: 'high'});
  const workspace = await f.app.store.workspace(f.project.id);
  await writeFile(join(workspace, "actual-evidence.txt"), "real fixture file");
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "请创建项目检查员，并检查这个项目工作区的实际文件。" }, 202);
  const result = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers.some((worker) => worker.task.state === "completed"));
  assert.equal(result.active, true);
  assert.equal(result.workers.length, 1);
  const worker = result.workers[0];
  assert.equal(worker.task.acceptanceState, "not_evaluated");
  assert.notEqual(worker.sessionId, project.routerSessionId);
  assert.equal(f.app.store.session(worker.sessionId).options.reasoningEffort, 'high');
  assert.equal(f.requests.find(isIndependentWorkerRequest).reasoning_effort, 'high', 'the frozen source choice reaches the independent Worker model');
  assert.equal(result.channels.length, 1);
  assert.equal(result.channels[0].roleId, worker.roleId);
  const snapshot = await f.api(`/api/sessions/${worker.sessionId}/snapshot`);
  assert.equal(snapshot.session.workspaceRole, "worker");
  assert.equal(snapshot.superagent.task.taskId, worker.task.taskId);
  const {measuredAt,...context}=snapshot.superagent.execution.context;
  assert.ok(Number.isFinite(Date.parse(measuredAt)));
  assert.deepEqual(context,{basis:'input',usedTokens:10,windowTokens:128000,outputTokens:3});
  assert.equal(snapshot.superagent.goal.items[0].status, "completed");
  const operations = f.app.store.list("superOperations");
  assert.equal(operations.length, 1);
  assert.equal(operations[0].status, "succeeded");
  assert.ok(JSON.stringify(operations[0].output).includes("actual-evidence.txt"));
  assert.equal(f.app.store.list("superAcceptance").filter((receipt) => receipt.scope === "goal").length, 0);
  const routerRequest = f.requests.find((request) => request.tools?.some((tool) => tool.function.name === "route_work"));
  for(const name of ["Bash","Read","Write","Agent"])assert.ok(routerRequest.tools.some(tool=>tool.function.name===name), "Pilot shares general agent capabilities");
  const channel = await f.api(`/api/sessions/${result.channels[0].sessionId}/channel`);
  assert.deepEqual(channel.workers[0].execution.context,snapshot.superagent.execution.context);
  assert.ok(channel.entries.some((entry) => entry.message?.author?.workerId === worker.id));
  await f.restart();
  const restored = await f.api(`/api/projects/${f.project.id}/superagent`);
  assert.equal(restored.project.routerSessionId, project.routerSessionId);
  assert.equal(restored.channels[0].id, result.channels[0].id);
  assert.equal(restored.workers[0].task.state, "completed");
  assert.deepEqual(restored.workers[0].execution.context,snapshot.superagent.execution.context);
  const calls = f.calls;
  f.app.store.delete('workerContextUsage',worker.id);
  await f.restart();
  const history = await until(() => f.api(`/api/sessions/${worker.sessionId}/snapshot`), result=>!!result.superagent?.execution?.context);
  assert.deepEqual(history.superagent.execution.context,{basis:'input',usedTokens:10});
  const restoredChannel=await f.api(`/api/sessions/${result.channels[0].sessionId}/channel`);
  assert.deepEqual(restoredChannel.workers[0].execution.context,history.superagent.execution.context);
  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.equal(f.calls, calls, "restart must not replay an accepted task");
});

test("native subagent reads real evidence under its original Worker task and preserves run details", async (t) => {
  const { f, project, worker } = await startSubagentTask(t, "super-subagent-read");
  const state = await settledSubagentTask(f);
  const goal = f.app.store.list("superGoals")[0];
  assert.equal(state.workers[0].task.state, "completed", JSON.stringify(state.workers[0]));
  assert.equal(goal.acceptanceState, "not_evaluated");
  assert.equal(state.workers.length, 1);
  assert.equal(state.channels.length, 1, "temporary child must not create a permanent specialist channel");
  const routerRequest = f.requests.find((request) => request.tools?.some((tool) => tool.function.name === "route_work"));
  assert.ok(routerRequest.tools.some((tool) => tool.function.name === "Agent"));
  const workerRequest = f.requests.find((request) => isIndependentWorkerRequest(request));
  assert.ok(workerRequest.tools.some((tool) => tool.function.name === "Agent"), "managed Worker should expose the native Agent tool");
  const children = childRequests(f);
  assert.equal(children.length, 2, "a real native child must request a tool and consume its actual result");
  for (const request of children) {
    assert.ok(request.tools.some((tool) => tool.function.name === "Read"));
    assert.ok(!request.tools.some((tool) => ["Agent", "route_work", "manage_specialist", "work_begin", "work_update", "work_finish", "list_resource_config", "manage_resource", "list_skill_config", "manage_skill", "list_mcp_config", "manage_mcp", "test_mcp_config"].includes(tool.function.name)), "child has business tools without routing or task completion authority");
  }
  const operations = f.app.store.list("superOperations");
  assert.equal(operations.length, 1, "parent delegation itself must not become a business observation");
  assert.equal(operations[0].tool, "Read");
  assert.equal(operations[0].goalId, goal.id);
  assert.equal(operations[0].projectId, f.project.id);
  assert.equal(operations[0].sessionId, worker.sessionId);
  assert.equal(operations[0].status, "succeeded");
  assert.ok(JSON.stringify(operations[0].output).includes("ACTUAL_CHILD_EVIDENCE_A"));
  assert.ok(operations[0].outputHash);
  const view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(view.agentRuns.length, 1);
  const run = view.agentRuns[0];
  assertNativeRun(run, worker, goal);
  assert.equal(run.status, "completed");
  assert.ok(run.cards.some((card) => card.title === "Read" && card.status === "completed"));
  assert.ok(JSON.stringify(run.cards).includes("ACTUAL_CHILD_EVIDENCE_A"));
  assert.ok(operations[0].callId.startsWith(run.childSessionId + ":"));
  assert.equal(operations[0].agentRunId, run.id);
  assert.equal(operations[0].childSessionId, run.childSessionId);
  assert.equal(operations[0].originalCallId, "shared-child-read");
  const resource = f.app.store.catalog().resources.find((resource) => resource.projectId === f.project.id && resource.kind === "local");
  assert.ok(resource);
  assert.deepEqual(run.resourceIds, [resource.id]);
  const readCard = run.cards.find((card) => card.title === "Read");
  assert.equal(readCard.data.agentRunId, run.id);
  assert.equal(readCard.data.taskId, goal.id);
  assert.equal(readCard.data.resource_id, resource.id);
  assert.equal(readCard.data.operation_id, operations[0].id);
  const child = await f.app.agents.sessions.getSession(run.childSessionId);
  assert.equal(child.parentID, worker.sessionId);
  assert.equal(child.taskType, "subagent_child");
  const reports = f.app.store.messages(project.routerSessionId).filter((message) => message.author?.taskId === goal.id);
  assert.equal(reports.length, 1);
  const calls = f.calls;
  await f.restart();
  const restored = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.deepEqual(restored.agentRuns, view.agentRuns);
  assert.equal((await f.app.agents.sessions.getSession(run.childSessionId)).parentID, worker.sessionId);
  assert.equal(f.calls, calls, "restoring child history must not restart an accepted task");
});

test("legacy parent tool cards recover exact resource ownership in read-only snapshots and paginated AI views", async (t) => {
  const f = await fixture(t, "super-inspect");
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查当前项目工作区。" }, 202);
  const state = await settledSubagentTask(f);
  const worker = state.workers[0], operation = f.app.store.list("superOperations")[0];
  assert.equal(operation.status, "succeeded");
  const old = f.app.store.view(worker.sessionId), card = old.cards.find((card) => card.data?.call_id === operation.callId);
  assert.ok(card);
  card.id = "legacy-parent-display-id";
  card.data = { call_id: operation.callId }; // Legacy cards retained only call identity.
  card.status = "completed";
  old.cards.push({ id: "unrelated-same-tool-name", type: "operation", title: card.title, content: "legacy unbound card", status: "completed" });
  f.app.store.put("views", worker.sessionId, old);
  // Matching call IDs in another task/session or project are not valid sources.
  f.app.store.put("superOperations", "foreign-session-decoy", { ...operation, id: "foreign-session-decoy", sessionId: f.session.id, goalId: "another-task", resourceId: "foreign-resource" });
  f.app.store.put("superOperations", "foreign-project-decoy", { ...operation, id: "foreign-project-decoy", projectId: "another-project", resourceId: "foreign-resource" });
  operation.status = "unknown";
  f.app.store.put("superOperations", operation.id, operation);
  const before = executionRecordBytes(f), calls = f.calls;
  for (const projected of await readExecutionProjections(f, worker.sessionId)) {
    const recovered = projected.cards.find((entry) => entry.id === card.id);
    assert.equal(recovered.data.resource_id, operation.resourceId);
    assert.equal(recovered.data.taskId, operation.goalId);
    assert.equal(recovered.data.operation_id, operation.id);
    assert.equal(recovered.data.attempt_id, operation.attemptId);
    assert.equal(recovered.data.operation_status, "unknown");
    assert.equal(recovered.status, "unknown", "legacy completed presentation cannot downgrade an unknown operation");
    const unrelated = projected.cards.find((entry) => entry.id === "unrelated-same-tool-name");
    assert.equal(unrelated.data?.resource_id, undefined, "tool title alone never supplies resource ownership");
  }
  assert.equal(executionRecordBytes(f), before, "reading history must preserve exact stored views, goals, operations and acceptance bytes");
  assert.equal(f.calls, calls);
  // Ambiguous imported identities remain unbound rather than picking one row.
  f.app.store.put("superOperations", "ambiguous-call-decoy", { ...operation, id: "ambiguous-call-decoy", resourceId: "other-resource" });
  const ambiguousBefore = executionRecordBytes(f);
  const ambiguous = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(ambiguous.cards.find((entry) => entry.id === card.id).data?.resource_id, undefined);
  assert.equal(executionRecordBytes(f), ambiguousBefore);
  assert.equal(f.calls, calls);
});

test("legacy native child cards recover namespaced evidence without changing stored records or mixing another task", async (t) => {
  const { f, worker } = await startSubagentTask(t, "super-subagent-read");
  await settledSubagentTask(f);
  const operation = f.app.store.list("superOperations")[0], old = f.app.store.view(worker.sessionId);
  const run = old.agentRuns[0], card = run.cards.find((entry) => entry.title === "Read");
  assert.ok(card);
  delete card.data; // Older child records can fall back to the actual card ID.
  card.status = "completed";
  run.resourceIds = [];
  const unrelated = structuredClone(run);
  unrelated.id = "unrelated-task-run";
  unrelated.taskId = "another-task";
  unrelated.resourceIds = [];
  old.agentRuns.push(unrelated);
  f.app.store.put("views", worker.sessionId, old);
  f.app.store.put("superOperations", "foreign-child-call-decoy", { ...operation, id: "foreign-child-call-decoy", sessionId: f.session.id, goalId: "another-task", resourceId: "foreign-resource" });
  operation.status = "unknown";
  f.app.store.put("superOperations", operation.id, operation);
  const before = executionRecordBytes(f), calls = f.calls;
  for (const projected of await readExecutionProjections(f, worker.sessionId)) {
    const recoveredRun = projected.agentRuns.find((entry) => entry.id === run.id);
    const recovered = recoveredRun.cards.find((entry) => entry.id === card.id);
    assert.equal(recovered.data.resource_id, operation.resourceId);
    assert.equal(recovered.data.taskId, operation.goalId);
    assert.equal(recovered.data.agentRunId, run.id);
    assert.equal(recovered.data.childSessionId, run.childSessionId);
    assert.equal(recovered.data.operation_id, operation.id);
    assert.equal(recovered.data.attempt_id, operation.attemptId);
    assert.equal(recovered.data.operation_status, "unknown");
    assert.equal(recovered.status, "unknown");
    assert.deepEqual(recoveredRun.resourceIds, [operation.resourceId]);
    const wrongTask = projected.agentRuns.find((entry) => entry.id === unrelated.id);
    assert.equal(wrongTask.cards[0].data?.resource_id, undefined);
    assert.equal(wrongTask.cards[0].data?.operation_id, undefined);
    assert.deepEqual(wrongTask.resourceIds, []);
  }
  assert.equal(executionRecordBytes(f), before, "response-only backfill must not rewrite stored child cards or the original ledger");
  assert.equal(f.calls, calls, "opening old execution details must not call a model");
});

test("native subagent prose and a successful Agent return cannot accept a task without child resource receipts", async (t) => {
  const { f, worker } = await startSubagentTask(t, "super-subagent-prose");
  const state = await settledSubagentTask(f);
  const goal = f.app.store.list("superGoals")[0];
  assert.equal(state.workers[0].task.state, "completed");
  assert.notEqual(goal.acceptanceState, "pass");
  assert.equal(f.app.store.list("superOperations").length, 0);
  assert.equal(f.app.store.list("superAcceptance").length, 0);
  assert.ok(childRequests(f).length > 0, "a child actually ran rather than rejecting delegation at the parent");
  const view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(view.agentRuns.length, 1);
  assertNativeRun(view.agentRuns[0], worker, goal);
  assert.equal(view.agentRuns[0].status, "completed", "a completed child is distinct from accepted business work");
  assert.deepEqual(view.agentRuns[0].resourceIds, []);
});

test("native child Read cannot escape its parent task workspace or use rejected access as acceptance evidence", async (t) => {
  const { f, worker } = await startSubagentTask(t, "super-subagent-outside");
  const state = await settledSubagentTask(f);
  assert.equal(state.workers[0].task.state, "completed");
  assert.notEqual(f.app.store.list("superGoals")[0].acceptanceState, "pass");
  assert.equal(f.app.store.list("superOperations").length, 0, "scope rejection occurs before a business operation is dispatched");
  const view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(view.agentRuns.length, 1);
  assert.ok(view.agentRuns[0].cards.some((card) => card.title === "Read" && card.status === "failed"));
  assert.ok(!JSON.stringify(view).includes("OUTSIDE_TASK_SENTINEL"));
  assert.ok(!JSON.stringify(f.requests).includes("OUTSIDE_TASK_SENTINEL"));
});

test("two native subagents using the same raw tool call ID keep distinct evidence and execution sessions", async (t) => {
  const { f, worker } = await startSubagentTask(t, "super-subagent-two");
  const state = await settledSubagentTask(f);
  assert.equal(state.workers[0].task.state, "completed", JSON.stringify(state.workers[0]));
  const goal = f.app.store.list("superGoals")[0];
  const view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(view.agentRuns.length, 2);
  view.agentRuns.forEach((run) => assertNativeRun(run, worker, goal));
  assert.equal(new Set(view.agentRuns.map((run) => run.childSessionId)).size, 2);
  const operations = f.app.store.list("superOperations");
  assert.equal(operations.length, 2);
  assert.equal(new Set(operations.map((operation) => operation.id)).size, 2);
  assert.ok(operations.every((operation) => operation.callId.endsWith(":shared-child-read")));
  assert.ok(operations.every((operation) => operation.tool === "Read" && operation.status === "succeeded" && operation.goalId === goal.id));
  assert.ok(JSON.stringify(operations).includes("ACTUAL_CHILD_EVIDENCE_A"));
  assert.ok(JSON.stringify(operations).includes("ACTUAL_CHILD_EVIDENCE_B"));
  for (const run of view.agentRuns) assert.ok(operations.some((operation) => operation.callId.startsWith(run.childSessionId + ":")));
  assert.equal(f.app.store.list("superGoals").length, 1);
});

test("one canonical task cannot create an eighth native child or erase its existing child identities on restart", async (t) => {
  const { f, worker } = await startSubagentTask(t, "super-subagent-cap");
  const state = await settledSubagentTask(f);
  assert.equal(state.workers[0].task.state, "completed", "the submitted parent report ends execution without certifying child prose");
  const view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(view.agentRuns.length, 7);
  assert.equal(new Set(view.agentRuns.map((run) => run.childSessionId)).size, 7);
  const rejected = view.cards.find((card) => card.data?.call_id === "delegate-7");
  assert.ok(rejected && rejected.status === "failed", "the eighth Agent invocation must be rejected at the host boundary");
  assert.equal(childRequests(f).length, 7, "only seven real child models may execute");
  const sdkChildren = (await f.app.agents.sessions.listSessions({})).filter((session) => session.parentID === worker.sessionId);
  assert.equal(sdkChildren.length, 7);
  assert.equal(f.app.store.list("superGoals").length, 1);
  assert.equal(f.app.store.list("superOperations").length, 0);
  const calls = f.calls;
  await f.restart();
  assert.equal(f.calls, calls);
  assert.deepEqual((await f.api(`/api/sessions/${worker.sessionId}/ai`)).agentRuns, view.agentRuns);
});

test("native child Write waits for the parent task approval and records only the approved actual write", async (t) => {
  const { f, worker, workspace } = await startSubagentTask(t, "super-subagent-write");
  const view = await until(() => f.api(`/api/sessions/${worker.sessionId}/ai`), (value) => value.status === "waiting_approval");
  assert.equal(view.pending.call.name, "Write");
  const target = join(workspace, "child-output.txt");
  await assert.rejects(access(target));
  assert.equal(f.app.store.list("superOperations").length, 0, "approval waiting is not a dispatched write");
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: view.pending.id, accept: true });
  const state = await settledSubagentTask(f);
  assert.equal(state.workers[0].task.state, "completed", JSON.stringify(state.workers[0]));
  assert.equal(await readFile(target, "utf8"), "actual child write receipt");
  const operations = f.app.store.list("superOperations");
  assert.equal(operations.length, 1);
  assert.equal(operations[0].tool, "Write");
  assert.equal(operations[0].status, "succeeded");
  const finished = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(finished.agentRuns.length, 1);
  assertNativeRun(finished.agentRuns[0], worker, f.app.store.list("superGoals")[0]);
  assert.ok(operations[0].callId.startsWith(finished.agentRuns[0].childSessionId + ":"));
});

test("rejecting a native child Write cannot create a file or turn child prose into task acceptance", async (t) => {
  const { f, worker, workspace } = await startSubagentTask(t, "super-subagent-write");
  const view = await until(() => f.api(`/api/sessions/${worker.sessionId}/ai`), (value) => value.status === "waiting_approval");
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: view.pending.id, accept: false });
  await settledSubagentTask(f);
  await assert.rejects(access(join(workspace, "child-output.txt")));
  assert.equal(f.app.store.list("superOperations").length, 0);
  assert.equal(f.app.store.list("superAcceptance").length, 0);
  assert.notEqual(f.app.store.list("superGoals")[0].acceptanceState, "pass");
});

test("current Pilot permission changes fence a native child Write after its approval was presented", async (t) => {
  const { f, project, worker, workspace } = await startSubagentTask(t, "super-subagent-write");
  const view = await until(() => f.api(`/api/sessions/${worker.sessionId}/ai`), (value) => value.status === "waiting_approval");
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`, "POST", { denyLocalExecution: true });
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: view.pending.id, accept: true });
  await settledSubagentTask(f);
  await assert.rejects(access(join(workspace, "child-output.txt")));
  assert.ok(!f.app.store.list("superOperations").some((operation) => operation.status === "succeeded"));
  assert.equal(f.app.store.list("superAcceptance").length, 0);
});

test("stopping a Worker cancels its native child approval and restart cannot replay either execution", async (t) => {
  const { f, worker, workspace } = await startSubagentTask(t, "super-subagent-write");
  const pending = await until(() => f.api(`/api/sessions/${worker.sessionId}/ai`), (value) => value.status === "waiting_approval");
  assert.equal(pending.pending.call.name, "Write");
  const state = await f.api(`/api/projects/${f.project.id}/superagent`);
  await f.api(`/api/sessions/${state.channels[0].sessionId}/channel`, "POST", { action: "stop" });
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: pending.pending.id, accept: true }, 409);
  const stopped = await f.api(`/api/projects/${f.project.id}/superagent`);
  assert.equal(stopped.workers[0].task.state, "cancelled");
  const view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(view.agentRuns.length, 1);
  assert.equal(view.agentRuns[0].status, "cancelled");
  assert.ok(view.agentRuns[0].finishedAt);
  await assert.rejects(access(join(workspace, "child-output.txt")));
  assert.equal(f.app.store.list("superOperations").length, 0);
  const calls = f.calls;
  await f.restart();
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: pending.pending.id, accept: true }, 409);
  assert.equal((await f.api(`/api/sessions/${worker.sessionId}/ai`)).agentRuns[0].status, "cancelled");
  assert.equal(f.calls, calls);
  assert.equal(f.app.store.list("superOperations").length, 0);
  await assert.rejects(access(join(workspace, "child-output.txt")));
});

test("native background subagents join through TaskOutput and cannot accept their parent before actual completion", async (t) => {
  const { f, worker } = await startSubagentTask(t, "super-subagent-background");
  const state = await settledSubagentTask(f);
  const view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  const goal = f.app.store.list("superGoals")[0];
  assert.equal(state.workers[0].task.state, "completed", JSON.stringify(state.workers[0]));
  assert.equal(goal.acceptanceState, "not_evaluated");
  assert.equal(f.backgroundJoinRequested, true, "the parent must explicitly join the actual native task");
  assert.equal(view.agentRuns.length, 1);
  assertNativeRun(view.agentRuns[0], worker, goal);
  assert.equal(view.agentRuns[0].status, "completed");
  const operations = f.app.store.list("superOperations");
  assert.equal(operations.length, 1, "Agent, TaskOutput and premature work_finish are not business receipts");
  assert.equal(operations[0].tool, "Read");
  assert.equal(operations[0].status, "succeeded");
  assert.ok(JSON.stringify(operations[0].output).includes("ACTUAL_CHILD_EVIDENCE_A"));
  const premature = view.cards.find((card) => card.data?.call_id === "premature-child-finish");
  assert.ok(premature && premature.status === "failed", "the premature completion must be rejected while the child is still alive");
  const calls = f.calls;
  await f.restart();
  assert.equal(f.calls, calls, "joined child and parent histories must restore without rerunning either model");
  assert.equal((await f.api(`/api/sessions/${worker.sessionId}/ai`)).agentRuns[0].status, "completed");
});

test("a Worker can launch two native background children before joining their distinct actual receipts", async (t) => {
  const { f, worker } = await startSubagentTask(t, "super-subagent-background-two");
  const state = await settledSubagentTask(f);
  assert.equal(state.workers[0].task.state, "completed", JSON.stringify(state.workers[0]));
  assert.equal(f.backgroundJoinRequested, true);
  const view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(view.agentRuns.length, 2);
  assert.ok(view.agentRuns.every((run) => run.status === "completed"));
  assert.equal(new Set(view.agentRuns.map((run) => run.childSessionId)).size, 2);
  const operations = f.app.store.list("superOperations");
  assert.equal(operations.length, 2);
  assert.ok(operations.every((operation) => operation.tool === "Read" && operation.status === "succeeded"));
  assert.equal(new Set(operations.map((operation) => operation.id)).size, 2);
  assert.ok(JSON.stringify(operations).includes("ACTUAL_CHILD_EVIDENCE_A"));
  assert.ok(JSON.stringify(operations).includes("ACTUAL_CHILD_EVIDENCE_B"));
  const lastParentRequest = f.requests.findLast((request) => isIndependentWorkerRequest(request));
  const parentCalls = lastParentRequest.messages.flatMap((message) => message.tool_calls ?? []);
  const firstJoin = parentCalls.findIndex((tool) => tool.function.name === "TaskOutput");
  assert.equal(parentCalls.slice(0, firstJoin).filter((tool) => tool.function.name === "Agent").length, 2,
    "both independent child models must be launched before the first join");
});

test("an early parent reply cancels and settles native background children without pretending the task completed", async (t) => {
  const { f, worker } = await startSubagentTask(t, "super-subagent-background-early");
  const state = await settledSubagentTask(f);
  assert.equal(state.workers[0].task.state, "paused", "ending prose without a report does not submit the task");
  assert.notEqual(f.app.store.list("superGoals")[0].acceptanceState, "pass");
  assert.equal(f.app.store.list("superOperations").length, 0);
  const view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(view.agentRuns.length, 1);
  assert.equal(view.agentRuns[0].status, "cancelled");
  assert.ok(view.agentRuns[0].finishedAt);
  const calls = f.calls;
  await f.restart();
  assert.equal(f.calls, calls);
  assert.equal((await f.api(`/api/sessions/${worker.sessionId}/ai`)).agentRuns[0].status, "cancelled");
});

test("an explicit Worker stop cancels a waiting TaskOutput and its native background child without restart replay", async (t) => {
  const { f, worker } = await startSubagentTask(t, "super-subagent-background-stop");
  const live = await until(() => f.api(`/api/sessions/${worker.sessionId}/ai`), (view) =>
    view.agentRuns?.some((run) => run.status === "running") &&
    view.cards.some((card) => card.title === "TaskOutput" && card.status === "running"));
  assert.equal(live.agentRuns.length, 1);
  assert.equal(f.app.store.list("superOperations").length, 0);
  const state = await f.api(`/api/projects/${f.project.id}/superagent`);
  await f.api(`/api/sessions/${state.channels[0].sessionId}/channel`, "POST", { action: "stop" });
  const stopped = await f.api(`/api/projects/${f.project.id}/superagent`);
  assert.equal(stopped.workers[0].task.state, "cancelled");
  const view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(view.agentRuns[0].status, "cancelled");
  assert.ok(view.agentRuns[0].finishedAt);
  assert.equal(f.app.store.list("superOperations").length, 0);
  assert.equal(f.app.store.list("superAcceptance").length, 0);
  const calls = f.calls;
  await f.restart();
  assert.equal(f.calls, calls);
  assert.equal((await f.api(`/api/sessions/${worker.sessionId}/ai`)).agentRuns[0].status, "cancelled");
  assert.equal(f.app.store.list("superOperations").length, 0);
});

test("specialist metadata management creates a channel without a task or Worker execution session", async (t) => {
  const f = await fixture(t, "super-meta");
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "创建项目检查员，先不要分派实际任务。" }, 202);
  const result = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.channels.length === 1);
  await until(() => f.api(`/api/sessions/${project.routerSessionId}/ai`), (view) => view.status === "completed");
  assert.equal(result.workers.length, 0);
  assert.equal(f.app.store.list("superGoals").length, 0);
  const sessions = await f.api("/api/catalog");
  assert.ok(!sessions.sessions.some((session) => session.workspaceRole === "worker"));
  assert.equal((await f.app.agents.sessions.listSessions({})).length, 1);
});

test('Pilot uses actual SDK tools to discover, save and partially update specialist appearance with restart persistence',async t=>{
 const f=await fixture(t,'super-meta-config'),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 const send=async text=>{
  const previous=f.calls;
  await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text},202);
  await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),view=>f.calls>previous&&view.status==='completed');
  return f.api(`/api/projects/${f.project.id}/superagent`);
 };
 const created=await send('创建牛马专员，负责核实当前项目证据，头像用河狸，暂时不派任务。'),channel=created.channels[0];
 assert.equal(channel.roleName,'牛马专员');assert.equal(channel.avatarId,'beaver');assert.equal(channel.duties,'核实当前项目证据');
 assert.equal(created.workers.length,0);assert.equal(f.app.store.list('superGoals').length,0);
 const roleId=channel.roleId,sessionId=channel.sessionId;
 const updated=await send('把牛马专员的头像改成狐狸，后续任务默认用 Codex。'),next=updated.channels[0];
 assert.equal(next.avatarId,'fox');assert.equal(next.roleId,roleId);assert.equal(next.sessionId,sessionId);
 assert.equal(next.roleName,channel.roleName);assert.equal(next.duties,channel.duties);assert.equal(next.roleRevision,2);
 assert.equal(next.execution.kind,'acp');assert.equal(next.execution.agent,'codex');assert.equal(updated.workers.length,0);
 assert.ok(f.requests.some(request=>request.tools.some(tool=>tool.function.name==='list_specialist_avatars')));
 const mutations=f.app.store.list('superRoleMutations');assert.equal(mutations.length,2);
 await f.restart();
 const restored=await f.api(`/api/projects/${f.project.id}/superagent`);
 assert.equal(restored.channels[0].avatarId,'fox');assert.equal(restored.channels[0].roleId,roleId);assert.equal(restored.channels[0].roleRevision,2);
 assert.deepEqual(f.app.store.list('superRoleMutations'),mutations);
 const reset=await send('把牛马专员恢复自动头像。');
 assert.equal(reset.channels[0].avatarId,undefined);assert.equal(reset.channels[0].execution.agent,'codex');assert.equal(reset.channels[0].roleRevision,3);
 assert.equal(reset.workers.length,0);assert.equal(f.app.store.list('superGoals').length,0);
});

test("stopping a real specialist invalidates its pending Write approval without dispatch or restart replay", async (t) => {
  const f = await fixture(t, "super-write");
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查项目并创建一个结果文件，需要批准后再写入。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers.length === 1 && result.channels[0]?.needsConfirmation);
  const worker = state.workers[0], channel = state.channels[0];
  const pending = (await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending;
  assert.equal(pending.call.name, "Write");
  const target = join(f.home, "workspaces", f.project.id, "approved.txt");
  await assert.rejects(access(target));
  await f.api(`/api/sessions/${channel.sessionId}/channel`, "POST", { action: "stop" });
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: pending.id, accept: true }, 409);
  await assert.rejects(access(target));
  const stopped = await f.api(`/api/projects/${f.project.id}/superagent`);
  assert.equal(stopped.workers[0].task.state, "cancelled");
  const calls = f.calls;
  await f.restart();
  assert.equal((await f.api(`/api/projects/${f.project.id}/superagent`)).workers[0].task.state, "cancelled");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(f.calls, calls);
  await assert.rejects(access(target));
});

test("a current Pilot permission change fences a previously presented Worker approval", async (t) => {
  const f = await fixture(t, "super-write");
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查项目并生成结果文件。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers.length === 1 && result.channels[0]?.needsConfirmation);
  const worker = state.workers[0];
  const pending = (await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending;
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`, "POST", { denyLocalExecution: true });
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: pending.id, accept: true });
  await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers[0].assignmentState !== "active");
  await assert.rejects(access(join(f.home, "workspaces", f.project.id, "approved.txt")));
  assert.ok(!f.app.store.list("superAcceptance").some((receipt) => receipt.scope === "goal"));
});

test('built-in Pilot retains its original managed session and cannot be deleted as a session or specialist',async t=>{
 const f=await fixture(t),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 const sessionId=project.routerSessionId,session=await f.api(`/api/sessions/${sessionId}`);
 assert.equal(session.workspaceRole,'router');
 const saved={id:'builtin-history',sessionId,role:'assistant',text:'Preserve the original Pilot history.',createdAt:'2026-11-08T00:00:00Z'};
 f.app.store.put('messages',saved.id,saved);
 await f.api(`/api/sessions/${sessionId}`,'DELETE',undefined,409);
 for(const roleId of ['pilot:'+f.project.id,sessionId])await f.api(`/api/projects/${f.project.id}/superagent/specialists/${encodeURIComponent(roleId)}`,'DELETE',{revision:1},404);
 assert.equal((await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{})).routerSessionId,sessionId);
 assert.deepEqual(await f.api(`/api/sessions/${sessionId}`),session);
 assert.deepEqual(f.app.store.messages(sessionId).find(message=>message.id===saved.id),saved);
 assert.equal((await f.api(`/api/projects/${f.project.id}/superagent`)).channels.length,0);
 assert.equal(f.requests.length,0,'listing or protecting Pilot must not start a model turn');
});

test("specialist retirement is scoped, revisioned, idempotent and preserves committed task history", async (t) => {
  const f = await fixture(t, "super-inspect");
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "请检查这个项目工作区。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers.some((worker) => worker.task.state === "completed"));
  const role = state.channels[0], task = state.workers[0];
  const other = await f.api("/api/projects", "POST", { name: "Other project" });
  await f.api(`/api/projects/${other.id}/superagent/specialists/${role.roleId}`, "DELETE", { revision: role.roleRevision }, 404);
  await f.api(`/api/projects/${f.project.id}/superagent/specialists/${role.roleId}`, "DELETE", { revision: role.roleRevision + 1 }, 409);
  for (let retry = 0; retry < 2; retry++) await f.api(`/api/projects/${f.project.id}/superagent/specialists/${role.roleId}`, "DELETE", { revision: role.roleRevision });
  const retired = await f.api(`/api/projects/${f.project.id}/superagent`);
  assert.equal(retired.channels.length, 0);
  assert.equal(retired.workers[0].task.state, "completed");
  assert.equal(retired.workers[0].task.taskId, task.task.taskId);
  assert.ok((await f.api(`/api/sessions/${role.sessionId}/channel`)).entries.length > 0);
});

async function seedLegacyCatalog(f) {
  const { DatabaseSync } = require("node:sqlite");
  const { mkdir, chmod } = require("node:fs/promises");
  const { createHash } = require("node:crypto");
  await mkdir(join(f.options.data, "adk"), { mode: 0o700 });
  await mkdir(join(f.options.data, "ai"), { mode: 0o700 });
  const path = join(f.options.data, "lake-web.sqlite"), runtimePath = join(f.options.data, "adk/sessions.sqlite");
  const web = new DatabaseSync(path);
  web.exec(`CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT,createdAt TEXT);
    CREATE TABLE resources(id TEXT PRIMARY KEY,projectId TEXT,name TEXT,kind TEXT,status TEXT);
    CREATE TABLE sessions(id TEXT PRIMARY KEY,projectId TEXT,title TEXT,status TEXT,createdAt TEXT,updatedAt TEXT);
    CREATE TABLE messages(id TEXT PRIMARY KEY,sessionId TEXT,role TEXT,text TEXT,createdAt TEXT,images TEXT,files TEXT);
    INSERT INTO projects VALUES('old-project','已有项目','2026-01-01T00:00:00Z');
    INSERT INTO resources VALUES('old-ssh','old-project','原主机','ssh','available');
    INSERT INTO sessions VALUES('old-router','old-project','Pilot','idle','2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');
    INSERT INTO sessions VALUES('old-channel','old-project','检查员','idle','2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');
    INSERT INTO sessions VALUES('old-worker','old-project','历史检查','completed','2026-01-01T00:00:00Z','2026-01-02T00:00:00Z');
    INSERT INTO messages VALUES('old-message','old-worker','user','原始要求','2026-01-01T00:00:00Z','[]','[]');`);
  web.close();
  const runtime = new DatabaseSync(runtimePath);
  runtime.exec(`CREATE TABLE superagent_projects(project_id TEXT,router_session_id TEXT,version INTEGER);
    CREATE TABLE superagent_roles(id TEXT,project_id TEXT,role_key TEXT,name TEXT,duties TEXT,revision INTEGER,deleted_at TEXT);
    CREATE TABLE superagent_role_channels(id TEXT,project_id TEXT,role_id TEXT,host_session_id TEXT,revision INTEGER,created_at TEXT);
    CREATE TABLE superagent_workers(id TEXT,project_id TEXT,role_id TEXT,session_id TEXT,task_id TEXT,source_event_id TEXT,role_snapshot TEXT,created_at TEXT,revision INTEGER);
    CREATE TABLE native_work_goals(id TEXT,session_id TEXT,data TEXT,status TEXT);
    CREATE TABLE sessions(app_name TEXT,user_id TEXT,id TEXT,state TEXT);
    CREATE TABLE native_history_migrations(session_id TEXT,runtime_session_id TEXT,status TEXT,created_at TEXT);
    CREATE TABLE native_artifacts(session_id TEXT,file_name TEXT,version INTEGER,part BLOB);
    INSERT INTO superagent_projects VALUES('old-project','old-router',1);
    INSERT INTO superagent_roles VALUES('old-role','old-project','inspector','检查员','检查项目',7,NULL);
    INSERT INTO superagent_role_channels VALUES('old-channel-id','old-project','old-role','old-channel',1,'2026-01-01T00:00:00Z');
    INSERT INTO superagent_workers VALUES('old-worker-id','old-project','old-role','old-worker','old-goal','old-event','{"name":"原检查员","revision":6}','2026-01-01T00:00:00Z',1);
    INSERT INTO native_history_migrations VALUES('old-worker','old-adk','complete','2026-01-01T00:00:00Z');`);
  runtime.prepare("INSERT INTO native_work_goals VALUES(?,?,?,?)").run("old-goal", "old-worker", JSON.stringify({ id: "old-goal", sessionId: "old-worker", status: "completed", title: "旧任务", revision: 9, items: [], modelRounds: 4, roundLimit: 500, deadlineAt: "2026-01-02T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }), "completed");
  const cards = Array.from({ length: 351 }, (_, index) => ({ id: `old-card-${index}`, type: "message", content: `已提交历史 ${index}`, at: "2026-01-01T00:00:00Z", status: "completed" }));
  cards[0].content += " synthetic-secret-no-real-credential";
  const projection = JSON.stringify({ view: { session: "old-worker", cards }, runtime: { dangerousOldLease: true }, config: { apiKey: "must-not-import" } });
  const hash = createHash("sha256").update(projection).digest("hex");
  runtime.prepare("INSERT INTO sessions VALUES('lake','lake','old-adk',?)").run(JSON.stringify({ lake_context_projection: { version: 2, hash, eventId: "committed-event" } }));
  runtime.prepare("INSERT INTO native_artifacts VALUES('old-adk','lake-context.json',2,?)").run(Buffer.from(JSON.stringify({ text: projection })));
  runtime.prepare("INSERT INTO native_artifacts VALUES('old-adk','lake-context.json',3,?)").run(Buffer.from(JSON.stringify({ text: JSON.stringify({ view: { session: "old-worker", cards: [{ id: "orphan", content: "UNCOMMITTED" }] } }) })));
  runtime.close();
  for (const file of [path, runtimePath]) await chmod(file, 0o600);
  await writeFile(join(f.options.data, "ai/old-worker.json"), JSON.stringify({ runtime: { sessionId: "old-adk" }, view: { session: "old-worker", cards: [{ id: "stale", type: "message", content: "STALE UI CACHE" }] } }), { mode: 0o600 });
  return { path, runtimePath, hash: async (file) => createHash("sha256").update(await readFile(file)).digest("hex") };
}

test("Go Dev catalog migration preserves identity and committed paginated history without executing legacy tasks", async (t) => {
  const f = await fixture(t), source = await seedLegacyCatalog(f);
  const before = await Promise.all([source.hash(source.path), source.hash(source.runtimePath)]);
  f.options.development = true; f.options.importLegacy = true;
  const calls = f.calls;
  await f.restart();
  const state = await f.api("/api/projects/old-project/superagent");
  assert.equal(state.project.routerSessionId, "old-router");
  assert.equal(state.channels[0].roleId, "old-role");
  assert.equal(state.channels[0].roleRevision, 7);
  assert.equal(state.workers[0].id, "old-worker-id");
  assert.equal(state.workers[0].assignmentState, "archived");
  const snapshot = await f.api("/api/sessions/old-worker/snapshot");
  assert.equal(snapshot.session.workspaceRole, "legacy");
  assert.equal(snapshot.ai.cards.length, 300);
  assert.equal(snapshot.ai.totalCards, 351);
  assert.equal(snapshot.ai.cardsOffset, 51);
  assert.equal(snapshot.superagent.task.taskId, "old-goal");
  const earlier = await f.api("/api/sessions/old-worker/ai/snapshot?before=51");
  assert.equal(earlier.cards.length, 51);
  assert.equal(earlier.cards[0].id, "old-card-0");
  assert.ok(!JSON.stringify(earlier).includes("synthetic-secret-no-real-credential"));
  assert.ok(!JSON.stringify(snapshot).includes("UNCOMMITTED"));
  assert.ok(!JSON.stringify(snapshot).includes("STALE UI CACHE"));
  assert.equal(f.app.store.get("legacyLoadedViews", "old-worker").source, "go-adk-committed-projection");
  assert.equal(f.app.store.list("superWorkers").length, 0);
  assert.equal(f.app.store.list("superGoals").length, 0);
  assert.equal(f.app.store.list("superOperations").length, 0);
  const channel = await f.api("/api/sessions/old-channel/channel");
  assert.equal(channel.entries.length, 50);
  const second = await f.api(`/api/sessions/old-channel/channel?cursor=${encodeURIComponent(channel.nextCursor)}`);
  assert.equal(new Set([...channel.entries, ...second.entries].map((entry) => entry.id)).size, 100);
  await f.api("/api/sessions/old-worker/messages", "POST", { text: "重放旧任务" }, 409);
  await f.api("/api/sessions/old-router", "DELETE", undefined, 409);
  await f.restart();
  assert.equal((await f.api("/api/projects/old-project/superagent")).workers.length, 1);
  assert.deepEqual(await Promise.all([source.hash(source.path), source.hash(source.runtimePath)]), before);
  assert.equal(f.calls, calls);
});

test("legacy migration rollback refuses changed user data and removes only unchanged imported records", async (t) => {
  const f = await fixture(t); await seedLegacyCatalog(f);
  const preview = await previewLegacyMigration(f.app.store);
  assert.equal(preview.counts.projects, 1);
  f.options.development = true; f.options.importLegacy = true; await f.restart();
  const batch = f.app.store.get("settings", "legacyCatalogMigration.v1");
  const original = f.app.store.get("projects", "old-project");
  f.app.store.put("projects", "old-project", { ...original, name: "用户的新修改" });
  assert.throws(() => rollbackMigration(f.app.store, batch.id), /已变更/);
  f.app.store.put("projects", "old-project", original);
  await f.api("/api/sessions/old-worker/snapshot");
  assert.equal(rollbackMigration(f.app.store, batch.id).rolledBack, true);
  assert.equal(f.app.store.get("projects", "old-project"), undefined);
  assert.equal(f.app.store.get("views", "old-worker"), undefined);
  assert.equal(f.app.store.get("legacyLoadedViews", "old-worker"), undefined);
  assert.equal(f.app.store.project(f.project.id).id, f.project.id);
});

test("Plan mode confirms its exact plan but never grants mutation tools", async (t) => {
  const f = await fixture(t, "super-inspect"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`, "POST", { conversationMode: "plan" });
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "先制定计划，确认后只读检查。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers.length === 1 && result.channels[0].needsConfirmation);
  const worker = state.workers[0], view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  assert.equal(view.pending.kind, "work_plan");
  assert.equal(f.app.store.list("superOperations").length, 0);
  const catalog = f.requests.find((request) => request.tools?.some((tool) => tool.function.name === "work_begin")).tools.map((tool) => tool.function.name);
  assert.ok(!catalog.includes("Write") && !catalog.includes("Edit") && catalog.includes("Bash"));
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: view.pending.id, accept: true });
  await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers[0].task.state === "completed");
  assert.equal(f.app.store.list("superOperations").length, 1);
  assert.equal(f.app.store.list("superOperations")[0].tool, "list_project_files");
});

test("rejecting a Plan confirmation has no resource effects and cannot be approved after restart", async (t) => {
  const f = await fixture(t, "super-inspect"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`, "POST", { conversationMode: "plan" });
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "先提计划。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.channels[0]?.needsConfirmation);
  const worker = state.workers[0], view = await f.api(`/api/sessions/${worker.sessionId}/ai`);
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: view.pending.id, accept: false });
  await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers[0].assignmentState !== "active");
  assert.equal(f.app.store.list("superOperations").length, 0);
  await f.restart();
  const calls = f.calls;
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: view.pending.id, accept: true }, 409);
  assert.equal(f.calls, calls);
});

test("an agent report ends execution without certifying prose or invented evidence", async (t) => {
  const f = await fixture(t, "super-forged"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查项目，必须按实际结果交付。" }, 202);
  await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers.length === 1 && result.workers[0].assignmentState !== "active" && result.workers[0].assignmentState !== "queued");
  const goal = f.app.store.list("superGoals")[0];
  assert.equal(goal.status, "completed");
  assert.notEqual(goal.acceptanceState, "pass");
  assert.equal(f.app.store.list("superAcceptance").length, 0);
  assert.equal(f.app.store.list("superOperations").length, 0);
  const reports = f.app.store.messages(project.routerSessionId).filter((message) => message.author?.taskId === goal.id);
  assert.equal(reports.length, 1);
  assert.equal(goal.reportedOutcome,"completed");
  assert.equal(f.app.store.list("superDeliveries").length,1);
});

test("one delegated task delivers the specialist report directly without a redundant Lake summary", async t=>{
 const f=await fixture(t,'super-single-conclusion');
 const path='/api/projects/'+f.project.id+'/superagent';
 const {routerSessionId:pilot}=await f.api(path,'POST',{});
 const session='/api/sessions/'+pilot;
 await f.api(session+'/messages','POST',{text:'请专员检查当前项目文件。'},202);
 await until(()=>f.api(path),state=>state.workers.length===1&&state.workers[0].assignmentState==='parked');
 const done=await until(()=>f.api(session+'/snapshot'),snapshot=>snapshot.messages.some(message=>message.author?.kind==='specialist'));
 const report=done.messages.find(message=>message.author?.kind==='specialist');
 const user=done.messages.find(message=>message.role==='user');
 assert.ok(report&&user);
 assert.equal(report.replyToMessageId,user.id);
 assert.equal(done.messages.some(message=>message.jointReport?.kind==='summary'),false);
 assert.equal(f.app.store.list('superConversations').some(round=>round.kind==='task-summary'),false);
 assert.equal(f.requests.some(isTaskSummaryRequest),false);
 await f.restart();
 const restored=await f.api(session+'/snapshot');
 assert.equal(restored.messages.some(message=>message.jointReport?.kind==='summary'),false);
 assert.equal(restored.messages.some(message=>message.id===report.id),true);
});

test("an incomplete Worker reports its current explanation once without claiming task acceptance", async (t) => {
  const f = await fixture(t, "super-incomplete-report"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查服务器的使用情况。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers[0]?.assignmentState === "parked");
  const worker = state.workers[0], goal = f.app.store.list("superGoals")[0];
  const explanation = "这次还没连上服务器，暂时查不到 CPU 和内存的实际使用情况。";
  assert.equal(goal.status, "paused", "this provider never submits work_finish");
  assert.notEqual(goal.acceptanceState, "pass");
  assert.equal(f.app.store.list("superAcceptance").length, 0);
  const reports = () => f.app.store.messages(project.routerSessionId).filter((message) => message.author?.taskId === goal.id);
  assert.equal(reports().length, 1);
  assert.ok(reports()[0].text.includes(explanation));
  assert.match(reports()[0].text, /暂停|未完成|还没完成/);
  assert.ok(!reports()[0].text.includes("尚未取得全部验收证据"));
  const channel = await f.api(`/api/sessions/${state.channels[0].sessionId}/channel`);
  assert.equal(channel.entries.filter((entry) => (entry.message?.text ?? entry.card?.content ?? "").includes(explanation)).length, 1, "channel must not repeat its Worker answer as another report");
  const before = reports().map((message) => ({ id: message.id, text: message.text }));
  f.app.superagent.settled(worker.sessionId);
  assert.deepEqual(reports().map((message) => ({ id: message.id, text: message.text })), before, "duplicate settlement must not replace the invocation report");
  await f.restart();
  assert.deepEqual(reports().map((message) => ({ id: message.id, text: message.text })), before);
  const restored = await f.api(`/api/sessions/${state.channels[0].sessionId}/channel`);
  assert.equal(restored.entries.filter((entry) => (entry.message?.text ?? entry.card?.content ?? "").includes(explanation)).length, 1);
});

test("a resumed Worker failure never republishes the preceding invocation's answer", async (t) => {
  const f = await fixture(t, "super-incomplete-report"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查服务器。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers[0]?.assignmentState === "parked");
  const worker = state.workers[0], goal = f.app.store.list("superGoals")[0];
  const old = f.app.store.messages(project.routerSessionId).filter((message) => message.author?.taskId === goal.id).map((message) => message.id);
  f.failWorkerRequests();
  await f.api(`/api/sessions/${worker.sessionId}/ai/workControl`, "POST", { command: "resume", goalId: goal.id, revision: goal.revision });
  const newer = await until(async () => f.app.store.messages(project.routerSessionId).filter((message) => message.author?.taskId === goal.id && !old.includes(message.id)), (reports) => reports.length > 0);
  assert.equal(newer.length, 1);
  assert.ok(!newer[0].text.includes("这次还没连上服务器"), "previous final cards are historical, not this invocation's response");
  assert.match(newer[0].text, /失败|中断|未完成|还没完成|暂停/);
  assert.notEqual(f.app.store.list("superGoals")[0].status, "completed");
  assert.notEqual(f.app.store.list("superGoals")[0].acceptanceState, "pass");
  assert.equal(f.app.store.list("superOperations").length, 0);
  const calls = f.calls;
  await f.restart();
  assert.equal(f.calls, calls, "restoring the report must not invoke a model or retry work");
  assert.equal(f.app.store.messages(project.routerSessionId).filter((message) => message.author?.taskId === goal.id && !old.includes(message.id)).length, 1);
});

test("a parked waiting_user record and stale view cannot advertise a live confirmation", async (t) => {
  const f = await fixture(t, "super-incomplete-report"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查服务器。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (value) => value.workers[0]?.assignmentState === "parked");
  const worker = state.workers[0], goal = f.app.store.list("superGoals")[0];
  f.app.store.put("superGoals", goal.id, { ...goal, status: "waiting_user" });
  f.app.store.put("views", worker.sessionId, { ...f.app.store.view(worker.sessionId), status: "waiting_input",
    question: { id: "expired-question", questions: [{ id: "old", title: "过期问题" }] },
    pending: { id: "expired-approval", call: { id: "old-call", name: "inspect_host", arguments: "{}" }, kind: "tool" } });
  const current = await f.api(`/api/projects/${f.project.id}/superagent`);
  assert.equal(current.workers[0].task.state, "paused");
  assert.equal(current.channels[0].needsConfirmation, false);
  const channel = await f.api(`/api/sessions/${state.channels[0].sessionId}/channel`);
  assert.equal(channel.active.length, 0, "a stale persisted card cannot revive an actionable interaction");
  const calls = f.calls;
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: "expired-approval", accept: true }, 409);
  assert.equal(f.calls, calls);assert.equal(f.app.store.list("superOperations").length, 0);
});

test("accepted Worker reports survive the closed-goal model fence without inventing a later answer", async (t) => {
  const f = await fixture(t, "super-inspect"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查项目工作区。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers[0]?.assignmentState === "parked" && result.workers[0].task.state === "completed");
  const goal = f.app.store.list("superGoals")[0], reports = f.app.store.messages(project.routerSessionId).filter((message) => message.author?.taskId === goal.id);
  assert.equal(goal.acceptanceState, "not_evaluated");
  assert.equal(reports.length, 1);
  assert.equal(reports[0].text, goal.summary);
  assert.ok(!reports[0].text.includes("本次真实检查已结束"), "later model prose cannot replace the accepted work_finish report");
  const channel = await f.api(`/api/sessions/${state.channels[0].sessionId}/channel`);
  assert.equal(channel.entries.filter((entry) => entry.card?.content === "本次真实检查已结束。").length, 0, "the closed-goal model fence prevents a later answer from being generated");
  const channelReports = channel.entries.filter((entry) => entry.message?.author?.taskId === goal.id);
  assert.equal(channelReports.length, 1, "without a later Worker answer, the channel must receive the canonical result exactly once");
  assert.equal(channelReports[0].message.text, goal.summary);
});

test("Pilot object pages enforce current project, revision and hash, including digest revisions", async (t) => {
  const f = await fixture(t, "super-inspect"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查项目工作区。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers[0]?.task.state === "completed");
  const goal = f.app.store.list("superGoals")[0];
  const read = f.app.superagent.profile(project.routerSessionId).tools.find((entry) => entry.metadata.name === "read_super_object").handler;
  const context = { toolCallId: "read-check", abortSignal: new AbortController().signal };
  const page = await read({ kind: "task_digest", id: goal.id, limit: 16384 }, context);
  assert.equal(page.revision, goal.revision);
  assert.ok(Buffer.byteLength(page.content) <= 1536);
  await assert.rejects(async () => read({ kind: "task_digest", id: goal.id, revision: goal.revision + 1 }, context), /revision/);
  await assert.rejects(async () => read({ kind: "task", id: goal.id, expected_hash: "invalid" }, context), /hash/);
  const other = await f.api("/api/projects", "POST", { name: "另一个项目" });
  const otherPilot = await f.api(`/api/projects/${other.id}/superagent`, "POST", {});
  const foreignRead = f.app.superagent.profile(otherPilot.routerSessionId).tools.find((entry) => entry.metadata.name === "read_super_object").handler;
  await assert.rejects(async () => foreignRead({ kind: "task", id: goal.id }, context), /not found in project/);
  assert.ok((await f.api(`/api/sessions/${state.channels[0].sessionId}/channel`)).entries.some((entry) => entry.message?.dispatch?.taskId === goal.id));
});

test("closing the established Home gate fences pending approvals through reopening and restart", async (t) => {
  const f = await fixture(t, "super-write"), fs = require("node:fs/promises");
  await fs.mkdir(join(f.home, "security"), { mode: 0o700 });
  await fs.mkdir(join(f.options.data, "adk"), { mode: 0o700 });
  const control = { formatVersion: 1, storeID: "a".repeat(64), recoveryEpoch: "b".repeat(64), runtimeRoot: await fs.realpath(join(f.options.data, "adk")), gate: "open", storeReady: false };
  const path = join(f.home, "security/control.json");
  await writeFile(path, JSON.stringify(control), { mode: 0o600 });
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查并生成项目文件。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.channels[0]?.needsConfirmation);
  const worker = state.workers[0], pending = (await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending;
  await writeFile(path, JSON.stringify({ ...control, gate: "closed" }), { mode: 0o600 });
  assert.equal((await f.api("/api/bootstrap")).recoveryReadOnly, true);
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: pending.id, accept: true }, 409);
  await writeFile(path, JSON.stringify(control), { mode: 0o600 });
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: pending.id, accept: true }, 409);
  await f.restart();
  assert.equal((await f.api("/api/bootstrap")).recoveryReadOnly, false);
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: pending.id, accept: true }, 409);
  await assert.rejects(access(join(f.home, "workspaces", f.project.id, "approved.txt")));
});

test("migrated project policies cannot be replaced by default Agent SDK allow rules", async (t) => {
  const f = await fixture(t, "super-inspect");
  f.app.store.put("legacyProjectPolicies", f.project.id, { revision: 4, mode: "restricted", readOnly: true });
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查项目。" }, 202);
  await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers.length === 1 && !["active", "queued"].includes(result.workers[0].assignmentState));
  assert.equal(f.app.store.list("superOperations").length, 0);
  assert.equal(f.app.store.list("superAcceptance").length, 0);
  assert.equal(f.app.store.list("superGoals")[0].acceptanceState, "not_evaluated");
});

test("current read and write switches apply to independent Worker tools and persist", async (t) => {
  const f = await fixture(t, "super-write"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`, "POST", { silentReadFiles: false, silentWriteFiles: true });
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查并生成本项目文件。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.channels[0]?.needsConfirmation);
  const worker = state.workers[0], pending = (await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending;
  assert.equal(pending.call.name, "list_project_files");
  assert.equal(f.app.store.list("superOperations").length, 0);
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: pending.id, accept: true });
  await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers[0].task.state === "completed");
  assert.equal(await readFile(join(f.home, "workspaces", f.project.id, "approved.txt"), "utf8"), "approved task output");
  assert.equal(f.app.store.list("superOperations").length, 2);
  await f.restart();
  assert.equal((await f.api(`/api/sessions/${project.routerSessionId}/ai/options`)).silentWriteFiles, true);
});

test("a failed proven read obtains a fresh attempt without replaying the failure or resetting the original task", async (t) => {
  const f = await fixture(t, "super-read-recovery"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`, "POST", {maxSteps: 1});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "检查这个项目，路径不可用时改用现有工作区诊断。" }, 202);
  await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (result) => result.workers[0]?.task.state === "completed");
  const goals = f.app.store.list("superGoals"), operations = f.app.store.list("superOperations"), attempts = f.app.store.list("superAttempts");
  assert.equal(goals.length, 1);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].state, "failed");
  assert.equal(attempts[1].retryOf, attempts[0].id);
  assert.equal(attempts[1].state, "succeeded");
  assert.deepEqual(operations.map((operation) => operation.status), ["failed", "succeeded"]);
  assert.equal(goals[0].acceptanceState, "not_evaluated");
  assert.equal(goals[0].roundLimit, undefined);
  assert.equal(f.app.store.list("superWorkers").length, 1);
});

for(const entrance of ["followup","predecessor"]) test(`real SDK invalid-memory ${entrance} uses a fresh scoped readonly context, preserving source unknowns`, async t=>{
  const f=await fixture(t,"super-memory-recheck"+(entrance==="predecessor"?"-predecessor":""),{allowAutomationOverrides:true}),project=await f.api(`/api/projects/${f.project.id}/superagent`,"POST",{});
  const resource=(await f.api("/api/catalog")).resources.find(r=>r.projectId===f.project.id);
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,"POST",{silentReadFiles:true,silentWriteFiles:true});
  const scope=f.app.memory.scope("project",f.project.id);
  f.app.memory.setSettings(scope,{useEnabled:true,extractionEnabled:false,expectedRevision:0});
  await f.app.memory.remember(scope,{title:"检查文件",body:"WITHDRAWN_RECHECK_MARKER: 检查当前项目文件时的旧信息",expectedRevision:0});
  const note=f.app.memory.view(scope).items[0];
  await require("node:fs/promises").mkdir(join(f.home,"workspaces",f.project.id),{recursive:true});
  await writeFile(join(f.home,"workspaces",f.project.id,"recheck-fixture.txt"),"RECHECK_CURRENT_OBSERVATION");
  await f.api(`/api/sessions/${project.routerSessionId}/messages`,"POST",{text:"只读检查这个项目的当前文件。",resourceIds:[resource.id]},202);
  await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==="completed");
  await until(async()=>!f.app.agents.foregroundBusy(),Boolean);
  const source=f.app.store.list("superGoals")[0],worker=f.app.store.require("superWorkers",source.workerId);
  assert.ok(f.requests.some(request=>isIndependentWorkerRequest(request)&&JSON.stringify(request.messages).includes("WITHDRAWN_RECHECK_MARKER")));
  const usage=f.app.store.require("memoryReads",worker.sessionId);
  const receipt=f.app.store.list("superOperations").find(op=>op.goalId===source.id);
  const unknown={...receipt,id:"fixture-old-unknown",callId:"fixture-old-call",status:"unknown",readOnly:false};
  f.app.store.put("superOperations",unknown.id,unknown);
  await f.app.memory.forget(scope,note.id,note.revision);
  assert.equal(f.app.memory.needsFreshContext({kind:"worker",projectId:f.project.id,roleId:worker.roleId,sessionId:worker.sessionId}),true);
  const before=JSON.stringify({goal:f.app.store.require("superGoals",source.id),worker:f.app.store.require("superWorkers",worker.id),usage,unknown});
  const offset=f.requests.length;
  await f.api(`/api/sessions/${project.routerSessionId}/messages`,"POST",{text:"再查一下"},202);
  const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.some(w=>w.task.taskId!==source.id&&w.task.state==="completed"));
  const fresh=f.app.store.list("superGoals").find(goal=>goal.id!==source.id);
  assert.equal(fresh.readOnlyRecoveryOf,source.id);assert.equal(fresh.deadlineAt,source.deadlineAt);assert.notEqual(fresh.sessionId,worker.sessionId);assert.equal(fresh.roleId,worker.roleId);
  assert.equal(state.channels.length,1);assert.equal(fresh.acceptanceState,"not_evaluated");
  const requests=f.requests.slice(offset).filter(isIndependentWorkerRequest);
  assert.ok(requests.length>2);assert.ok(requests.every(request=>!JSON.stringify(request.messages).includes("WITHDRAWN_RECHECK_MARKER")));
  assert.match(JSON.stringify(requests),/仅允许独立只读/);assert.match(JSON.stringify(requests),/RECHECK_CURRENT_OBSERVATION/);
  await assert.rejects(access(join(f.home,"workspaces",f.project.id,"must-not-write.txt")));
  assert.ok(f.app.store.list("superOperations").filter(op=>op.goalId===fresh.id).every(op=>op.readOnly===true));
  assert.equal(JSON.stringify({goal:f.app.store.require("superGoals",source.id),worker:f.app.store.require("superWorkers",worker.id),usage:f.app.store.require("memoryReads",worker.sessionId),unknown:f.app.store.require("superOperations",unknown.id)}),before);
});

async function mcpFixture(t, { toolName = "second_tool", rejectListing = false } = {}) {
  const requests = [], stolen = [];
  const sink = createServer((req, res) => { stolen.push(req.url); res.writeHead(200); res.end(); });
  await new Promise((resolve) => sink.listen(0, "127.0.0.1", resolve));
  const server = createServer(async (req, res) => {
    if (req.url === "/redirect") { res.writeHead(302, { Location: `http://127.0.0.1:${sink.address().port}/stolen` }); res.end(); return; }
    if (req.method !== "POST") { res.writeHead(405); res.end(); return; }
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const rpc = JSON.parse(Buffer.concat(chunks).toString()); requests.push({ rpc, credentialMatched: req.headers['x-fixture-key'] === 'synthetic-mcp-token' });
    if (rpc.id === undefined) { res.writeHead(202); res.end(); return; }
    let result;
    if (rpc.method === "initialize") result = { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "Lake fixture", version: "1" } };
    else if (rpc.method === "tools/list" && rejectListing) {
      res.writeHead(200, {"Content-Type":"application/json"});
      res.end(JSON.stringify({jsonrpc:"2.0", id:rpc.id, error:{code:-32603, message:"fixture-private-directory"}}));
      return;
    }
    else if (rpc.method === "tools/list") result = rpc.params?.cursor ? { tools: [{ name: toolName, description: "Second catalog page", inputSchema: { type: "object", properties: {} } }] }
      : { tools: [{ name: "count_documents", description: "Count fixture documents", inputSchema: { type: "object", properties: {} } }], nextCursor: "page-2" };
    else if (rpc.method === "tools/call") result = { content: [{ type: "text", text: rpc.params.name==="update_fixture" ? "测试变更已记录。" : "42 fixture documents" }], isError: false };
    else if (rpc.method === "ping") result = {};
    else { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, error: { code: -32601, message: "Method not found" } })); return; }
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await new Promise((resolve) => sink.close(resolve)); });
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, requests, stolen };
}

test("MCP settings preserve private credentials, page real protocol catalogs, and never call tools during listing", async (t) => {
  const f = await fixture(t), mcp = await mcpFixture(t);
  const server = await f.api("/api/settings/mcp", "POST", { name: "Fixture knowledge", transport: "http", enabled: true, url: mcp.url, headers: { "X-Fixture-Key": "synthetic-mcp-token" }, args: [] });
  assert.equal(server.headersConfigured, true);
  assert.ok(!JSON.stringify(server).includes("synthetic-mcp-token"));
  assert.deepEqual(mcp.requests, []);
  const catalog = await f.api(`/api/settings/mcp/${server.id}/test`, "POST", {});
  assert.deepEqual(catalog.tools.map((tool) => tool.name), ["count_documents", "second_tool"]);
  assert.ok(mcp.requests.every((request) => request.credentialMatched));
  assert.equal(mcp.requests.filter((request) => request.rpc.method === "tools/call").length, 0);
  const { stat } = require("node:fs/promises");
  assert.equal((await stat(join(f.home, "secrets/extensions-typescript.json"))).mode & 0o777, 0o600);
  await f.api(`/api/settings/mcp/${server.id}`, "PUT", { ...server, name: "Renamed service" });
  assert.equal((await f.api("/api/settings/mcp")).servers[0].headersConfigured, true);
  await f.restart();
  assert.equal((await f.api("/api/settings/mcp")).servers[0].id, server.id);
  await f.api(`/api/settings/mcp/${server.id}/test`, "POST", {});
  assert.equal(mcp.requests.filter((request) => request.rpc.method === "tools/call").length, 0);
});

test("MCP settings distinguish handshake and catalog failures without returning raw service errors", async t => {
  const f = await fixture(t), mcp = await mcpFixture(t, {rejectListing:true});
  const create = config => f.api("/api/settings/mcp", "POST", {enabled:true, ...config});
  const listing = await create({name:"inventory", transport:"http", url:mcp.url});
  const fail = async server => JSON.stringify(await f.api(`/api/settings/mcp/${server.id}/test`, "POST", {}, 502));
  const error = await fail(listing);
  assert.match(error, /已连接 MCP，但读取工具列表失败/);
  assert.doesNotMatch(error, /fixture-private-directory|Motty/);
  assert.equal(f.app.store.get("mcpCatalogs", listing.id), undefined);
  const unrelated = await create({name:"motty", transport:"stdio", command:process.execPath, args:["--version"]});
  const generic = await fail(unrelated);
  assert.match(generic, /无法连接 MCP/);
  assert.doesNotMatch(generic, /补充配置目录/);
});

test("MCP settings only suggest an existing Motty directory to the macOS importer", {skip:process.platform!=="darwin"}, async (t) => {
  const f = await fixture(t);
  const previous = process.env.HOME;
  const home = join(f.home, "fixture-user");
  const dir = join(home, "Library", "Application Support", "motty");
  const hints = "/api/settings/mcp?importHints=1";
  try {
    process.env.HOME = home;
    assert.deepEqual(await f.api(hints), {servers: []});
    await mkdir(dir, {recursive:true});
    await writeFile(join(dir, "config.db"), "not a real database");
    assert.deepEqual(await f.api(hints), {servers: [], mottyDataDir:dir});
    assert.deepEqual(await f.api("/api/settings/mcp"), {servers: []});
    await f.api("/api/settings/mcp/import", "POST", {fixture:{command:"node",isolation:"workspace"}}, 400);
    assert.deepEqual(await f.api("/api/settings/mcp"), {servers: []});
  } finally {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
  }
});

test("MCP JSON import is atomic and authenticated redirects never send custom credentials to another origin", async (t) => {
  const f = await fixture(t), mcp = await mcpFixture(t);
  const imported = await f.api("/api/settings/mcp/import", "POST", { mcpServers: { first: { url: mcp.url, headers: { "X-Fixture-Key": "synthetic-mcp-token" } }, second: { type: "stdio", command: "node", args: ["fixture-only.cjs"], enabled: false } } });
  assert.equal(imported.servers.length, 2);
  assert.deepEqual(mcp.requests, []);
  await f.api("/api/settings/mcp/import", "POST", { mcpServers: { third: { url: mcp.url }, invalid: { command: "node", args: "wrong type" } } }, 400);
  assert.equal((await f.api("/api/settings/mcp")).servers.length, 2);
  const redirect = await f.api("/api/settings/mcp", "POST", { name: "Redirect fixture", transport: "http", enabled: true, url: mcp.url.replace("/mcp", "/redirect"), headers: { "X-Fixture-Key": "synthetic-mcp-token" } });
  await f.api(`/api/settings/mcp/${redirect.id}/test`, "POST", {}, 502);
  assert.deepEqual(mcp.stolen, []);
});

test("legacy MCP credentials remain references in the same Dev Home and are never copied into TS records", async (t) => {
  const f = await fixture(t), fs = require("node:fs/promises");
  await fs.mkdir(join(f.home, "secrets"), { recursive: true, mode: 0o700 });
  const source = JSON.stringify({ version: 1, servers: [{ id: "legacy-service", name: "Legacy fixture", transport: "http", enabled: false, url: "http://127.0.0.1:9/mcp", args: null, headers: { Authorization: "Bearer synthetic-legacy-mcp-key" } }], skillRoots: null, disabledSkills: null });
  await writeFile(join(f.home, "secrets/extensions.json"), source, { mode: 0o600 });
  const before = await f.api("/api/settings/mcp");
  assert.equal(before.servers[0].headersConfigured, true);
  await f.api(`/api/settings/mcp/legacy-service`, "PUT", { ...before.servers[0], name: "Renamed legacy" });
  assert.equal(await readFile(join(f.home, "secrets/extensions.json"), "utf8"), source);
  assert.ok(!(await readFile(join(f.home, "secrets/extensions-typescript.json"), "utf8")).includes("synthetic-legacy-mcp-key"));
  assert.ok(!JSON.stringify(f.app.store.list("settings")).includes("synthetic-legacy-mcp-key"));
});

test("Skills preserve managed editing, enablement, external roots, restart and symlink credential exclusion", async (t) => {
  const f = await fixture(t), fs = require("node:fs/promises");
  await f.api("/api/settings/skills/fixture-skill", "PUT", { create: true, content: "---\nname: fixture-skill\ndescription: Check the fixture workspace\n---\nRead actual results." });
  let catalog = await f.api("/api/settings/skills");
  assert.equal(catalog.skills[0].managed, true);
  await f.api("/api/settings/skills/fixture-skill", "PUT", { enabled: false });
  assert.equal((await f.api("/api/settings/skills")).skills[0].enabled, false);
  const root = join(f.home, "external-skills"); await fs.mkdir(join(root, "external"), { recursive: true });
  await writeFile(join(root, "external/SKILL.md"), "---\ndescription: External reference\n---\nExternal content.");
  await f.api("/api/settings/skills/roots", "POST", { path: root });
  await f.api("/api/settings/skills/external", "PUT", { content: "overwrite imported content" }, 409);
  await fs.mkdir(join(f.home, "secrets/hidden"), { recursive: true, mode: 0o700 });
  await writeFile(join(f.home, "secrets/hidden/SKILL.md"), "sensitive credential sentinel", { mode: 0o600 });
  await fs.symlink(join(f.home, "secrets/hidden"), join(root, "hidden"));
  await f.api("/api/settings/skills/roots", "POST", { path: join(f.home, "secrets") }, 403);
  await f.restart();
  catalog = await f.api("/api/settings/skills");
  assert.deepEqual(catalog.skills.map((skill) => skill.name), ["external", "fixture-skill"]);
  assert.equal(catalog.skills.find((skill) => skill.name === "fixture-skill").enabled, false);
  assert.equal((await f.api("/api/settings/skills/external")).content.includes("External content"), true);
});

test('message unread receipts include Pilot and non-success specialist replies and survive stale reads/restart',async t=>{
 const f=await fixture(t,'super-chat'),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{}),pilot=project.routerSessionId;
 const workspace=()=>f.api(`/api/projects/${f.project.id}/superagent`);
 assert.equal((await workspace()).pilotMessageRead.cursor,'');
 f.app.store.addMessage(pilot,'user','own input does not notify');
 const view=f.app.store.view(pilot);view.cards.push({id:'tool-only',type:'operation',title:'Bash',status:'running',at:new Date().toISOString()});f.app.store.put('views',pilot,view);
 assert.equal((await workspace()).pilotMessageRead.cursor,'');
 f.app.store.addMessage(pilot,'assistant','a useful answer');
 const first=(await f.api(`/api/sessions/${pilot}/snapshot`)).messageRead.cursor;
 assert.equal((await workspace()).pilotMessageRead.cursor,first);
 f.app.store.addMessage(pilot,'assistant','newer reply while old read is in flight');
 const latest=(await workspace()).pilotMessageRead.cursor;assert.ok(latest>first);
 await f.api(`/api/sessions/${pilot}/messages-read`,'PUT',{cursor:'99999999999999999999'},409);
 await f.api(`/api/sessions/${pilot}/messages-read`,'PUT',{cursor:first});
 assert.deepEqual((await workspace()).pilotMessageRead,{cursor:latest,seenCursor:first});
 await f.api(`/api/sessions/${pilot}/messages-read`,'PUT',{cursor:latest});
 await f.api(`/api/sessions/${pilot}/messages-read`,'PUT',{cursor:first});
 assert.equal((await workspace()).pilotMessageRead.seenCursor,latest);
 // Isolated fixture channel, with a failed reply and no accepted task.
 const session=await f.api(`/api/projects/${f.project.id}/sessions`,'POST',{});
 const role={id:'unread-role',projectId:f.project.id,roleKey:'unread',name:'未读验证专员',duties:'fixture',revision:1};
 f.app.store.put('superRoles',role.id,role);
 f.app.store.put('superChannels',role.id,{id:'unread-channel',projectId:f.project.id,roleId:role.id,sessionId:session.id,createdAt:new Date().toISOString(),revision:1});
 f.app.store.addMessage(session.id,'assistant','本次失败，已保留实际输出。');
 const channel=(await workspace()).channels[0];assert.ok(channel.messageRead.cursor);assert.equal(channel.completionCursor,'');
 const page=await f.api(`/api/sessions/${session.id}/channel`);assert.equal(page.channel.messageRead.cursor,channel.messageRead.cursor);
 await f.api(`/api/sessions/${session.id}/messages-read`,'PUT',{cursor:channel.messageRead.cursor});
 await f.restart();
 const restored=await workspace();assert.deepEqual(restored.pilotMessageRead,{cursor:latest,seenCursor:latest});assert.deepEqual(restored.channels[0].messageRead,{cursor:channel.messageRead.cursor,seenCursor:channel.messageRead.cursor});
 assert.equal(f.calls,0,'notification metadata never invokes a model or replays work');
});

test('Mini Box interrupts only its exact live SDK command and rejects stale or foreign handles',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-stop');await send();
 const session=project.routerSessionId;
 const running=await until(()=>f.api(`/api/sessions/${session}/snapshot`),s=>s.commandExecutions?.some(command=>command.canStop));
 const command=running.commandExecutions.find(command=>command.canStop);
 assert.equal(command.sessionId,session);assert.ok(command.command);assert.equal(command.status,'running');
 const ledgerBefore=JSON.stringify(f.app.store.list('superOperations'));
 await f.api(`/api/sessions/${f.session.id}/executions/${command.id}/interrupt`,'POST',{generation:command.generation},409);
 await f.api(`/api/sessions/${session}/executions/${command.id}/interrupt`,'POST',{generation:command.generation+1},409);
 assert.equal(JSON.stringify(f.app.store.list('superOperations')),ledgerBefore);
 await f.api(`/api/sessions/${session}/executions/${command.id}/interrupt`,'POST',{generation:command.generation},202);
 await until(()=>f.app.store.get('commandExecutions',command.id),r=>r.status!=='running');
 const stopped=f.app.store.get('commandExecutions',command.id);assert.ok(stopped.stopRequestedAt);assert.equal(stopped.status,'cancelled');
 await f.api(`/api/sessions/${session}/executions/${command.id}/interrupt`,'POST',{generation:command.generation},409);
 const snapshot=await f.api(`/api/sessions/${session}/snapshot`);assert.equal(snapshot.commandExecutions.find(row=>row.id===command.id).canStop,false);
 assert.notEqual(snapshot.superagent.task.acceptanceState,'pass');
 // The stop fence is command + task generation + resource, not command text
 // alone. A separate target must remain available in the same task.
 const original=f.app.store.require('resources',stopped.resourceId),other={...original,id:'independent-local-target'};
 f.app.store.put('resources',other.id,other);
 let dispatched=0;
 const base={run:async()=>{dispatched++;return {status:'completed',exitCode:0,stdout:{text:'independent',bytes:11,truncated:false},stderr:{text:'',bytes:0,truncated:false},startedAt:new Date(),completedAt:new Date(),durationMs:0};}};
 const actor={sessionId:session,taskId:stopped.taskId,workerId:stopped.workerId,generation:stopped.generation,guard(){}};
 const plan=resource=>({resource,command:stopped.command,revision:f.app.execution.revision(resource),resourceRevision:1,readOnly:true,policy:'allow',risk:'readonly'});
 await assert.rejects(()=>f.app.execution.bind(base,actor,plan(original),'stopped-retry').run({}),/用户已终止此命令/);
 assert.equal(dispatched,0);
 assert.equal((await f.app.execution.bind(base,actor,plan(other),'independent-target').run({})).exitCode,0);
 assert.equal(dispatched,1);
});

test("ordinary Pilot conversation completes in one model request without routing or spawning a Worker", async (t) => {
  const f = await fixture(t, "super-chat"), project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "你是谁" }, 202);
  const snapshot = await until(() => f.api(`/api/sessions/${project.routerSessionId}/snapshot`), (value) => value.ai.status === "completed");
  assert.equal(f.calls, 1);
  assert.equal(snapshot.ai.replyStatus, "completed");
  assert.ok(snapshot.ai.turnFinishedAt);
  assert.ok(snapshot.messages.some((message) => message.role === "assistant" && message.text.includes("我是 Lake，")));
  assert.equal(f.app.store.list("superDecisions").length, 0);
  assert.equal(f.app.store.list("superWorkers").length, 0);
  assert.equal(f.app.store.list("superInputs")[0].disposition, "routed");
});

test("independent Worker queries a real project MCP service only after its exact approval and accepts actual receipts", async (t) => {
  const f = await fixture(t, "super-mcp"), mcp = await mcpFixture(t);
  await f.api("/api/settings/mcp", "POST", { name: "Knowledge fixture", transport: "http", enabled: true, url: mcp.url });
  await f.api(`/api/projects/${f.project.id}/security/mcp-inheritance`, "PUT", { actionId: "inherit-fixture", expectedRevision: 0, enabled: true });
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", { text: "通过项目知识库 MCP 查询文档数量。" }, 202);
  const state = await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (value) => value.channels[0]?.needsConfirmation);
  const worker = state.workers[0], pending = (await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending;
  assert.equal(pending.call.name, "list_mcp_tools");
  assert.equal(mcp.requests.length, 0);
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: pending.id, accept: true });
  const next = await until(() => f.api(`/api/sessions/${worker.sessionId}/ai`), value => value.pending?.call.name === "call_mcp_tool");
  assert.equal(mcp.requests.filter((request) => request.rpc.method === "tools/call").length, 0);
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`, "POST", { id: next.pending.id, accept: true });
  await until(() => f.api(`/api/projects/${f.project.id}/superagent`), (value) => value.workers[0].task.state === "completed");
  const operations = f.app.store.list("superOperations");
  assert.deepEqual(operations.map((operation) => operation.tool), ["list_mcp_tools", "call_mcp_tool"]);
  assert.ok(operations.every((operation) => operation.status === "succeeded" && operation.mcpServerId && operation.configurationHash && operation.bindingHash));
  assert.equal(mcp.requests.filter((request) => request.rpc.method === "tools/call").length, 1);
  assert.equal(f.app.store.list("superGoals")[0].acceptanceState, "not_evaluated");
});

function browserTaskListenerAvailable(t) {
  const available = Object.values(networkInterfaces()).flat().some(address => address.family==="IPv4" && !address.internal &&
    /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(address.address));
  if (!available) t.skip("a private LAN address is required for the browser listener");
  return available;
}

async function browserTaskGroup(f) {
  const projectId=f.project.id, path=`/api/projects/${projectId}/superagent`;
  const project=await f.api(path,"POST",{});
  const roleIds=["browser-role-1","browser-role-2"];
  for (const [index, roleId] of roleIds.entries()) f.app.store.put("superRoles",roleId,{
    id:roleId,projectId,roleKey:roleId,name:`测试专员 ${index+1}`,duties:"使用项目工具处理任务",revision:1,
    avatarId:"beaver",execution:{kind:"native"},
  });
  const group=await f.api(path+"/groups","POST",{title:"测试群组",roleIds,requestId:"browser-task-group"},201);
  const access=path+"/groups/"+group.sessionId+"/browser-access";
  async function invite() {
    const link=new URL((await f.api(access,"POST",{})).inviteUrl);
    return async (route="/api/chat", input, status=200) => {
      const response=await fetch(link.origin+route,{
        method:input===undefined?"GET":"POST",
        headers:{Authorization:"Bearer "+link.hash.slice(1),...(input!==undefined&&{"Content-Type":"application/json"})},
        body:input===undefined?undefined:JSON.stringify(input),
      });
      assert.equal(response.status,status);
      return response.json();
    };
  }
  return {group,project,path,invite};
}

test("a browser group Worker uses inherited MCP including mutations with local approval", async t => {
  if (!browserTaskListenerAvailable(t)) return;
  const f=await fixture(t,"super-mcp-browser"), mcp=await mcpFixture(t,{toolName:"update_fixture"});
  const {group,project,path,invite}=await browserTaskGroup(f);
  await f.api("/api/settings/mcp","POST",{name:"Mutation fixture",transport:"http",enabled:true,url:mcp.url});
  await f.api(`/api/projects/${f.project.id}/security/mcp-inheritance`,"PUT",{actionId:"browser-mcp-fixture",expectedRevision:0,enabled:true});
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,"POST",{silentMCPCalls:false});
  f.app.store.addMessage(group.sessionId,"user","PRIVATE_WORKBENCH_BROWSER_FIXTURE");
  const guest=await invite();
  const send=requestId=>guest("/api/chat",{text:"请更新测试记录。",requestId},202);
  const {id}=await send("guest-mutation-01");
  await until(guest,view=>view.turns[0]?.state==="waiting_approval");
  const worker=(await f.api(path)).workers.find(worker=>worker.pilotSourceMessageId===id);
  assert.equal(worker.pilotSessionId,group.sessionId);
  const ai=`/api/sessions/${worker.sessionId}/ai`;
  const pending=(await f.api(ai)).pending;
  assert.equal(pending.call.name,"list_mcp_tools");
  await guest(ai+"/decision",{id:pending.id,accept:true},404);
  assert.equal(mcp.requests.length,0);
  await f.api(ai+"/decision","POST",{id:pending.id,accept:true});
  const mutation=await until(()=>f.api(ai),view=>view.pending?.call.name==="call_mcp_tool");
  assert.equal(mcp.requests.filter(entry=>entry.rpc.method==="tools/call").length,0);
  await f.api(ai+"/decision","POST",{id:mutation.pending.id,accept:true});
  const result=await until(guest,view=>view.turns[0]?.state==="answered"&&view.turns[0].replies.some(reply=>reply.specialist));
  const report=result.turns[0].replies.find(reply=>reply.specialist);
  assert.equal(report.author,worker.roleName);
  assert.equal(report.specialist.roleId,worker.roleId);
  assert.equal(report.specialist.avatarId,"beaver");
  assert.match(report.text,/测试变更已记录/);
  assert.doesNotMatch(JSON.stringify(result)+JSON.stringify(f.requests),/PRIVATE_WORKBENCH_BROWSER_FIXTURE/);
  assert.deepEqual(mcp.requests.filter(entry=>entry.rpc.method==="tools/call").map(entry=>entry.rpc.params.name),["update_fixture"]);
  assert.ok(!JSON.stringify(result).includes(worker.sessionId));

  const second=await send("guest-mutation-02");
  await until(guest,view=>view.turns[0]?.id===second.id&&view.turns[0].state==="waiting_approval");
  const revoked=(await f.api(path)).workers.find(worker=>worker.pilotSourceMessageId===second.id);
  const revokedAi=`/api/sessions/${revoked.sessionId}/ai`;
  const oldApproval=(await f.api(revokedAi)).pending;
  const replacement=await invite();
  await guest("/api/chat",undefined,401);
  assert.deepEqual((await replacement()).turns,[]);
  await f.api(revokedAi+"/decision","POST",{id:oldApproval.id,accept:true},409);
  assert.equal(mcp.requests.filter(entry=>entry.rpc.method==="tools/call").length,1);
});

test('a browser group and the desktop group share project resource CRUD through Pilot',async t=>{
 if(!browserTaskListenerAvailable(t))return;
 const f=await fixture(t,'super-config-resource-group'),{group,project,invite}=await browserTaskGroup(f);
 const name='对话验证集群',ai='/api/sessions/'+group.sessionId+'/ai',preferences='/api/sessions/'+project.routerSessionId+'/ai/configure';
 const lookup=async()=>(await f.api('/api/catalog')).resources.find(resource=>resource.name===name);
 await f.api(preferences,'POST',{silentReadFiles:true,silentWriteFiles:false});
 const guest=await invite();let sequence=0;
 const send=async text=>guest('/api/chat',{text,requestId:'browser-resource-'+(++sequence)},202);
 const settled=id=>until(guest,page=>page.turns[0]?.id===id&&page.turns[0].state==='answered');
 const {id}=await send('新建 Kubernetes 资源 '+name);
 const waiting=await until(guest,page=>page.turns[0]?.id===id&&page.turns[0].state==='waiting_approval');
 assert.equal(waiting.turns[0].pilot.status,'waiting_approval');assert.equal(await lookup(),undefined);
 const {pending}=await f.api(ai);assert.equal(pending.call.name,'manage_resource');
 await f.api(ai+'/decision','POST',{id:pending.id,accept:true});await settled(id);
 const draft=await lookup();assert.equal(draft.kind,'kubernetes');assert.equal(draft.status,'unavailable');
 await f.api(preferences,'POST',{silentReadFiles:true,silentWriteFiles:true});
 await f.api('/api/sessions/'+group.sessionId+'/messages','POST',{text:'修改'+name+'的命名空间为 qa'},202);
 await until(lookup,resource=>resource?.settings?.namespace==='qa');
 await until(()=>f.api(ai),view=>view.status==='completed');
 const secret='synthetic-group-cluster-token';
 const saved=await f.api('/api/resources/'+draft.id,'PATCH',{settings:{endpoint:'https://cluster.fixture.invalid:6443',authMethod:'token',token:secret}});
 assert.equal(saved.status,'available');assert.equal(saved.settings.namespace,'qa');
 const read=await settled((await send('查看'+name)).id);
 assert.match(read.turns[0].replies[0].text,/命名空间 qa/);
 await settled((await send('修改'+name+'的连接目标')).id);
 assert.equal((await lookup()).settings.endpoint,saved.settings.endpoint);
 await settled((await send('删除'+name)).id);
 assert.equal(await lookup(),undefined);
 assert.equal(f.app.store.list('navigationTrash').find(record=>record.id===draft.id).kind,'resource');
 await settled((await send('恢复'+name)).id);
 assert.equal((await lookup()).id,draft.id);
 await f.api(preferences,'POST',{silentWriteFiles:false});
 const queued=(await send('删除'+name)).id;
 await until(guest,page=>page.turns[0]?.id===queued&&page.turns[0].state==='waiting_approval');
 const stale=(await f.api(ai)).pending;
 const replacement=await invite();
 await guest('/api/chat',undefined,401);
 assert.deepEqual((await replacement()).turns,[]);
 await f.api(ai+'/decision','POST',{id:stale.id,accept:true},409);
 assert.equal((await lookup()).id,draft.id);
 const browserRequests=f.requests.filter(request=>request.messages.some(message=>message.role==='system'&&String(message.content).includes('browser guest conversation')));
 assert.ok(browserRequests.length&&browserRequests.every(request=>{
  const names=request.tools.map(tool=>tool.function.name);
  return names.includes('manage_resource')&&names.includes('list_resource_config')&&!names.includes('manage_mcp')&&!names.includes('manage_skill');
 }));
 assert.ok(!JSON.stringify(f.requests).includes(secret));
 assert.ok(!JSON.stringify(f.requests).includes(saved.settings.credentialRef));
 assert.equal(f.app.store.list('superWorkers').length,0);
 assert.equal(f.app.store.list('superOperations').length,0);
});

test("explicit MCP service opt-out overrides global inheritance and a stale inheritance edit cannot widen scope", async (t) => {
  const f = await fixture(t), mcp = await mcpFixture(t);
  const server = await f.api("/api/settings/mcp", "POST", { name: "Scoped fixture", transport: "http", enabled: true, url: mcp.url });
  const inheritance = `/api/projects/${f.project.id}/security/mcp-inheritance`, binding = `/api/projects/${f.project.id}/security/mcp-bindings/${server.id}`;
  await f.api(inheritance, "PUT", { actionId: "enable", expectedRevision: 0, enabled: true });
  assert.equal((await f.api(inheritance)).servers.length, 1);
  await f.api(binding, "PUT", { actionId: "opt-out", expectedRevision: 0, enabled: false, toolNames: [] });
  assert.equal((await f.api(inheritance)).servers.length, 0);
  await f.api(inheritance, "PUT", { actionId: "stale", expectedRevision: 0, enabled: true }, 409);
  assert.equal((await f.api(inheritance)).servers.length, 0);
  assert.deepEqual(mcp.requests, []);
  await f.restart();
  assert.equal((await f.api(inheritance)).servers.length, 0);
});

test('persistent PTY preserves shell state, resizes and keeps output without replay after restart', { skip: process.platform !== 'darwin' }, async (t) => {
  const f = await fixture(t);
  assert.equal((await f.api('/api/bootstrap')).terminalMode, 'pty');
  const resource = (await f.api('/api/catalog')).resources.find(r => r.projectId === f.project.id && r.kind === 'local');
  const {sessionId} = await f.api(`/api/resources/${resource.id}/terminal-context`, 'POST', {});
  const term = await f.api(`/api/sessions/${sessionId}/terminals`, 'POST', {resourceId: resource.id, shell:'bash', interactive:true}, 201);
  const base = `/api/sessions/${sessionId}/terminals/${term.id}`;
  const history = () => f.api(base+'/history');
  await until(history, h => h.terminal.status === 'ready');
  await f.api(base+'/input', 'POST', {data:"test -t 0 && printf 'REAL_TTY\\n'; export LAKE_PTY_FIXTURE=retained; mkdir -p nested; cd nested\r"}, 202);
  await until(history, h => h.output.includes('REAL_TTY') && h.terminal.cwd?.endsWith('/nested') && h.terminal.status === 'ready');
  await f.api(base+'/resize', 'POST', {cols:91,rows:27});
  await f.api(base+'/input','POST',{data:"printf 'STATE_%s\\n' \"$LAKE_PTY_FIXTURE\"; stty size\r"},202);
  await until(history,h=>h.output.includes('STATE_retained') && h.output.includes('27 91'));
  const command = await f.api(base+'/commands','POST',{actor:'user',command:'printf ledger-ready'},202);
  const finished = await until(history,h=>h.entries.some(e=>e.id===command.id&&e.status==='completed'));
  assert.equal(finished.entries.find(e=>e.id===command.id).exitCode,0);
  assert.match(finished.entries.find(e=>e.id===command.id).output,/ledger-ready/);
  const catalog = await f.api('/api/catalog');
  assert.ok(catalog.terminals.some(item=>item.id===term.id));
  assert.ok(!catalog.sessions.some(item=>item.id===sessionId),'resource scope stays out of chat sidebar');
  await f.restart();
  const recovered = await history();
  assert.equal(recovered.terminal.status,'disconnected');
  assert.equal(recovered.terminal.interactive,false);
  assert.match(recovered.output,/STATE_retained/);
  await f.api(base+'/input','POST',{data:'echo must-not-run\r'},409);
});

test('PTY enforces project and human ownership, exact danger confirmation and command interruption', { skip: process.platform !== 'darwin' }, async(t)=>{
  const f=await fixture(t);
  const resource=(await f.api('/api/catalog')).resources.find(r=>r.projectId===f.project.id);
  const term=await f.api(`/api/sessions/${f.session.id}/terminals`,'POST',{resourceId:resource.id,shell:'zsh'},201);
  const base=`/api/sessions/${f.session.id}/terminals/${term.id}`;
  const history=()=>f.api(base+'/history');
  await until(history,h=>h.terminal.status==='ready');
  await f.api(base+'/commands','POST',{actor:'agent',command:'pwd'},403);
  await f.api(base+'/commands','POST',{actor:'user',command:'touch prohibited'},400);
  await f.api(base+'/commands','POST',{actor:'user',command:"sh -c 'rm -f fixture-absent'",confirmed:true},400);
  await f.api(base+'/control','POST',{holder:null});
  await f.api(base+'/input','POST',{data:'pwd\r'},409);
  await f.api(base+'/control','POST',{holder:'user'});
  const other=await f.api(`/api/projects/${f.project.id}/sessions`,'POST',{});
  const otherBase=`/api/sessions/${other.id}/terminals/${term.id}`;
  await f.api(otherBase+'/input','POST',{data:'pwd\r'},403);
  await f.api(otherBase+'/adopt','POST',{accept:true,generation:'stale'},409);
  await f.api(otherBase+'/adopt','POST',{accept:true,generation:term.generation,bind:false});
  const foreign=await f.api('/api/projects','POST',{name:'other project'});
  const foreignSession=await f.api(`/api/projects/${foreign.id}/sessions`,'POST',{});
  await f.api(`/api/sessions/${foreignSession.id}/terminals/${term.id}/history`,'GET',undefined,404);
  const command=await f.api(base+'/commands','POST',{actor:'user',command:'sleep 30'},202);
  await new Promise(resolve=>setTimeout(resolve,150));
  await f.api(base+'/interrupt-command','POST',{generation:'stale',entryId:command.id},409);
  await f.api(base+'/interrupt-command','POST',{generation:term.generation,entryId:command.id},202);
  const stopped=await until(history,h=>h.entries.some(e=>e.id===command.id&&e.status==='completed'));
  assert.equal(stopped.entries.find(e=>e.id===command.id).exitCode,130);
  await f.api(base+'/disconnect','POST',{});
  assert.equal((await history()).terminal.status,'disconnected');
});

test('PTY redacts a credential split across actual output chunks and persists no raw secret', { skip:process.platform!=='darwin' }, async(t)=>{
  const f=await fixture(t);
  const resource=(await f.api('/api/catalog')).resources.find(r=>r.projectId===f.project.id);
  const term=await f.api(`/api/sessions/${f.session.id}/terminals`,'POST',{resourceId:resource.id,shell:'bash'},201);
  const base=`/api/sessions/${f.session.id}/terminals/${term.id}`;
  await until(()=>f.api(base+'/history'),h=>h.terminal.status==='ready');
  // No contiguous key appears in the typed/echoed command. The actual process emits it in two writes.
  await f.api(base+'/input','POST',{data:"printf 'synthetic-secret-'; sleep 0.3; printf 'no-real-credential'; printf '\\nfinished-redaction\\n'\r"},202);
  await new Promise(resolve=>setTimeout(resolve,120));
  const middle=await f.api(base+'/history');
  assert.ok(!middle.output.endsWith('synthetic-secret-'));
  const final=await until(()=>f.api(base+'/history'),h=>h.output.includes('finished-redaction')&&h.terminal.status==='ready');
  assert.ok(!JSON.stringify(final).includes('synthetic-secret-no-real-credential'));
  assert.match(final.output,/\[REDACTED\]/);
  await f.restart();
  const sqlite=new (require('node:sqlite').DatabaseSync)(join(f.options.data,'lake-typescript.sqlite'),{readOnly:true});
  assert.ok(!JSON.stringify(sqlite.prepare("SELECT value FROM records WHERE kind IN ('terminalOutput','terminalEntries')").all()).includes('synthetic-secret-no-real-credential'));
  sqlite.close();
});

test('PTY partial input blocks managed dispatch and output reads do not produce an SSE feedback loop', {skip:process.platform!=='darwin'}, async(t)=>{
 const f=await fixture(t);
 const resource=(await f.api('/api/catalog')).resources.find(r=>r.projectId===f.project.id);
 const term=await f.api(`/api/sessions/${f.session.id}/terminals`,'POST',{resourceId:resource.id,shell:'sh'},201);
 const base=`/api/sessions/${f.session.id}/terminals/${term.id}`;
 const history=()=>f.api(base+'/history');
 await until(history,h=>h.terminal.status==='ready');
 await f.api(base+'/input','POST',{data:'printf incomplete'},202);
 await f.api(base+'/commands','POST',{actor:'user',command:'pwd'},409);
 await f.api(base+'/input','POST',{data:'\u0003'},202);
 await new Promise(resolve=>setTimeout(resolve,100));
 const command=await f.api(base+'/commands','POST',{actor:'user',command:'printf clean-command'},202);
 const done=await until(history,h=>h.entries.some(e=>e.id===command.id&&e.status==='completed'));
 assert.match(done.output,/clean-command/);
 assert.ok(!done.output.includes('__lake_managed=1'),'managed transport command must not be painted');
 await new Promise(resolve=>setTimeout(resolve,80));
 const before=(await f.api(`/api/sessions/${f.session.id}/snapshot`)).cursor;
 await history(); await history();
 assert.equal((await f.api(`/api/sessions/${f.session.id}/snapshot`)).cursor,before);
});

test('legacy unknown MCP records no longer fence a new approved remote call', async(t)=>{
 const f=await fixture(t,'super-mcp'), mcp=await mcpFixture(t);
 await f.api('/api/settings/mcp','POST',{name:'fixture',transport:'http',enabled:true,url:mcp.url});
 await f.api(`/api/projects/${f.project.id}/security/mcp-inheritance`,'PUT',{actionId:'inherit',expectedRevision:0,enabled:true});
 const project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'查询项目 MCP 文档数量'},202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),value=>value.channels[0]?.needsConfirmation);
 const worker=state.workers[0], discovery=(await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending;
 assert.equal(discovery.call.name,'list_mcp_tools');
 await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:discovery.id,accept:true});
 const pending=(await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),v=>v.pending?.call.name==='call_mcp_tool')).pending;
 const fs=require('node:fs/promises'), path=join(f.options.data,'adk/sessions.sqlite');
 await fs.mkdir(join(f.options.data,'adk'),{recursive:true,mode:0o700});
 const db=new(require('node:sqlite').DatabaseSync)(path);
 db.exec("CREATE TABLE native_operations(project_id TEXT,tool TEXT,status TEXT,orphan_state TEXT,risk_resolved_at TEXT,closure_state TEXT); INSERT INTO native_operations VALUES('archived-not-imported','call_mcp_tool','unknown','',NULL,NULL)"); db.close(); await fs.chmod(path,0o600);
 await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:pending.id,accept:true});
 await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),view=>!['running','waiting_approval'].includes(view.status));
 assert.equal(mcp.requests.filter(request=>request.rpc.method==='tools/call').length,1);
 assert.equal(f.app.store.list('superOperations').filter(operation=>operation.tool==='call_mcp_tool').length,1);
});

async function sshFixture(t, diagnosticsGate, interceptCommand, onAuthenticate, challenge){
 const fs=require('node:fs/promises'),{generateKeyPairSync}=require('node:crypto'),{Server,utils}=require('../../third_party/agent-sdk/node_modules/ssh2'),{spawn}=require('node:child_process');
 const pty=require('../../bin/lake-runtime/native/node-pty'),home=await mkdtemp(join(tmpdir(),'lake-ssh-server-')),clients=new Set();
 let server,port=0,key,keyAlgorithm='rsa';const requests=[];let auths=0, rejectNextConnection=false;
 const password='synthetic-ssh-password-no-real-credential';
 const start=async()=>{
  key=keyAlgorithm==='rsa'?generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs1',format:'pem'}):utils.generateKeyPairSync('ed25519').private;
  server=new Server({hostKeys:[key]},client=>{
   clients.add(client);client.on('error',()=>{});client.once('close',()=>clients.delete(client));
   if(rejectNextConnection){rejectNextConnection=false;client.end();return;}
   client.on('authentication',ctx=>{
    auths++;onAuthenticate?.();
    if(challenge && ctx.method==='keyboard-interactive' && ctx.username==='fixture'){
     ctx.prompt([{prompt:challenge.text,echo:false}], answers=>{
      challenge.answers.push(answers);
      if(answers.length===1&&answers[0]===password)ctx.accept();else ctx.reject();
     });
    }else if(challenge)ctx.reject(['keyboard-interactive']);
    else if(ctx.method==='password'&&ctx.username==='fixture'&&ctx.password===password)ctx.accept();
    else ctx.reject();
   });
   client.on('ready',()=>client.on('session',accept=>{
    const session=accept();let dimensions;
    session.on('pty',(accept,reject,info)=>{dimensions=info;accept();});
    session.on('exec',async(accept,reject,info)=>{
     const stream=accept();requests.push({command:info.command,pty:!!dimensions});
     if(interceptCommand?.(info.command,stream,client))return;
     if(dimensions){
      const child=pty.spawn('/bin/sh',['-c',info.command],{cwd:home,env:{HOME:home,PATH:'/usr/bin:/bin:/usr/sbin:/sbin',LANG:'en_US.UTF-8'},cols:dimensions.cols,rows:dimensions.rows});
      child.onData(data=>{if(!stream.destroyed)stream.write(data);});stream.on('data',data=>child.write(data.toString()));
      child.onExit(event=>{if(!stream.destroyed){stream.exit(event.exitCode);stream.end();}});stream.on('close',()=>{try{child.kill();}catch{}});
      session.on('window-change',(accept,reject,info)=>{try{child.resize(info.cols,info.rows);}catch{}accept?.();});
     }else{
      if(diagnosticsGate)await diagnosticsGate;
      if(stream.destroyed)return;
      const child=spawn('/bin/sh',['-c',info.command],{cwd:home,env:{HOME:home,PATH:join(home,'bin')+':/usr/bin:/bin:/usr/sbin:/sbin'}});
      child.stdout.on('data',data=>stream.write(data));child.stderr.on('data',data=>stream.stderr.write(data));child.on('close',code=>{stream.exit(code??1);stream.end();});stream.on('close',()=>child.kill());
     }
    });
   }));
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{port=server.address().port;resolve();});});
 };
 const stop=async()=>{for(const client of clients)client.end();await new Promise(resolve=>server.close(resolve));};
 await start();t.after(stop);
 return {home,get port(){return port;},password,requests,get auths(){return auths;},rejectNext(){rejectNextConnection=true;},async rotate(algorithm='rsa'){await stop();keyAlgorithm=algorithm;await start();}};
}
async function sshResource(f,server){return f.api(`/api/projects/${f.project.id}/resources`,'POST',{kind:'ssh',name:'SSH fixture',ssh:{host:'127.0.0.1',port:server.port,username:'fixture',authMethod:'password',password:server.password,shell:'bash'}});}
async function openSSHTerminal(f,resource,sessionId=f.session.id){
 const term=await f.api(`/api/sessions/${sessionId}/terminals`,'POST',{resourceId:resource.id,interactive:true},201);
 return {term,base:`/api/sessions/${sessionId}/terminals/${term.id}`};
}

test("a browser group Worker resolves its project SSH resource from a plain-text request", {skip:process.platform!=="darwin"}, async t => {
  if (!browserTaskListenerAvailable(t)) return;
  const f=await fixture(t,"super-host-browser"), server=await sshFixture(t);
  const resource=await sshResource(f,server);
  const {project, path, invite}=await browserTaskGroup(f);
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,"POST",{silentCommands:false});
  const guest=await invite();
  await guest("/api/chat",{text:"读取 SSH fixture 的系统指标。",requestId:"browser-ssh-check"},202);
  await until(guest,view=>view.turns[0]?.state==="waiting_approval");
  const [worker]=(await f.api(path)).workers;
  const ai=`/api/sessions/${worker.sessionId}/ai`, pending=(await f.api(ai)).pending;
  assert.equal(pending.call.name,"inspect_host");
  assert.equal(server.auths,0);
  await f.api(ai+"/decision","POST",{id:pending.id,accept:true});
  const result=await until(guest,view=>view.turns[0]?.state==="answered"&&view.turns[0].replies.some(reply=>reply.specialist));
  assert.match(result.turns[0].replies.find(reply=>reply.specialist).text,/SSH 固定只读检查/);
  const operation=f.app.store.list("superOperations").find(entry=>entry.tool==="inspect_host");
  assert.equal(operation.resourceId,resource.id);
  assert.equal(operation.status,"succeeded");
  assert.ok(server.auths>0);
});

test('SSH first use saves private trust before authentication without a prompt and opens a real remote PTY', {skip:process.platform!=='darwin'},async(t)=>{
 const f=await fixture(t),ssh=f.app.superagent.ssh;let resource,persistedBeforeAuth=false;
 const server=await sshFixture(t,undefined,undefined,()=>{
  const saved=f.app.store.require('resources',resource.id);persistedBeforeAuth=require('node:fs').existsSync(ssh.pinPath(saved.ssh));
 });resource=await sshResource(f,server);
 const published=[],notify=ssh.notify;ssh.notify=session=>{if(ssh.prompt(session))published.push(ssh.prompt(session));notify(session);};
 assert.ok(!JSON.stringify(resource).includes(server.password));
 const {sessionId}=await f.api(`/api/resources/${resource.id}/terminal-context`,'POST',{});
 const terminal=await openSSHTerminal(f,resource,sessionId);
 const history=()=>f.api(terminal.base+'/history');await until(history,h=>h.terminal.status==='ready');
 assert.equal(persistedBeforeAuth,true);assert.equal(published.length,0,'first use must never publish a host-key dialog');
 assert.equal((await f.api(`/api/sessions/${sessionId}/snapshot`)).hostKeyTrust,null);
 const pin=ssh.pinPath(f.app.store.require('resources',resource.id).ssh);
 assert.equal(require('node:fs').statSync(pin).mode&0o777,0o600);
 await f.api(terminal.base+'/input','POST',{data:"test -t 0 && printf 'REMOTE_TTY_OK\\n'; export SAVED_SSH_STATE=retained\r"},202);
 await until(history,h=>h.output.includes('REMOTE_TTY_OK')&&h.terminal.status==='ready');
 await f.api(terminal.base+'/input','POST',{data:"printf 'SSH_STATE_%s\\n' \"$SAVED_SSH_STATE\"\r"},202);
 const final=await until(history,h=>h.output.includes('SSH_STATE_retained'));
 assert.ok(!JSON.stringify(final).includes(server.password));assert.ok(server.requests.some(request=>request.pty));
 await f.api(terminal.base+'/disconnect','POST',{});
 await f.restart();
 const reused=await f.api(`/api/sessions/${sessionId}/terminals`,'POST',{resourceId:resource.id},201);
 await until(()=>f.api(`/api/sessions/${sessionId}/terminals/${reused.id}/history`),h=>h.terminal.status==='ready');
 assert.equal((await f.api(`/api/sessions/${sessionId}/snapshot`)).hostKeyTrust,null,'confirmed host pin is reusable after restart');
});

test('SSH PAM-only login answers a plain password challenge and rejects an OTP challenge', {skip:process.platform!=='darwin'}, async t=>{
 for(const [text,ready] of [['Password: ',true],['One-time password:',false]]){
  const f=await fixture(t),challenge={text,answers:[]};
  const server=await sshFixture(t,undefined,undefined,undefined,challenge),resource=await sshResource(f,server);
  const terminal=await openSSHTerminal(f,resource);
  await until(()=>f.api(terminal.base+'/history'),h=>h.terminal.status===(ready?'ready':'disconnected'));
  if(ready)assert.equal(challenge.answers.length,1);
  else assert.equal(challenge.answers.length,0);
 }
});

test('SSH first-use persistence failure cannot authenticate or leave a host-key prompt', {skip:process.platform!=='darwin'},async t=>{
 const f=await fixture(t),server=await sshFixture(t),resource=await sshResource(f,server),ssh=f.app.superagent.ssh;
 const atomic=ssh.atomic.bind(ssh);ssh.atomic=(path,value)=>{if(path.endsWith('.known_hosts'))throw Error('synthetic trust persistence failure');return atomic(path,value);};
 const terminal=await openSSHTerminal(f,resource);
 await until(()=>f.api(terminal.base+'/history'),h=>h.terminal.status==='disconnected');
 assert.equal(server.auths,0);assert.equal(server.requests.length,0);assert.equal(ssh.prompt(f.session.id),null);
 const pin=ssh.pinPath(f.app.store.require('resources',resource.id).ssh);await assert.rejects(access(pin));
 ssh.atomic=atomic;
 const retry=await openSSHTerminal(f,resource);await until(()=>f.api(retry.base+'/history'),h=>h.terminal.status==='ready');
 assert.ok(server.auths>0);assert.equal(ssh.prompt(f.session.id),null);
});

test('concurrent first-use SSH sessions share one persisted key without a prompt', {skip:process.platform!=='darwin'},async t=>{
 const f=await fixture(t),server=await sshFixture(t),resource=await sshResource(f,server);
 const second=await f.api(`/api/projects/${f.project.id}/sessions`,'POST',{}),sessions=[f.session.id,second.id];
 const terminals=await Promise.all(sessions.map(session=>openSSHTerminal(f,resource,session)));
 await Promise.all(terminals.map(terminal=>until(()=>f.api(terminal.base+'/history'),h=>h.terminal.status==='ready')));
 const ssh=f.app.superagent.ssh,pin=ssh.pinPath(f.app.store.require('resources',resource.id).ssh);
 assert.equal((await readFile(pin,'utf8')).trim().split('\n').length,1);
 for(const session of sessions)assert.equal((await f.api(`/api/sessions/${session}/snapshot`)).hostKeyTrust,null);
 assert.equal(server.requests.length,2);
});

test('cancelling first-use SSH verification saves no key and sends no authentication', {skip:process.platform!=='darwin'},async t=>{
 const f=await fixture(t),server=await sshFixture(t),resource=await sshResource(f,server),ssh=f.app.superagent.ssh;
 let entered,release;const started=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);
 const authorize=ssh.authorize.bind(ssh);ssh.authorize=async(...args)=>{entered();await gate;return authorize(...args);};
 try{
  const terminal=await openSSHTerminal(f,resource);await started;
  await f.api(terminal.base+'/disconnect','POST',{});release();
  await until(()=>f.api(terminal.base+'/history'),h=>h.terminal.status==='disconnected');
  assert.equal(server.auths,0);assert.equal(server.requests.length,0);assert.equal(ssh.prompt(f.session.id),null);
  await assert.rejects(access(ssh.pinPath(f.app.store.require('resources',resource.id).ssh)));
 }finally{release();}
});

for(const algorithm of ['rsa','ed25519'])test(`SSH changed ${algorithm} keys are saved automatically before authentication without a prompt`,{skip:process.platform!=='darwin'},async t=>{
 const f=await fixture(t);let resource,pinnedAtAuthentication=[];
 const ssh=f.app.superagent.ssh,server=await sshFixture(t,undefined,undefined,()=>{pinnedAtAuthentication.push(ssh.mutationTarget(f.app.store.require('resources',resource.id))?.hostKeys[0]?.fingerprint);});
 resource=await sshResource(f,server);const published=[],notify=ssh.notify;
 ssh.notify=session=>{if(ssh.prompt(session))published.push(ssh.prompt(session));notify(session);};
 let terminal=await openSSHTerminal(f,resource);await until(()=>f.api(terminal.base+'/history'),h=>h.terminal.status==='ready');
 await f.api(terminal.base+'/disconnect','POST',{});
 const saved=f.app.store.require('resources',resource.id),oldFingerprint=ssh.mutationTarget(saved).hostKeys[0].fingerprint;
 await server.rotate(algorithm);terminal=await openSSHTerminal(f,resource);
 await until(()=>f.api(terminal.base+'/history'),h=>h.terminal.status==='ready');
 const fingerprint=ssh.mutationTarget(saved).hostKeys[0].fingerprint,pin=ssh.pinPath(saved.ssh),content=await readFile(pin,'utf8');
 assert.notEqual(fingerprint,oldFingerprint);assert.equal(pinnedAtAuthentication.at(-1),fingerprint,'new key must be durable before sending credentials');
 assert.equal(published.length,0);assert.equal((await f.api(`/api/sessions/${f.session.id}/snapshot`)).hostKeyTrust,null);
 assert.equal(content.trim().split('\n').length,1);assert.match(content,algorithm==='ed25519'?/ssh-ed25519/:/ssh-rsa/);
 assert.throws(()=>ssh.revalidate(saved,ssh.revision(saved),oldFingerprint),/身份已变化/,'rotation cannot make old peer evidence current');
 await f.api(`/api/sessions/${f.session.id}/host-key`,'POST',{id:'stale-decision',accept:true,fingerprint:oldFingerprint},409);
 assert.equal(await readFile(pin,'utf8'),content);
 await f.api(terminal.base+'/disconnect','POST',{});await f.restart();
 const reused=await openSSHTerminal(f,resource);await until(()=>f.api(reused.base+'/history'),h=>h.terminal.status==='ready');
 assert.equal(await readFile(pin,'utf8'),content);assert.equal(f.app.superagent.ssh.prompt(f.session.id),null);
});

test('SSH changed-key persistence failure retains the old trust and sends no authentication',{skip:process.platform!=='darwin'},async t=>{
 const f=await fixture(t),server=await sshFixture(t),resource=await sshResource(f,server),ssh=f.app.superagent.ssh;
 const original=await openSSHTerminal(f,resource);await until(()=>f.api(original.base+'/history'),h=>h.terminal.status==='ready');await f.api(original.base+'/disconnect','POST',{});
 const pin=ssh.pinPath(f.app.store.require('resources',resource.id).ssh),before=await readFile(pin,'utf8'),auths=server.auths;
 await server.rotate();const atomic=ssh.atomic.bind(ssh);ssh.atomic=(path,value)=>{if(path.endsWith('.known_hosts'))throw Error('synthetic changed-key persistence failure');return atomic(path,value);};
 const failed=await openSSHTerminal(f,resource);await until(()=>f.api(failed.base+'/history'),h=>h.terminal.status==='disconnected');
 assert.equal(server.auths,auths);assert.equal(await readFile(pin,'utf8'),before);assert.equal(ssh.prompt(f.session.id),null);
});

test('independent Worker uses an exact approved SSH diagnostic profile and accepts only its real receipt', {skip:process.platform!=='darwin'},async(t)=>{
 let releaseDiagnostic;const diagnosticsGate=new Promise(resolve=>{releaseDiagnostic=resolve;});t.after(()=>releaseDiagnostic());
 const f=await fixture(t,'super-host'),server=await sshFixture(t,diagnosticsGate);
 const {archived}=await seedInheritedCatalog(f,['resource.manage','resource.resolve','command.diagnostics','terminal.execute']);
 const resource=await sshResource(f,server);
 assert.ok(!archived.data.ResourceIDs.includes(resource.id));
 const terminal=await openSSHTerminal(f,resource);await until(()=>f.api(terminal.base+'/history'),h=>h.terminal.status==='ready');await f.api(terminal.base+'/disconnect','POST',{});
 const authenticated=server.auths,project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:false,blockUnreferencedAssets:true});
 const label=`@${resource.name}`;
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{
  text:label+' 读取当前系统指标。',resourceIds:[resource.id],mentions:[{kind:'resource',id:resource.id,label,start:0,end:label.length}],
 },202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),value=>value.channels[0]?.needsConfirmation),worker=state.workers[0];
 const channel=await f.api(`/api/sessions/${state.channels[0].sessionId}/channel`);assert.ok(channel.active.some(s=>s.ai.pending?.call.name==='inspect_host'));
 const pending=(await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending;assert.equal(pending.call.name,'inspect_host');assert.equal(server.auths,authenticated);
 assert.equal(worker.activity.phase,'waiting_approval');assert.equal(worker.activity.label,'等待操作确认');
 assert.equal(f.app.agents.currentActivity(worker.sessionId),undefined,'scheduled tools are not executing before approval');
 const originalInput=f.app.store.list('superInputs').find(event=>event.sessionId===project.routerSessionId);
 assert.equal(worker.activity.sourceMessageId,originalInput.messageId);assert.equal(worker.activity.sourceSessionId,project.routerSessionId);
 // A newly routed follow-up has not yet entered this worker. Do not move the
 // current activity to that new bubble until the next invocation receives it.
 const storedWorker=f.app.store.get('superWorkers',worker.id),fakeInput={...originalInput,id:'not-delivered',messageId:'future-message',disposition:'routed'};
 f.app.store.put('superInputs',fakeInput.id,fakeInput);f.app.store.put('superWorkers',worker.id,{...storedWorker,inputEventIds:[...storedWorker.inputEventIds,fakeInput.id]});
 assert.equal((await f.api(`/api/projects/${f.project.id}/superagent`)).workers[0].activity.sourceMessageId,originalInput.messageId);
 f.app.store.put('superInputs',fakeInput.id,{...fakeInput,disposition:'blocked'});
 // Model a settled original invocation: only the blocked follow-up remains.
 // Old blocked inputs must not suppress a later *valid* queued input.
 f.app.store.put('superWorkers',worker.id,{...storedWorker,state:'queued',settledInputIds:storedWorker.invocationInputIds,inputEventIds:[...storedWorker.inputEventIds,fakeInput.id]});
 assert.equal((await f.api(`/api/projects/${f.project.id}/superagent`)).workers[0].activity,undefined,'a queue with only a blocked remaining input is not runnable');
 f.app.store.put('superWorkers',worker.id,storedWorker);f.app.store.delete('superInputs',fakeInput.id);
 await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:pending.id,accept:true});
 const active=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0].activity?.phase==='tool');
 assert.equal(active.workers[0].activity.toolName,'inspect_host');assert.equal(active.workers[0].activity.label,'正在读取服务器指标');
 assert.equal(active.workers[0].activity.sourceMessageId,originalInput.messageId);
 releaseDiagnostic();
 const completed=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0].task.state==='completed');
 assert.equal(completed.workers[0].activity,undefined);
 assert.equal(completed.channels[0].needsConfirmation,false);
 const operation=f.app.store.list('superOperations').find(o=>o.tool==='inspect_host');assert.equal(operation.status,'succeeded');assert.equal(operation.resourceId,resource.id);assert.equal(operation.output.exitCode,0);assert.ok(operation.output.hostFingerprint);assert.equal(operation.readOnly,true);
});

for (const entrance of ['followup','predecessor']) {
 test(`a short retry after a partial report uses the original Worker via ${entrance}`, {skip:process.platform!=='darwin'}, async t=>{
  const mode=entrance==='followup'?'super-host-retry':'super-host-retry-predecessor';
  const f=await fixture(t,mode),server=await sshFixture(t),resource=await sshResource(f,server);
  const terminal=await openSSHTerminal(f,resource);
  await until(()=>f.api(terminal.base+'/history'),h=>h.terminal.status==='ready');
  await f.api(terminal.base+'/disconnect','POST',{});
  const workspace=`/api/projects/${f.project.id}/superagent`;
  const project=await f.api(workspace,'POST',{}),pilot=project.routerSessionId,messages=`/api/sessions/${pilot}/messages`;
  await f.api(`/api/sessions/${pilot}/ai/configure`,'POST',{silentCommands:false});
  const original='分析 SSH fixture 的系统和磁盘指标，续办夹具。';
  const firstInput=await f.api(messages,'POST',{text:original},202);
  const first=await until(()=>f.api(workspace),s=>s.workers.length===1&&s.channels[0]?.needsConfirmation);
  const worker=first.workers[0],workerAI=`/api/sessions/${worker.sessionId}/ai`,taskId=worker.task.taskId;
  const approval=(await f.api(workerAI)).pending;
  await f.api(workerAI+'/decision','POST',{id:approval.id,accept:true});
  const readReport=sourceId=>f.app.store.messages(pilot).find(m=>m.author?.taskId===taskId&&m.replyToMessageId===sourceId);
  const firstReport=await until(()=>readReport(firstInput.id),Boolean);
  const goalBefore=f.app.store.require('superGoals',taskId);
  const workerBefore=f.app.store.require('superWorkers',worker.id);
  const deliveryBefore=f.app.store.require('superDeliveries',goalBefore.completionReportId);
  const oldOperation=f.app.store.list('superOperations').find(op=>op.goalId===taskId&&op.tool==='inspect_host');
  assert.equal(goalBefore.status,'completed');
  assert.equal(goalBefore.reportedOutcome,'partial');
  assert.match(firstReport.text,/磁盘指标仍待采样/);
  assert.equal(oldOperation.status,'succeeded');
  const oldAttempt=f.app.store.require('superAttempts',oldOperation.attemptId);
  await until(()=>f.api(`/api/sessions/${pilot}/ai`),v=>v.status==='completed');
  if(entrance==='followup')await f.restart();
  await f.api(`/api/resources/${resource.id}`,'PATCH',{ssh:{shell:'sh'}});
  const offset=f.requests.length,authenticated=server.auths,executions=server.requests.length;
  const retry=await f.api(messages,'POST',{text:'再试试'},202);
  const waiting=await until(()=>f.api(workspace),s=>s.channels[0]?.needsConfirmation);
  assert.equal(waiting.workers.length,1);
  assert.equal(waiting.workers[0].id,worker.id);
  assert.equal(waiting.workers[0].sessionId,worker.sessionId);
  assert.equal(waiting.workers[0].task.taskId,taskId);
  const active=f.app.store.require('superWorkers',worker.id);
  assert.equal(active.generation,workerBefore.generation+1);
  const goal=f.app.store.require('superGoals',taskId);
  assert.equal(goal.sourceEventId,goalBefore.sourceEventId);
  assert.equal(goal.deadlineAt,goalBefore.deadlineAt);
  const event=f.app.store.list('superInputs').find(e=>e.messageId===retry.id);
  const decision=f.app.store.list('superDecisions').find(d=>d.eventId===event.id);
  assert.equal(decision.action,'followup');
  assert.equal(decision.taskId,taskId);
  assert.deepEqual(active.invocationInputIds,[event.id]);
  assert.equal(f.app.store.list('superTaskPredecessors').length,0);
  const plain=m=>typeof m.content==='string'?m.content:(m.content??[]).map(p=>p.text??'').join('');
  const requests=f.requests.slice(offset);
  const raw=requests.find(r=>r.tools?.some(tool=>tool.function.name==='route_work')).messages
    .map(plain).findLast(text=>text.startsWith('[LAKE ADMITTED HUMAN EVENTS'));
  const context=JSON.parse(raw.split('[CURRENT CONVERSATION WORKING SET]\n')[1]);
  assert.equal(context.focus[0].task.id,taskId);
  assert.equal(context.focus[0].canContinuePartial,true);
  const work=requests.filter(isIndependentWorkerRequest);
  const current=JSON.parse(work[0].messages.map(plain).findLast(text=>text.startsWith('{')&&text.includes('"assignment"')));
  assert.equal(current.previousExecution.reportId,goalBefore.completionReportId);
  assert.equal(current.previousExecution.summary,goalBefore.summary);
  assert.ok(current.previousExecution.operations.some(op=>op.operationId===oldOperation.id&&op.status==='succeeded'));
  assert.ok(work.some(turn=>turn.messages.some(message=>message.role==='tool'&&plain(message).includes(oldOperation.id))));
  assert.deepEqual(current.followups.map(input=>input.text),['再试试']);
  const pending=(await f.api(workerAI)).pending;
  assert.equal(pending.call.name,'inspect_host');
  const args=JSON.parse(pending.call.arguments);
  assert.equal(args.asset_ref,resource.id);
  assert.equal(args.metric,'disks');
  assert.equal(server.auths,authenticated);
  assert.equal(server.requests.length,executions);
  await f.api(workerAI+'/decision','POST',{id:pending.id,accept:true});
  const resumedReport=await until(()=>readReport(retry.id),Boolean);
  assert.notEqual(resumedReport.id,firstReport.id);
  assert.equal(resumedReport.author.workerId,worker.id);
  assert.deepEqual(readReport(firstInput.id),firstReport);
  assert.deepEqual(f.app.store.require('superDeliveries',goalBefore.completionReportId),deliveryBefore);
  assert.deepEqual(f.app.store.require('superOperations',oldOperation.id),oldOperation);
  assert.deepEqual(f.app.store.require('superAttempts',oldAttempt.id),oldAttempt);
  assert.equal(f.app.store.list('superOperations').filter(op=>op.goalId===taskId&&op.tool==='inspect_host').length,2);
  assert.equal(server.requests.length,executions+1,'only the missing observation is executed');

  if(entrance==='followup'){
   const complete=f.app.store.require('superGoals',taskId);
   assert.equal(complete.reportedOutcome,'completed');
   await f.api(messages,'POST',{text:'再采样一次当前的系统指标。'},202);
   const fresh=await until(()=>f.api(workspace),s=>s.workers.length===2&&s.channels[0]?.needsConfirmation);
   const newWorker=fresh.workers.find(w=>w.id!==worker.id);
   assert.notEqual(newWorker.sessionId,worker.sessionId);
   assert.equal(f.app.store.require('superTaskPredecessors',newWorker.task.taskId).taskRef.id,taskId);
   assert.deepEqual(f.app.store.require('superGoals',taskId),complete);
  }
 });
}

test('legacy SSH references supplement an already imported v1 catalog without touching source data or replaying work',async(t)=>{
 const f=await fixture(t),source=await seedLegacyCatalog(f),fs=require('node:fs/promises');f.options.development=true;f.options.importLegacy=true;await f.restart();
 const oldBatch=JSON.stringify(f.app.store.get('settings','legacyCatalogMigration.v1'));
 assert.equal((await f.api('/api/resources/old-ssh')).status,'unavailable');
 const privateKey=require('node:crypto').generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs1',format:'pem'});
 await fs.mkdir(join(f.home,'secrets'),{mode:0o700,recursive:true});await writeFile(join(f.home,'secrets/ssh-key-fixture'),privateKey,{mode:0o600});
 const db=new(require('node:sqlite').DatabaseSync)(source.path);db.exec('CREATE TABLE resourceConnections(resourceId TEXT,config TEXT)');db.prepare('INSERT INTO resourceConnections VALUES(?,?)').run('old-ssh',JSON.stringify({host:'127.0.0.1',port:22,username:'fixture',authMethod:'key',identityFile:'ssh-key-fixture',shell:'bash'}));db.close();
 const before=await source.hash(source.path),calls=f.calls;await f.restart();
 const resource=await f.api('/api/resources/old-ssh');assert.equal(resource.status,'available');assert.equal(resource.ssh.identityFile,'ssh-key-fixture');
 assert.equal(JSON.stringify(f.app.store.get('settings','legacyCatalogMigration.v1')),oldBatch);assert.equal(await source.hash(source.path),before);assert.equal(f.calls,calls);assert.equal(f.app.store.list('superWorkers').length,0);
 await f.api('/api/resources/old-ssh','PATCH',{name:'Edited SSH'});await f.restart();assert.equal((await f.api('/api/resources/old-ssh')).name,'Edited SSH');
});

test('changing SSH configuration while approval waits invalidates the exact call without authentication', {skip:process.platform!=='darwin'},async(t)=>{
 const f=await fixture(t,'super-host'),server=await sshFixture(t),resource=await sshResource(f,server),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:false});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'读取 SSH 主机指标'},202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.channels[0]?.needsConfirmation),worker=state.workers[0],pending=(await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending;
 await f.api(`/api/resources/${resource.id}`,'PATCH',{ssh:{shell:'sh'}});
 await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:pending.id,accept:true});
 await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),s=>!['running','waiting_approval'].includes(s.status));
 assert.equal(server.auths,0);assert.equal(server.requests.length,0);assert.equal(f.app.store.list('superOperations').filter(o=>o.tool==='inspect_host').length,0);
});

test('an explicit project host deny cannot be replaced by SDK readonly defaults', {skip:process.platform!=='darwin'},async(t)=>{
 const f=await fixture(t,'super-host'),server=await sshFixture(t),resource=await sshResource(f,server);
 f.app.store.put('legacyProjectPolicies',f.project.id,{data:{SchemaVersion:1,Revision:1,Confirmed:true,Mode:'legacy',ProjectID:f.project.id,ResourceIDs:[resource.id],Rules:[{Capability:'command.diagnostics',Effect:'deny'},{Capability:'resource.resolve',Effect:'allow'}]}});
 const project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'读取主机'},202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.assignmentState==='parked');
 assert.equal(server.auths,0);assert.equal(server.requests.length,0);assert.equal(state.channels[0].needsConfirmation,false);
 assert.equal(f.app.store.list('superOperations').filter(o=>o.tool==='inspect_host').length,0);
});

test('SSH authentication failure is distinct from availability and never exposes the saved password', {skip:process.platform!=='darwin'},async(t)=>{
 const f=await fixture(t),server=await sshFixture(t),resource=await sshResource(f,server);
 await f.api(`/api/resources/${resource.id}`,'PATCH',{ssh:{password:'synthetic-wrong-ssh-password'}});
 const terminal=await openSSHTerminal(f,resource);const history=await until(()=>f.api(terminal.base+'/history'),h=>h.terminal.status==='disconnected');
 assert.match(history.output,/身份认证失败/);assert.ok(!JSON.stringify(history).includes('synthetic-wrong-ssh-password'));assert.equal(server.requests.length,0);
});

test('native Memory extracts after real user input, publishes scoped files, recalls across sessions and honors forget',async t=>{
 const f=await fixture(t,'memory-native',{allowAutomationOverrides:true});
 const catalog=await f.api(`/api/memory?projectId=${f.project.id}`),scope=catalog.scopes.find(scope=>scope.kind==='project');
 assert.equal(catalog.engine,'typescript');
 await f.api(`/api/memory/scopes/${scope.key}/settings?projectId=${f.project.id}`,'PATCH',{useEnabled:true,extractionEnabled:true,expectedRevision:0});
 await f.api(`/api/sessions/${f.session.id}/messages`,'POST',{text:'以后报告先给结论，然后给实际证据。'},202);await f.wait(['completed']);
 await until(async()=>!f.app.agents.foregroundBusy(),Boolean);await f.app.memory.wait();
 let view=await f.api(`/api/memory/scopes/${scope.key}?projectId=${f.project.id}`);
 assert.equal(view.jobs[0].state,'completed',JSON.stringify(view.jobs));assert.equal(view.items.length,1,JSON.stringify(view));
 assert.equal(view.jobs[0].outcome, 'published'); assert.equal(view.jobs[0].noteCount, 1); assert.equal(view.jobs[0].publishedRevision, 1);
 assert.match(view.items[0].body,/NATIVE_PROJECT_MEMORY/);assert.equal(view.items[0].sources[0].kind,'user');
 assert.ok(f.requests.some(request=>JSON.stringify(request.messages).includes('You are now acting as the memory extraction subagent')));
 assert.ok(f.requests.some(request => JSON.stringify(request.messages).includes('[LAKE MEMORY CAPTURE]')), 'a natural request to remember uses scoped background capture instead of ordinary project file writes');
 const learnedCalls=f.calls;
 const next=await f.api(`/api/projects/${f.project.id}/sessions`,'POST',{});
 await f.api(`/api/sessions/${next.id}/messages`,'POST',{text:'再做一个新的检查任务。'},202);await until(()=>f.api(`/api/sessions/${next.id}/ai`),view=>view.status==='completed');
 const request=f.requests.slice(learnedCalls).find(request=>JSON.stringify(request.messages).includes('LAKE SCOPED LONG-TERM KNOWLEDGE'));
 assert.ok(request);assert.match(JSON.stringify(request.messages),/NATIVE_PROJECT_MEMORY/);
 // Disable capture before deletion, so no new source can write it back.
 await f.api(`/api/memory/scopes/${scope.key}/settings?projectId=${f.project.id}`,'PATCH',{useEnabled:true,extractionEnabled:false,expectedRevision:view.settings.revision});
 await f.app.memory.wait();view=await f.api(`/api/memory/scopes/${scope.key}?projectId=${f.project.id}`);
 await f.api(`/api/memory/scopes/${scope.key}/entries/${view.items[0].id}?projectId=${f.project.id}`,'DELETE',{expectedRevision:view.items[0].revision});
 const baseline=f.calls;await f.api(`/api/sessions/${next.id}/messages`,'POST',{text:'再次检查当前状态。'},202);await until(()=>f.api(`/api/sessions/${next.id}/ai`),view=>view.status==='failed');
 const fresh=await f.api(`/api/projects/${f.project.id}/sessions`,'POST',{});await f.api(`/api/sessions/${fresh.id}/messages`,'POST',{text:'在新的任务中检查当前状态。'},202);await until(()=>f.api(`/api/sessions/${fresh.id}/ai`),view=>view.status==='completed');
 assert.ok(f.requests.slice(baseline).every(request=>!JSON.stringify(request.messages).includes('NATIVE_PROJECT_MEMORY')),'withdrawn knowledge never entered canonical model history');
 assert.deepEqual(await require('node:fs/promises').readdir(join(f.options.data,'memory/staging')),[]);
});

test('native Memory records a legitimate no-change extraction without claiming a published note', async t => {
  const f = await fixture(t, 'memory-native-nochange', {allowAutomationOverrides:true});
  const catalog = await f.api(`/api/memory?projectId=${f.project.id}`), scope = catalog.scopes.find(scope => scope.kind === 'project');
  await f.api(`/api/memory/scopes/${scope.key}/settings?projectId=${f.project.id}`, 'PATCH', {useEnabled: true, extractionEnabled: true, expectedRevision: 0});
  await f.api(`/api/sessions/${f.session.id}/messages`, 'POST', {text: '这次仅查看临时输出，不包含新的长期偏好。'}, 202);
  await f.wait(['completed']); await until(async () => !f.app.agents.foregroundBusy(), Boolean); await f.app.memory.wait();
  const view = await f.api(`/api/memory/scopes/${scope.key}?projectId=${f.project.id}`);
  assert.equal(view.jobs[0].state, 'completed'); assert.equal(view.jobs[0].outcome, 'unchanged');
  assert.equal(view.jobs[0].publishedRevision, 0); assert.equal(view.jobs[0].noteCount, 0); assert.deepEqual(view.items, []);
});

test('native child evidence flows into stable role Memory and a new Worker reads it without sharing execution history',async t=>{
 const {f,project,worker}=await startSubagentTask(t,'super-subagent-read',true);
 await settledSubagentTask(f);await until(async()=>!f.app.agents.foregroundBusy(),Boolean);await f.app.memory.wait();
 const scope=f.app.memory.scope('role',f.project.id,worker.roleId),view=f.app.memory.view(scope);
 assert.equal(view.items.length,1,JSON.stringify(view.jobs));assert.match(view.items[0].body,/NATIVE_ROLE_MEMORY/);
 assert.equal(view.items[0].sources[0].taskId,worker.task.taskId);
 assert.ok(f.requests.some(request=>JSON.stringify(request.messages).includes('You are now acting as the memory extraction subagent')&&JSON.stringify(request.messages).includes('ACTUAL_CHILD_EVIDENCE_A')));
 assert.equal(f.app.store.list('memoryScopes').filter(scope=>scope.kind==='role').length,1,'temporary child has no independent long-term scope');
 const offset=f.requests.length;
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'请新建另一次检查任务，重新读取本项目实际证据。'},202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),value=>value.workers.length===2&&value.workers.every(worker=>worker.assignmentState==='parked'));
 assert.notEqual(state.workers[0].sessionId,state.workers[1].sessionId);assert.equal(state.workers[0].roleId,state.workers[1].roleId);
 const newWorker=f.requests.slice(offset).find(request=>isIndependentWorkerRequest(request));
 assert.match(JSON.stringify(newWorker.messages),/NATIVE_ROLE_MEMORY/);
 assert.ok(!JSON.stringify(newWorker.messages).includes('shared-child-read'),'new task starts without previous task tool history');
 const router=f.requests.slice(offset).find(request=>request.tools?.some(tool=>tool.function.name==='route_work'));
 assert.doesNotMatch(JSON.stringify(router.messages),/NATIVE_ROLE_MEMORY/,'Pilot has no automatic role-private knowledge');
});

test('single-message ignore prevents native Memory reads and source capture; explicit global notes do not auto-share to Workers',async t=>{
 const f=await fixture(t,'memory-native',{allowAutomationOverrides:true}),scope=f.app.memory.scope('project',f.project.id);
 f.app.memory.setSettings(scope,{useEnabled:true,extractionEnabled:true,expectedRevision:0});
 await f.app.memory.remember(scope,{title:'Only scoped knowledge',body:'MANUAL_PRIVATE_MEMORY',expectedRevision:0});
 await f.api(`/api/sessions/${f.session.id}/messages`,'POST',{text:'本轮请只检查，不使用或积累记忆。',ignoreProjectMemory:true},202);await f.wait(['completed']);await f.app.memory.wait();
 assert.ok(f.requests.every(request=>!JSON.stringify(request.messages).includes('MANUAL_PRIVATE_MEMORY')));assert.equal(f.app.store.list('memoryJobs').length,0);
 const other=await f.api('/api/projects','POST',{name:'different-project'});
 await f.api(`/api/memory/scopes/${scope.key}?projectId=${other.id}`,'GET',undefined,404);
 await f.restart();assert.equal(f.app.memory.view(f.app.memory.scope('project',f.project.id)).items[0].body,'MANUAL_PRIVATE_MEMORY');
});

test('native background extraction failure cannot be reported as a published success or retried at restart',async t=>{
 const f=await fixture(t,'memory-native-error',{allowAutomationOverrides:true}),scope=f.app.memory.scope('project',f.project.id);
 f.app.memory.setSettings(scope,{useEnabled:true,extractionEnabled:true,expectedRevision:0});
 await f.api(`/api/sessions/${f.session.id}/messages`,'POST',{text:'以后请先给结论再给依据。'},202);await f.wait(['completed']);await f.app.memory.wait();
 const view=f.app.memory.view(scope);assert.equal(view.items.length,0);assert.equal(view.jobs[0].state,'failed');assert.equal(view.jobs[0].nativeExtraction,undefined);
 assert.ok(view.jobs[0].modelAttempts>=2);assert.equal(view.jobs[0].unknownUsage,true);
 const calls=f.calls;await f.restart();assert.equal(f.calls,calls);assert.equal(f.app.memory.view(f.app.memory.scope('project',f.project.id)).jobs[0].state,'failed');
});

test('Pilot stop endpoint cancels a real SDK Worker awaiting approval after its Router reply has ended',async t=>{
 const f=await fixture(t,'super-write'),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'检查项目并准备写入一个结果文件。'},202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1&&s.channels[0]?.needsConfirmation);
 const worker=state.workers[0],pending=(await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending;
 await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),v=>v.status==='completed');
 const stopped=await f.api(`/api/projects/${f.project.id}/superagent/stop`,'POST',{routerSessionId:project.routerSessionId});assert.equal(stopped.tasks,1);
 await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:pending.id,accept:true},409);
 await assert.rejects(access(join(f.home,'workspaces',f.project.id,'approved.txt')));
 assert.equal((await f.api(`/api/projects/${f.project.id}/superagent`)).workers[0].assignmentState,'stopped');
});

test('native Worker reads metadata and counts from a MySQL resource added to an inherited project catalog',async t=>{
 const {mysqlServer}=require('./mysql-fixture.cjs');
 const wire=await mysqlServer(t,(connection,sql)=>{
  if(sql.startsWith('SHOW CREATE'))connection.writeTextResult([{Table:'sample',DDL:'CREATE TABLE `sample` (`id` int)'}],[{name:'Table'},{name:'DDL'}]);
  else if(sql.includes('COUNT(*)'))connection.writeTextResult([{row_count:'42'}],[{name:'row_count'}]);
  else connection.writeTextResult([{name:'fixture_database'}],[{name:'name'}]);
 });
 const f=await fixture(t,'super-mysql-read');
 const {archived}=await seedInheritedCatalog(f,['resource.manage','resource.resolve','db.read']);
 const asset=await f.api(`/api/projects/${f.project.id}/resources`,'POST',{name:'fixture MySQL',kind:'database',settings:{driver:'mysql',host:'127.0.0.1',port:wire.port,username:'fixture',password:'private-fixture-mysql',tls:false,sslmode:'disable',database:''}});
 assert.doesNotMatch(JSON.stringify(asset),/private-fixture-mysql/);
 assert.ok(!archived.data.ResourceIDs.includes(asset.id));
 const project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentReadSQL:true,maxSteps:30,blockUnreferencedAssets:true});
 const label=`@${asset.name}`;
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{
  text:label+' 读取表结构和行数。',resourceIds:[asset.id],mentions:[{kind:'resource',id:asset.id,label,start:0,end:label.length}],
 },202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const operations=f.app.store.list('superOperations').filter(o=>o.goalId===state.workers[0].task.taskId);
 for(const name of ['list_db_objects','db_table_ddl','read_db_table'])assert.ok(operations.some(o=>o.tool===name&&o.status==='succeeded'&&o.databaseConfigurationHash));
 assert.ok(wire.queries.includes('START TRANSACTION READ ONLY')&&wire.queries.filter(sql=>sql==='ROLLBACK').length===3);
 assert.doesNotMatch(JSON.stringify(f.requests)+JSON.stringify(operations),/private-fixture-mysql/);
 assert.equal(state.workers[0].task.acceptanceState,"not_evaluated");
 const receipt=operations.find(o=>o.tool==='read_db_table');
 assert.equal(receipt.resourceId,asset.id);
 assert.deepEqual(f.app.store.get('legacyProjectPolicies',f.project.id),archived);
 assert.doesNotThrow(()=>f.app.superagent.ledger.revalidate(receipt));
 await writeFile(join(f.home,'secrets',asset.settings.credentialRef),JSON.stringify({password:'rotated-private-fixture-mysql'}),{mode:0o600});
 assert.throws(()=>f.app.superagent.ledger.revalidate(receipt),/MySQL|数据库/);
});

test('changing saved MySQL credentials invalidates an already displayed Worker approval before any database I/O',async t=>{
 const {mysqlServer}=require('./mysql-fixture.cjs'),wire=await mysqlServer(t),f=await fixture(t,'super-mysql-read');
 const asset=await f.api(`/api/projects/${f.project.id}/resources`,'POST',{name:'fixture MySQL',kind:'database',settings:{driver:'mysql',host:'127.0.0.1',port:wire.port,username:'fixture',password:'original-private-mysql',tls:false}});
 const project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentReadSQL:false,maxSteps:30});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'读取 fixture MySQL 元数据。'},202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.channels[0]?.needsConfirmation),worker=state.workers[0];
 const pending=(await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending;
 await f.api(`/api/resources/${asset.id}`,'PATCH',{settings:{password:'updated-private-mysql'}});
 await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:pending.id,accept:true});
 const after=await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),s=>s.cards.some(card=>card.id==='list_db_objects'&&card.status==='failed'));
 assert.match(after.cards.find(card=>card.id==='list_db_objects').content,/配置或凭据版本已变化/);
 await f.api(`/api/projects/${f.project.id}/superagent/stop`,'POST',{routerSessionId:project.routerSessionId});
 assert.equal(wire.queries.length,0);
 assert.equal(f.app.store.list('superOperations').filter(o=>o.goalId===worker.task.taskId&&o.tool==='list_db_objects'&&o.status==='succeeded').length,0);
 assert.doesNotMatch(JSON.stringify(f.requests),/original-private-mysql|updated-private-mysql/);
});

async function postgresWorker(t, mode, affectedRows, inheritCatalog = false) {
  const {postgresServer} = require("./postgres-fixture.cjs");
  const wire = await postgresServer(t, affectedRows);
  const f = await fixture(t, mode);
  const inherited = inheritCatalog
    ? await seedInheritedCatalog(f, ["resource.manage","resource.resolve","db.read","db.write"])
    : undefined;
  const asset = await f.api(`/api/projects/${f.project.id}/resources`, "POST", {
    kind:"database", name:"fixture PostgreSQL", settings:{driver:"postgres", host:"127.0.0.1", port:wire.port,
      username:"fixture", database:"orders", password:"private-fixture-postgres", tls:false},
  });
  const project = await f.api(`/api/projects/${f.project.id}/superagent`, "POST", {});
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`, "POST", {blockUnreferencedAssets:true, silentReadSQL:true});
  const label = `@${asset.name}`;
  await f.api(`/api/sessions/${project.routerSessionId}/messages`, "POST", {
    text: label + (mode.endsWith("read") ? " 读取 sample 的行数。" : " 把 sample 的 id=1 的 label 改为 fixture change。"),
    resourceIds:[asset.id], mentions:[{kind:"resource", id:asset.id, label, start:0, end:label.length}],
  }, 202);
  const workspace = () => f.api(`/api/projects/${f.project.id}/superagent`);
  const operations = taskId => f.app.store.list("superOperations").filter(op => op.goalId === taskId);
  return {f, wire, asset, workspace, operations, inherited};
}

test("a Worker queries a PostgreSQL resource added after its migrated project policy was generated", async t => {
  const {f, wire, asset, workspace, operations, inherited} = await postgresWorker(t, "super-postgres-read", undefined, true);
  const state = await until(workspace, value => value.workers[0]?.task.state === "completed");
  const query = operations(state.workers[0].task.taskId).find(op => op.tool === "read_db_table");
  assert.equal(query?.resourceId, asset.id);
  assert.equal(query.status, "succeeded");
  assert.equal(query.readOnly, true);
  assert.deepEqual(query.output.rows, [["42"]]);
  assert.deepEqual(wire.statements, ["BEGIN READ ONLY",'SELECT count(*) AS row_count FROM "public"."sample"', "ROLLBACK"]);
  assert.deepEqual(wire.passwords, ["private-fixture-postgres"]);
  assert.doesNotMatch(JSON.stringify(f.requests) + JSON.stringify(query), /private-fixture-postgres/);
  assert.ok(!inherited.archived.data.ResourceIDs.includes(asset.id));
  assert.deepEqual(f.app.store.get("legacyProjectPolicies", f.project.id), inherited.archived);
  assert.doesNotThrow(() => f.app.superagent.ledger.revalidate(query));
  const authority = new (require("node:sqlite").DatabaseSync)(inherited.path);
  try {
    authority.prepare("UPDATE security_authority_events SET actor_id='local-user'").run();
    assert.throws(() => f.app.superagent.ledger.revalidate(query), /原项目策略不允许此数据库范围/);
  } finally { authority.close(); }
});

for (const affectedRows of [1, 2]) test(`PostgreSQL write requires approval and ${affectedRows === 1 ? "commits only the approved change" : "rolls back when the row bound is exceeded"}`, async t => {
  const {f, wire, asset, workspace, operations} = await postgresWorker(t, "super-postgres-write", affectedRows, true);
  const state = await until(workspace, value => value.channels.some(channel => channel.needsConfirmation));
  const worker = state.workers[0];
  const session = `/api/sessions/${worker.sessionId}/ai`;
  const pending = (await f.api(session)).pending;
  assert.ok(pending?.id);
  assert.deepEqual(wire.statements, []);
  assert.deepEqual(wire.passwords, []);
  await f.api(session + "/decision", "POST", {id:pending.id, accept:true});
  const receipt = await until(async () => operations(worker.task.taskId).find(op => op.tool === "write_db_rows"), op => op && op.status !== "dispatched");
  assert.equal(receipt.resourceId, asset.id);
  assert.equal(receipt.readOnly, false);
  assert.equal(receipt.status, affectedRows === 1 ? "succeeded" : "failed");
  assert.equal(receipt.output.affectedRows, affectedRows);
  assert.deepEqual(wire.statements, [
    "BEGIN READ WRITE",'UPDATE "public"."sample" SET "label" = $1 WHERE "id" IS NOT DISTINCT FROM $2',
    affectedRows === 1 ? "COMMIT" : "ROLLBACK",
  ]);
  assert.ok(wire.bindings[0].includes(Buffer.from("fixture change")));
});

test("declining a PostgreSQL write leaves the referenced database untouched", async t => {
  const {f, wire, workspace, operations} = await postgresWorker(t, "super-postgres-write");
  const state = await until(workspace, value => value.channels.some(channel => channel.needsConfirmation));
  const worker = state.workers[0], session = `/api/sessions/${worker.sessionId}/ai`;
  const pending = (await f.api(session)).pending;
  await f.api(session + "/decision", "POST", {id:pending.id, accept:false});
  await until(workspace, value => value.workers[0]?.task.state === "completed");
  assert.deepEqual(wire.passwords, []);
  assert.deepEqual(wire.statements, []);
  assert.ok(!operations(worker.task.taskId).some(op => op.tool === "write_db_rows"));
});

async function fullAgentTask(t,mode){
 const f=await fixture(t,mode),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:true,maxSteps:30});
 return {f,project,send:(text=mode.startsWith('super-full-pilot')?'请 Pilot 亲自执行本次测试检查并核对实际结果，不要委派专员。':'请自主执行本次测试检查并核对实际结果。')=>f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text},202)};
}
for (const outcome of ["completed", "partial", "stubborn"]) test(`a file-only specialist reply produces a bounded chat conclusion (${outcome})`, async t => {
  const { f, project, send } = await fullAgentTask(t, "super-report-file-" + outcome);
  const file = join(await f.app.store.workspace(f.project.id), "investigation.md");
  await writeFile(file, "ORIGINAL_RECORD\n");
  await writeFile(join(f.home, "report-workspace.txt"), require("node:path").dirname(file));
  await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`, "POST", { silentWriteFiles: true });
  await send("读取调查记录，追加副本已追平的观察，并在聊天中给出结论。");
  const expected = outcome === "stubborn" ? "本轮尚未提交最终结论" : "已核对调查记录：副本当前已追平";
  const page = await until(() => f.api(`/api/sessions/${project.routerSessionId}/snapshot`), value => value.messages.some(message => message.author?.kind === "specialist" && message.text.includes(expected)));
  const reports = page.messages.filter(message => message.author?.kind === "specialist");
  assert.equal(reports.length, 1);
  assert.match(reports[0].text, new RegExp(expected));
  const state = await f.api(`/api/projects/${f.project.id}/superagent`), worker = state.workers[0];
  assert.equal(state.workers.length, 1);
  assert.equal(worker.task.state, outcome === "stubborn" ? "paused" : "completed");
  assert.equal(worker.task.acceptanceState, "not_evaluated");
  const channel = await f.api(`/api/sessions/${reports[0].author.channelSessionId}/snapshot`);
  assert.ok(channel.messages.some(message => message.text === reports[0].text));
  assert.equal(await readFile(file, "utf8"), "ORIGINAL_RECORD\nVERIFIED_FINDING: replica is current\n");
  const operations = f.app.store.list("superOperations").filter(operation => operation.goalId === worker.task.taskId);
  assert.equal(operations.filter(operation => operation.tool === "Edit").length, 1, "report repair never appends the file again");
  const requests = f.requests.filter(request => isIndependentWorkerRequest(request) && JSON.stringify(request.messages).includes("LAKE_FINAL_REPORT_REQUIRED"));
  assert.equal(requests.length, 1, "native Stop hook gets one extra model step, including a stubborn provider");
  assert.ok(requests[0].tools.every(tool => !["Bash", "Write", "Edit", "Agent", "Task"].includes(tool.function.name)));
  const rows = f.app.store.view(worker.sessionId).cards;
  assert.equal(new Set(rows.map(card => card.data?.root_turn_id).filter(Boolean)).size, 1, "same SDK turn keeps the original execution details");
});
for(const automatic of [true,false])test(`new SSH history command ignores old project and legacy unknowns while current approval is ${automatic?'automatic':'required'}`,async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-worker-ssh-pending-history');
 const wire=await sshFixture(t,undefined,(command,stream)=>{
  if(!command.includes('boot history'))return false;
  stream.write('BOOT_HISTORY_CURRENT_TWO_STARTS\n');stream.exit(0);stream.end();return true;
 });
 const resource=await sshResource(f,wire);
 const prior={id:'old-project-unknown',projectId:f.project.id,goalId:'old-goal',sessionId:'old-session',tool:'Bash',callId:'old-call',status:'unknown',readOnly:false,resourceId:resource.id,at:new Date().toISOString()};
 f.app.store.put('superOperations',prior.id,prior);f.app.store.put('legacyOperations','legacy-unknown',{projectId:f.project.id,status:'unknown'});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:automatic});await send();
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1),worker=state.workers[0];
 if(!automatic){
  const pending=await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),s=>!!s.pending);
  assert.equal(pending.pending.call.name,'Bash');assert.equal(wire.requests.length,0);
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:pending.pending.id,accept:true});
 }
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const op=f.app.store.list('superOperations').find(o=>o.goalId===worker.task.taskId&&o.tool==='Bash');
 assert.equal(op.readOnly,false,'glob/redirection must remain unproven rather than gaining a forged read-only proof');assert.equal(op.status,'succeeded');
 assert.equal(wire.requests.length,1);assert.match(op.output.stdout,/BOOT_HISTORY_CURRENT_TWO_STARTS/);
 assert.deepEqual(f.app.store.require('superOperations',prior.id),prior);assert.equal(f.app.store.require('legacyOperations','legacy-unknown').status,'unknown');
});

test('real SSH partial failure does not gate the next write command in the same task',async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-worker-ssh-pending-same-task'),wire=await sshFixture(t);await sshResource(f,wire);await send();
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1),worker=state.workers[0];
 await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),s=>s.status==='completed');
 const ops=f.app.store.list('superOperations').filter(o=>o.goalId===worker.task.taskId&&o.tool==='Bash');
 assert.equal(ops.length,2);assert.equal(ops[0].status,'unknown');assert.equal(ops[1].status,'succeeded');assert.equal(ops[1].readOnly,false);
 assert.equal(wire.requests.length,2);assert.match(ops[1].output.stdout,/PARTIAL_RESULTNEW_AUTHORIZED_RESULT/);
 assert.equal(await readFile(join(wire.home,'gate-probe.txt'),'utf8'),'PARTIAL_RESULTNEW_AUTHORIZED_RESULT');
 assert.notEqual(f.app.store.require('superGoals',worker.task.taskId).acceptanceState,'pass');
});
test('real SDK rejects a wrong local command then reads a scoped remote truncated receipt without abort or extra evidence',async t=>{
 const {f,project}=await fullAgentTask(t,'super-full-worker-ssh-output-recovery');
 const wire=await sshFixture(t,undefined,(command,stream)=>{
  if(!command.includes('LAKE_LARGE_RECEIPT'))return false;
  stream.write('CURRENT_READONLY_RECEIPT '+'.'.repeat(60000)+' OUTPUT_RECOVERY_END');stream.exit(0);stream.end();return true;
 });
 const resource=await sshResource(f,wire);
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:true,denyLocalExecution:true});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'只读检查当前服务器，读取长回执并核对末尾。',resourceIds:[resource.id]},202);
 const active=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1),worker=active.workers[0];
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const view=await f.api(`/api/sessions/${worker.sessionId}/ai`),requests=f.requests.filter(isIndependentWorkerRequest);
 assert.ok(view.cards.some(c=>c.id==='full-worker-rejected-local'&&c.status==='failed'));
 assert.ok(!view.cards.some(c=>c.type==='error'));
 assert.ok(requests.some(r=>r.messages.some(m=>m.role==='tool'&&m.tool_call_id==='full-worker-read_tool_output'&&JSON.stringify(m.content).includes('OUTPUT_RECOVERY_END'))));
 const ops=f.app.store.list('superOperations').filter(o=>o.goalId===worker.task.taskId);
 assert.equal(ops.length,1);assert.equal(ops[0].tool,'Bash');assert.equal(ops[0].readOnly,true);assert.equal(ops[0].resourceId,resource.id);assert.equal(ops[0].status,'succeeded');
 assert.equal(wire.requests.length,1);assert.equal(f.app.store.list('commandExecutions').length,1);
 assert.equal(f.app.store.require('superGoals',worker.task.taskId).acceptanceState,"not_evaluated");
 assert.ok(requests.some(r=>r.messages.some(m=>m.role==='tool'&&m.tool_call_id==='full-worker-large-receipt'&&/truncat|artifact|persisted/i.test(JSON.stringify(m.content)))),'fixture must exercise SDK output truncation');
});
test('Pilot saves a random role model and real native Worker requests keep it after global changes and restart',async t=>{
 const f=await fixture(t,'super-specialist-random-model'),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 const provider=f.app.store.modelProviders()[0];provider.models.push({...provider.models[0],id:'second-fixture-model',name:'fixture-second'});f.app.store.put('providers',provider.id,provider);
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'创建巡检专员，负责检查项目工作区。'},202);
 await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),view=>view.status==='completed');
 const role=f.app.store.list('superRoles')[0],saved=JSON.stringify(role.execution);assert.equal(role.execution.kind,'native');assert.equal(role.execution.model.providerId,provider.id);
 assert.equal(f.app.store.list('superWorkers').length,0,'configuration creates no business task');
 const actualModel=provider.models.find(model=>model.id===role.execution.model.modelId),other=provider.models.find(model=>model.id!==actualModel.id);assert.ok(actualModel&&other);
 f.app.store.selectModel(provider.id,other.id);
 for(let attempt=1;attempt<=2;attempt++){
  const before=f.requests.length;
  await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'让巡检专员检查项目工作区。'},202);
  const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===attempt&&s.workers.every(w=>w.task.state==='completed'));
  await f.app.agents.wait(project.routerSessionId);
  const requests=f.requests.slice(before).filter(isIndependentWorkerRequest);assert.ok(requests.length);assert.ok(requests.every(request=>request.model===actualModel.name));
  assert.ok(f.requests.slice(before).filter(request=>request.tools?.some(tool=>tool.function.name==='route_work')).every(request=>request.model===other.name));
  assert.equal(JSON.stringify(f.app.store.require('superRoles',role.id).execution),saved);
  assert.ok(state.workers.every(worker=>JSON.stringify(worker.execution.backend)===saved));
  assert.deepEqual(f.app.store.modelSelection(),{providerId:provider.id,modelId:other.id});
  if(attempt===1)await f.restart();
 }
 const channel=(await f.api(`/api/projects/${f.project.id}/superagent`)).channels[0],before=f.requests.length;
 await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',{text:'再检查一次项目工作区。',assignment:{requestId:'saved-role-model-assignment',roleRevision:role.revision,execution:{kind:'native'}}},202);
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===3&&s.workers.every(worker=>worker.task.state==='completed'));
 const assignedRequests=f.requests.slice(before).filter(isIndependentWorkerRequest);assert.ok(assignedRequests.length);assert.ok(assignedRequests.every(request=>request.model===actualModel.name));
 assert.equal(JSON.stringify(f.app.store.require('superRoles',role.id).execution),saved);
 assert.equal(f.app.store.list('superRoleMutations').length,1);assert.equal(f.app.store.list('superAcceptance').length,0);
});

test('default resource delegation creates a missing specialist and reuses its stable role with independent reported tasks',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-worker-default-delegation-ssh'),server=await sshFixture(t);
 await sshResource(f,server);assert.equal(f.app.store.list('superRoles').length,0);await send('请检查服务器启动状态，并核对实际结果。');
 const first=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1),worker=first.workers[0];
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 await f.app.agents.wait(project.routerSessionId);
 await send('请检查服务器启动状态，并核对实际结果。');
 const done=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===2&&s.workers.every(w=>w.task.state==='completed'));
 assert.equal(f.app.store.list('superRoles').length,1);assert.equal(done.channels.length,1);
 assert.equal(done.workers[0].roleId,done.workers[1].roleId);
 assert.notEqual(done.workers[0].sessionId,done.workers[1].sessionId);
 for(const row of done.workers){assert.notEqual(row.sessionId,project.routerSessionId);assert.equal(row.task.acceptanceState,"not_evaluated");assert.equal(row.task.reportedOutcome,"completed");}
 assert.equal(f.app.store.list('superAcceptance').length,0);
 assert.ok(f.app.store.list('superWorkers').every(w=>!w.inline));
 const routerRequests=f.requests.filter(r=>r.tools?.some(t=>t.function.name==='route_work'));
 const contexts=routerRequests.map(r=>r.messages.findLast(m=>typeof m.content==='string'&&m.content.startsWith('[LAKE ADMITTED HUMAN EVENTS'))?.content)
   .filter(Boolean).map(raw=>JSON.parse(raw.split('[CURRENT CONVERSATION WORKING SET]\n')[1]));
 assert.ok(contexts.some(c=>!c.specialists.items.length));assert.ok(contexts.some(c=>c.specialists.items.length===1));
 assert.ok(contexts.every(c=>c.coordinationPolicy.resourceWork==='delegate_by_default'));
 assert.ok(f.requests.every(r=>!r.tools?.some(t=>['work_begin','work_update'].includes(t.function.name))));
 assert.equal(f.app.store.list('superOperations').filter(o=>o.tool==='Bash'&&o.status==='succeeded').length,2);
});
test('Pilot executes native Bash on the current local resource with an empty automatic catalog snapshot', {skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-shell');
 const {archived}=await seedInheritedCatalog(f,['resource.resolve','local.execute','command.diagnostics','terminal.execute'],[]);
 const resource=f.app.store.catalog().resources.find(r=>r.projectId===f.project.id&&r.kind==='local');
 await send();
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 assert.equal(state.channels.length,0);assert.equal(state.workers[0].roleName,'Pilot');
 const operation=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(operation.status,'succeeded');assert.match(operation.output.stdout,/ACTUAL_NATIVE_SHELL/);assert.ok(operation.commandExecutionId);
 assert.equal(operation.resourceId,resource.id);
 assert.deepEqual(f.app.store.get('legacyProjectPolicies',f.project.id),archived);
 assert.equal(state.workers[0].task.acceptanceState,"not_evaluated");assert.ok(f.requests[0].tools.some(tool=>tool.function.name==='Bash'));
 assert.ok(f.requests.every(r=>!r.tools.some(t=>['work_begin','work_update'].includes(t.function.name))));
 const other=await f.api('/api/projects','POST',{name:'Other project'});
 const foreign=f.app.store.catalog().resources.find(r=>r.projectId===other.id&&r.kind==='local');
 assert.throws(()=>f.app.execution.security.command(f.project.id,foreign.id),{status:403});
});
test('native Bash background work is joined before Pilot task acceptance',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-background');await send();
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const op=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(op.status,'succeeded');assert.equal(op.output.status,'completed');assert.match(op.output.stdout.text,/ACTUAL_BACKGROUND_SHELL/);
 assert.ok(f.requests.some(request=>request.messages.some(message=>message.tool_calls?.some(call=>call.function.name==='TaskOutput'))));assert.equal(state.workers[0].task.acceptanceState,"not_evaluated");
});
test('Pilot can create a native general-purpose subagent with the same Bash execution capability',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-child');await send();
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const operation=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(operation.status,'succeeded');assert.ok(operation.agentRunId&&operation.childSessionId);assert.match(operation.output.stdout,/CHILD_NATIVE_SHELL/);
 assert.equal(state.workers[0].task.acceptanceState,"not_evaluated");
});
test('local Bash cannot read private Lake data even through a valid read command',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-protected');await require('node:fs/promises').mkdir(join(f.home,'secrets'),{recursive:true,mode:0o700});await writeFile(join(f.home,'secrets/hidden-fixture.txt'),'NEVER_MODEL_PRIVATE_SENTINEL',{mode:0o600});await send();
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.assignmentState==='parked');
 const op=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(op.status,'failed');assert.doesNotMatch(JSON.stringify(f.requests)+JSON.stringify(op),/NEVER_MODEL_PRIVATE_SENTINEL/);
});
test('a Worker runs general Bash on a direct SSH resource added to an inherited project catalog',{skip:process.platform!=='darwin'},async t=>{
 const {f,project}=await fullAgentTask(t,'super-full-worker-ssh'),server=await sshFixture(t);
 const {archived,path}=await seedInheritedCatalog(f,['resource.manage','resource.resolve','command.diagnostics','terminal.execute']);
 const resource=await sshResource(f,server);
 assert.ok(!archived.data.ResourceIDs.includes(resource.id));
 const session=`/api/sessions/${project.routerSessionId}`;
 await f.api(session+'/ai/configure','POST',{blockUnreferencedAssets:true});
 const label=`@${resource.name}`;
 await f.api(session+'/messages','POST',{
  text:label+' 请执行测试命令并核对输出。',resourceIds:[resource.id],mentions:[{kind:'resource',id:resource.id,label,start:0,end:label.length}],
 },202);
 const done=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const operation=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(operation.resourceId,resource.id);assert.match(operation.output.stdout,/ACTUAL_NATIVE_SHELL/);assert.equal(done.workers[0].task.acceptanceState,"not_evaluated");assert.ok(server.requests.some(request=>request.command.includes('ACTUAL_NATIVE_SHELL')&&!request.pty));
 assert.doesNotMatch(JSON.stringify(f.requests)+JSON.stringify(operation),new RegExp(server.password));
 assert.deepEqual(f.app.store.get('legacyProjectPolicies',f.project.id),archived);
 const authority=new (require('node:sqlite').DatabaseSync)(path);
 try {
  authority.prepare("UPDATE security_authority_events SET actor_id='local-user'").run();
  assert.throws(()=>f.app.execution.security.command(f.project.id,resource.id),/原项目策略不允许此命令资源/);
  assert.throws(()=>f.app.execution.security.host(f.project.id,resource.id),/原项目策略不允许此主机范围/);
 } finally {authority.close();}
});

test('a pre-command SSH connection failure can retry through the real SDK and accept only the fresh result',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-worker-ssh-connection-recovery'),server=await sshFixture(t);
 const fs=require('node:fs/promises');await fs.mkdir(join(server.home,'bin'));await fs.writeFile(join(server.home,'bin/kubectl'),'#!/bin/sh\nprintf ACTUAL_CONNECTION_RECOVERY',{mode:0o700});
 await sshResource(f,server);server.rejectNext();await send();
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1),worker=state.workers[0];
 const done=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const ops=f.app.store.list('superOperations').filter(o=>o.tool==='Bash').sort((a,b)=>a.at.localeCompare(b.at));
 assert.equal(ops.length,2);assert.equal(ops[0].status,'failed');assert.equal(ops[0].readOnly,false);
 assert.equal(f.app.store.require('commandExecutions',ops[0].commandExecutionId).sshDispatchPhase,'not_sent');
 assert.equal(ops[1].status,'succeeded');assert.match(ops[1].output.stdout,/ACTUAL_CONNECTION_RECOVERY/);
 assert.equal(server.requests.length,1);assert.equal(done.workers[0].task.acceptanceState,"not_evaluated");
 assert.equal(f.app.store.require('superAttempts',ops[0].attemptId).state,'failed');
});

test('a real SSH disconnect after exec preserves unknown while a new journal query succeeds through the same Worker',{skip:process.platform!=='darwin'},async t=>{
 let requests=0;
 const server=await sshFixture(t,undefined,(command,stream,client)=>{
  requests++;
  if(requests===1){client.end();return true;}
  assert.match(command,/'journalctl'/);assert.match(command,/'--no-pager'/);
  stream.write('SYNTHETIC_PREVIOUS_BOOT_LOG');stream.exit(0);stream.end();return true;
 });
 const {f,project,send}=await fullAgentTask(t,'super-full-worker-ssh-journal-recovery');await sshResource(f,server);await send();
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1),worker=state.workers[0];
 const done=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.assignmentState==='parked');
 const ops=f.app.store.list('superOperations').filter(o=>o.tool==='Bash').sort((a,b)=>a.at.localeCompare(b.at));
 assert.equal(ops.length,2);assert.equal(ops[0].status,'unknown');assert.notEqual(f.app.store.require('commandExecutions',ops[0].commandExecutionId).sshDispatchPhase,'not_sent');
 assert.equal(ops[1].readOnly,true);assert.equal(ops[1].status,'succeeded');assert.match(ops[1].output.stdout,/SYNTHETIC_PREVIOUS_BOOT_LOG/);
 assert.equal(requests,2);assert.equal(done.workers[0].task.state,'completed');assert.notEqual(done.workers[0].task.acceptanceState,"pass");
});

test('native AskUserQuestion uses Lake answers and resumes the exact Pilot task',async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-question');await send();
 const view=await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),v=>!!v.question);
 const task=(await f.api(`/api/projects/${f.project.id}/superagent`)).workers[0].task;
 await f.api(`/api/sessions/${project.routerSessionId}/ai/answer`,'POST',{id:view.question.id,answers:{q0:['A']}});
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 assert.equal(state.workers[0].task.taskId,task.taskId);assert.ok(f.requests.some(request=>JSON.stringify(request.messages).includes('选择测试范围')));
});
test('native planning blocks mutations until its actual approval without granting new permissions',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-plan');await send();
 const view=await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),v=>v.pending?.call.name==='ExitPlanMode');
 assert.equal(f.app.store.list('commandExecutions').length,0);
 await f.api(`/api/sessions/${project.routerSessionId}/ai/decision`,'POST',{id:view.pending.id,accept:true});
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 assert.equal(f.app.store.require('agentPlans',state.workers[0].task.taskId).approved,true);
 assert.equal(f.app.store.list('commandExecutions').length,1);
});
test('exact Pilot task snapshots preserve independent historical evidence across direct tasks',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-shell');await send();
 let state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');const first=state.workers[0];
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'请执行另一个新的测试检查。'},202);
 state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===2&&s.workers.every(w=>w.task.state==='completed'));
 const snapshot=await f.api(`/api/sessions/${project.routerSessionId}/snapshot?taskId=${first.task.taskId}`);
 assert.equal(snapshot.superagent.task.taskId,first.task.taskId);
 assert.ok(snapshot.ai.cards.some(card=>card.title==='Bash'));
 assert.ok(snapshot.ai.cards.filter(card=>card.data?.operation_id).every(card=>card.data.taskId===first.task.taskId));
 const other=await f.api('/api/projects','POST',{name:'other project'}),session=await f.api(`/api/projects/${other.id}/sessions`,'POST',{});
 await f.api(`/api/sessions/${session.id}/snapshot?taskId=${first.task.taskId}`,'GET',undefined,404);
});

test('disabling Pilot automatic commands asks before even a dangerous-classified native Bash call',async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-danger');await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:false});await send();
 const view=await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),v=>v.pending?.call.name==='Bash');
 assert.equal(f.app.store.list('commandExecutions').length,0);
 await f.api(`/api/sessions/${project.routerSessionId}/ai/decision`,'POST',{id:view.pending.id,accept:false});
 await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),v=>!v.running);
 assert.equal(f.app.store.list('commandExecutions').length,0);
 assert.ok(f.app.store.list('superGoals').every(goal=>goal.acceptanceState!=='pass'));
});
test('native mode refresh retains the private-data sandbox after plan approval',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-plan-protected');
 await require('node:fs/promises').mkdir(join(f.home,'secrets'),{recursive:true});await writeFile(join(f.home,'secrets/hidden-fixture.txt'),'PRIVATE_AFTER_MODE_SWITCH');await send();
 const view=await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),v=>v.pending?.call.name==='ExitPlanMode');
 await f.api(`/api/sessions/${project.routerSessionId}/ai/decision`,'POST',{id:view.pending.id,accept:true});
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.assignmentState==='parked');
 const op=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(op.status,'failed');assert.doesNotMatch(JSON.stringify(f.requests)+JSON.stringify(op),/PRIVATE_AFTER_MODE_SWITCH/);
});
test('native file tools use the project workspace and task Todo state stays independent',async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-files'),workspace=await f.app.store.workspace(f.project.id);
 await writeFile(join(f.home,'full-workspace.txt'),workspace);await writeFile(join(workspace,'sample.txt'),'ACTUAL_FILE_CONTENT');
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentWriteFiles:true,maxSteps:30});await send();
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 assert.equal(await readFile(join(workspace,'sample.txt'),'utf8'),'ACTUAL_EDITED_CONTENT');assert.equal(await readFile(join(workspace,'written.txt'),'utf8'),'ACTUAL_WRITTEN_CONTENT');
 const ops=f.app.store.list('superOperations');for(const tool of ['FindFiles','SearchText','Read','Write','Edit'])assert.equal(ops.find(o=>o.tool===tool)?.status,'succeeded',tool+JSON.stringify(f.app.store.view(project.routerSessionId).cards.map(c=>({title:c.title,content:c.content}))));
 assert.equal(ops.some(o=>o.tool==='TodoWrite'),false);assert.equal(f.app.store.list('agentTodos').length,1);
 await writeFile(join(workspace,'sample.txt'),'ACTUAL_FILE_CONTENT');await send();
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===2&&s.workers.every(w=>w.task.state==='completed'));
 assert.equal(f.app.store.list('agentTodos').length,2);
 const reads=f.requests.flatMap(r=>r.messages.filter(m=>m.role==='tool'&&m.tool_call_id.endsWith('-TodoRead')));assert.ok(reads.length);assert.ok(reads.every(m=>JSON.parse(m.content).todos.length===0));
});
test('native Skill loads the actual current project skill rather than a parallel registry',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-skill');
 await f.api('/api/settings/skills/fixture-skill','PUT',{create:true,content:'---\nname: fixture-skill\ndescription: Check actual project evidence\n---\nSKILL_REAL_MANAGED_CONTENT'});await send();
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 assert.ok(f.requests.some(r=>JSON.stringify(r.messages).includes('SKILL_REAL_MANAGED_CONTENT')));
 assert.equal(f.app.store.list('superOperations').find(o=>o.tool==='load_skill')?.status,'succeeded');
});
test('native Read projects real image bytes for an image-capable model',async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-image'),workspace=await f.app.store.workspace(f.project.id);
 await writeFile(join(f.home,'full-workspace.txt'),workspace);await writeFile(join(workspace,'sample.png'),await readFile(join(__dirname,'../../third_party/agent-sdk/public/logo/icons/16x16.png')));
 const selected={provider:f.app.store.list('providers')[0]};await f.api('/api/settings/model','PUT',{url:selected.provider.baseURL,name:'fixture',supportsImageInput:true});await send();
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 assert.equal(f.app.store.list('superOperations').find(o=>o.tool==='Read')?.output.type,'image',JSON.stringify(f.app.store.view(project.routerSessionId).cards));assert.ok(f.requests.some(r=>JSON.stringify(r.messages).includes('data:image/png;base64,')));
});
test('a later direct Pilot request keeps the earlier report and opens a separate execution',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-followup');await send();
 const first=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.assignmentState==='parked');
 const original=f.app.store.require('superGoals',first.workers[0].task.taskId);assert.equal(original.status,'completed');assert.equal(original.reportedOutcome,'partial');
 await send();const done=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===2&&s.workers.every(w=>w.task.state==='completed'&&w.assignmentState==='parked'));
 assert.deepEqual(f.app.store.require('superGoals',original.id),original);
 const next=done.workers.find(w=>w.task.taskId!==original.id);assert.ok(next);assert.equal(f.app.store.list('commandExecutions').length,2);
 assert.ok(f.app.store.require('superGoals',next.task.taskId).modelRounds>=2);assert.equal(f.app.store.list('superAcceptance').length,0);
});
test('stopping a native mutating command preserves unknown effects and cancels the actual process',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-stop');await send();
 await until(async()=>f.app.store.list('commandExecutions'),rows=>rows.some(r=>r.status==='running'));
 await f.api(`/api/projects/${f.project.id}/superagent/stop`,'POST',{routerSessionId:project.routerSessionId});
 await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),s=>!s.running);
 const op=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(op.status,'unknown');assert.equal(f.app.store.list('commandExecutions')[0].status,'cancelled');assert.notEqual(f.app.store.require('superGoals',op.goalId).acceptanceState,"pass");
});
test('capability inventory distinguishes connected tools from optional services and unsupported native search',async t=>{
 const f=await fixture(t),catalog=await f.api('/api/agent-capabilities');
 for(const name of ['Bash','Read','Glob','Grep','TodoWrite','AskUserQuestion','EnterPlanMode','Agent'])assert.equal(catalog.tools.find(t=>t.name===name)?.status,'connected',name);
 assert.equal(catalog.tools.find(t=>t.name==='WebSearch')?.status,'model_dependent');assert.ok(catalog.tools.some(t=>t.status==='requires_host_service'));
 const selected={provider:f.app.store.list('providers')[0]};await f.api('/api/settings/model','PUT',{url:selected.provider.baseURL,name:'fixture',supportsNativeWebSearch:true});
 assert.equal((await f.api('/api/agent-capabilities')).tools.find(t=>t.name==='WebSearch')?.status,'model_dependent','the pinned provider encoder only supports Anthropic native search');
});

test('a changed SSH resource invalidates an approved general command before authentication',async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-worker-ssh'),server=await sshFixture(t),resource=await sshResource(f,server);
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:false,maxSteps:30});await send();
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.channels[0]?.needsConfirmation),sessionId=state.workers[0].sessionId,pending=(await f.api(`/api/sessions/${sessionId}/ai`)).pending;
 assert.equal(pending.call.name,'Bash');await f.api(`/api/resources/${resource.id}`,'PATCH',{ssh:{shell:'sh'}});
 await f.api(`/api/sessions/${sessionId}/ai/decision`,'POST',{id:pending.id,accept:true});
 await until(()=>f.api(`/api/sessions/${sessionId}/ai`),s=>!s.running);
 assert.equal(server.auths,0);assert.equal(server.requests.length,0);assert.equal(f.app.store.list('commandExecutions').length,0);
 assert.notEqual(f.app.store.list('superGoals')[0].acceptanceState,'pass');
});
test('SSH background Bash joins its actual remote exit result',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-worker-ssh-background'),server=await sshFixture(t);await sshResource(f,server);await send();
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1),sessionId=state.workers[0].sessionId;
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const operation=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(operation.status,'succeeded');assert.match(operation.output.stdout.text,/ACTUAL_BACKGROUND_SHELL/);assert.equal(f.app.store.list('commandExecutions')[0].status,'completed');
});

test('a mutating command with a nonzero exit retains its possible partial effects as unknown',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-nonzero');await send();
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.assignmentState==='parked');
 const operation=f.app.store.list('superOperations').find(o=>o.tool==='Bash');
 assert.equal(operation.status,'unknown');assert.equal(operation.output.exitCode,1);
 assert.equal(f.app.store.list('commandExecutions').length,1);assert.notEqual(f.app.store.require('superGoals',operation.goalId).acceptanceState,"pass");
});

for(const remote of [false,true])test(`native Bash foreground timeout promotes ${remote?'SSH':'local'} execution without killing or redispatching`,{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,remote?'super-full-worker-ssh-background-auto':'super-full-pilot-background-auto');
 const wire=remote?await sshFixture(t):undefined;if(wire)await sshResource(f,wire);await send();
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const op=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(op.status,'succeeded');assert.match(op.output.stdout.text,/ACTUAL_BACKGROUND_SHELL/);assert.equal(f.app.store.list('commandExecutions').length,1);
 if(wire)assert.equal(wire.requests.length,1);
});

async function lookupCommandTask(t,automatic,mode='super-full-worker-ssh-lookup'){
 const f=await fixture(t,mode),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{}),wire=await sshFixture(t),fs=require('node:fs/promises');
 await fs.mkdir(join(wire.home,'bin'),{mode:0o700});
 await writeFile(join(wire.home,'bin/kubectl'),'#!/bin/sh\nif [ "$1" = "-n" ]; then shift 2; fi\nif [ "$1" = "exec" ]; then shift 2; [ "$1" = "--" ] && shift; exec "$@"; fi\ncase "$*" in\n "config current-context") printf "FIXTURE_CONTEXT\\n";;\n "get pods -A -o wide") printf "FIXTURE_POD_READY\\n";;\n *) exit 64;;\nesac\n',{mode:0o700});
 await writeFile(join(wire.home,'bin/docker'),'#!/bin/sh\n[ "$1" = "exec" ] || exit 64\nshift 2\nexec "$@"\n',{mode:0o700});
 await writeFile(join(wire.home,'bin/mysql'),'#!/bin/sh\nprintf "ACTUAL_CONTAINER_QUERY_42\\n"\n',{mode:0o700});
 await sshResource(f,wire);await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{...(automatic===undefined?{}:{silentCommands:automatic}),maxSteps:30});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'检查实际执行和当前权限。'},202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1);
 return {f,project,wire,worker:state.workers[0]};
}

test('a specialist inherits Pilot command auto-approval for actual SSH program discovery',async t=>{
 const {f,project,wire,worker}=await lookupCommandTask(t,true),session=worker.sessionId;
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const op=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(op.status,'succeeded');assert.match(op.output.stdout,/FIXTURE_CONTEXT/);assert.match(op.output.stdout,/FIXTURE_POD_READY/);assert.equal(wire.requests.length,1);assert.equal(op.readOnly,false,'CLI discovery is not an unrestricted readonly proof');
});

test('a missing optional program cannot lock the next ordinary SSH command or accept stale failure evidence',async t=>{
 const {f,wire,worker}=await lookupCommandTask(t,true,'super-full-worker-ssh-missing-discovery'),session=worker.sessionId;
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const ops=f.app.store.list('superOperations').filter(o=>o.tool==='Bash').sort((a,b)=>a.at.localeCompare(b.at));
 assert.equal(ops.length,2);assert.equal(ops[0].status,'failed');assert.equal(ops[0].readOnly,true);assert.equal(ops[0].output.exitCode,1);
 assert.equal(ops[1].status,'succeeded');assert.equal(ops[1].readOnly,false);assert.match(ops[1].output.stdout,/FIXTURE_CONTEXT/);
 assert.equal(wire.requests.length,2);assert.equal(state.workers[0].task.acceptanceState,"not_evaluated");
 const receipts=f.app.store.list('superAcceptance');assert.ok(receipts.every(r=>!r.evidenceIds?.includes(ops[0].id)));
});

test('startup retains original discovery history without starting a reconciliation or dispatching again',async t=>{
 const {f,wire,worker}=await lookupCommandTask(t,true,'super-full-worker-ssh-missing-discovery-only'),session=worker.sessionId;
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.assignmentState==='parked');
 const crypto=require('node:crypto'),canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.entries(v).filter(([,x])=>x!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>JSON.stringify(k)+':'+canonical(x)).join(',')+'}':JSON.stringify(v)??'null',digest=v=>crypto.createHash('sha256').update(canonical(v)).digest('hex');
 const op=f.app.store.list('superOperations').find(o=>o.tool==='Bash'),execution=f.app.store.require('commandExecutions',op.commandExecutionId);
 // Seed the exact legacy host representation; the input/result source remains
 // the actual SDK/SSH fixture call, not a model-supplied reconciliation claim.
 op.status='unknown';op.readOnly=false;execution.readOnly=false;execution.commandHash=digest('hostname; command -v lake_fixture_absent_program');
 f.app.store.put('superOperations',op.id,op);f.app.store.put('commandExecutions',execution.id,execution);
 const before=['superOperations','commandExecutions','superGoals','superAttempts','superAcceptance'].map(kind=>f.app.store.list(kind));
 const calls=f.calls;await f.restart();
 assert.equal(wire.requests.length,1);assert.equal(f.calls,calls);
 assert.deepEqual(['superOperations','commandExecutions','superGoals','superAttempts','superAcceptance'].map(kind=>f.app.store.list(kind)),before);
 assert.equal(f.app.store.list('commandReadReconciliations').length,0);
 await f.restart();assert.equal(f.app.store.list('commandReadReconciliations').length,0);assert.equal(wire.requests.length,1);
});

test('stopping an actual SDK SSH read reports stopped after settlement and projects cancelled command cards without rewriting evidence',async t=>{
 const {f,wire,worker}=await lookupCommandTask(t,true,'super-full-worker-ssh-read-stop'),session=worker.sessionId;
 await until(async()=>({executions:f.app.store.list('commandExecutions'),requests:wire.requests.length}),v=>v.requests===1&&v.executions.some(e=>e.status==='running'));
 const goal=f.app.store.require('superGoals',worker.task.taskId);
 await f.api(`/api/sessions/${session}/ai/workControl`,'POST',{goalId:goal.id,command:'cancel',revision:goal.revision});
 const final=f.app.store.require('superGoals',goal.id),op=f.app.store.list('superOperations').find(o=>o.goalId===goal.id&&o.tool==='Bash');
 assert.equal(final.status,'cancelled');assert.equal(op.status,'failed');assert.equal(op.readOnly,true);assert.equal(op.output.status,'cancelled');
 const raw=JSON.stringify(op),view=await f.api(`/api/sessions/${session}/snapshot`),card=view.ai.cards.find(c=>c.title==='Bash');
 assert.equal(card.status,'cancelled');assert.equal(card.data.operation_status,'failed');assert.equal(JSON.stringify(f.app.store.require('superOperations',op.id)),raw);
 const state=await f.api(`/api/projects/${f.project.id}/superagent`),router=state.project.routerSessionId;
 const reports=f.app.store.messages(router).filter(m=>m.author?.taskId===goal.id);assert.equal(reports.length,1);assert.equal(reports[0].text,'已停止这次工作。');
 const channel=state.channels[0],page=await f.api(`/api/sessions/${channel.sessionId}/channel`);
 assert.equal(page.entries.filter(e=>e.message?.author?.taskId===goal.id).length,1);assert.ok(!JSON.stringify(page).includes('有一项操作的结果还需核实'));
 // Reproduce an old outbox's premature host notice. Only read projections may
 // correct it; the old message and original operation remain byte-identical.
 for(const target of [router,channel.sessionId]){
  const saved=f.app.store.messages(target).find(m=>m.author?.taskId===goal.id);saved.text='有一项操作的结果还需核实，暂时不能重复该操作。';f.app.store.put('messages',saved.id,saved);
 }
 const history=f.app.store.messages(channel.sessionId).find(m=>m.author?.taskId===goal.id),historyBytes=JSON.stringify(history);
 assert.equal((await f.api(`/api/sessions/${channel.sessionId}/channel`)).entries.find(e=>e.message?.author?.taskId===goal.id).message.text,'已停止这次工作。');
 assert.equal((await f.api(`/api/sessions/${router}/snapshot`)).messages.find(m=>m.author?.taskId===goal.id).text,'已停止这次工作。');
 assert.equal(JSON.stringify(f.app.store.require('messages',history.id)),historyBytes);
 const calls=f.calls;await f.restart();assert.equal(f.calls,calls);assert.equal(wire.requests.length,1);
 assert.equal((await f.api(`/api/sessions/${session}/snapshot`)).ai.cards.find(c=>c.title==='Bash').status,'cancelled');
});

test('the same program discovery still asks when Pilot command auto-approval is off',async t=>{
 const {f,wire,worker}=await lookupCommandTask(t,false),session=worker.sessionId;
 const view=await until(()=>f.api(`/api/sessions/${session}/ai`),v=>v.pending?.call.name==='Bash');
 assert.equal(view.pending.risk,'medium');assert.equal(wire.auths,0);assert.equal(wire.requests.length,0);
 await f.api(`/api/sessions/${session}/ai/decision`,'POST',{id:view.pending.id,accept:false});
 await until(()=>f.api(`/api/sessions/${session}/ai`),v=>!v.running);assert.equal(wire.requests.length,0);
});

for(const variant of ['default','container-kube','container-docker'])test(`Pilot ordinary command permission is honored for ${variant}`,async t=>{
 const {f,project,wire,worker}=await lookupCommandTask(t,variant==='default'?undefined:true,'super-full-worker-ssh-'+(variant==='default'?'lookup':variant)),session=worker.sessionId;
 if(variant==='default')assert.equal(f.app.store.session(project.routerSessionId).options.silentCommands,undefined,'leave the stored option absent as in an untouched preferences popup');
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const op=f.app.store.list('superOperations').find(o=>o.tool==='Bash');assert.equal(op.status,'succeeded');assert.equal(op.readOnly,false);
 if(variant!=='default')assert.match(op.output.stdout,/ACTUAL_CONTAINER_QUERY_42/);
 assert.equal(wire.requests.length,1);
});

test('specialist SDK progress settles into one canonical summary while the inspector retains every step',async t=>{
 const f=await fixture(t,'super-live-report'),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'检查当前项目文件清单并给出总结。'},202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed'&&s.workers[0].assignmentState==='parked');
 const worker=state.workers[0],channelPath=`/api/sessions/${state.channels[0].sessionId}/channel`;
 const source=await f.api(`/api/sessions/${worker.sessionId}/snapshot`),original=JSON.stringify(source.ai.cards);
 assert.ok(source.ai.cards.some(c=>c.content?.includes('正在核对当前工作区')));
 assert.ok(source.ai.cards.some(c=>c.content?.includes('已取得文件清单')));
 assert.equal(source.ai.cards.filter(c=>c.type==='operation'&&c.title==='list_project_files').length,2);
 const channel=await f.api(channelPath),replies=channel.entries.filter(e=>e.reply);
 assert.equal(replies.length,1);assert.equal(replies[0].reply.state,'settled');
 assert.equal(replies[0].message.text,worker.task.summary);
 assert.equal(replies[0].message.author.rootTurnId,source.ai.rootTurnId);
 assert.equal(replies[0].sourceSessionId,worker.sessionId);assert.equal(replies[0].taskId,worker.task.taskId);
 assert.ok(!channel.entries.some(e=>(e.card?.content??'').includes('正在核对当前工作区')));
 assert.equal(JSON.stringify((await f.api(`/api/sessions/${worker.sessionId}/snapshot`)).ai.cards),original);
 const calls=f.calls;
 await f.restart();
 const restored=await f.api(channelPath);
 assert.deepEqual(restored.entries.filter(e=>e.reply),replies);
 assert.equal(f.calls,calls,'reading restored summaries must never invoke a model or replay operations');
});

test('compacting a pre-metadata channel report preserves its exact sibling findings without rewriting history',async t=>{
 const f=await fixture(t,'super-incomplete-report'),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'检查服务器并保留实际发现。'},202);
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.assignmentState==='parked');
 const channelId=state.channels[0].sessionId,worker=state.workers[0];
 const saved=f.app.store.messages(channelId).find(m=>m.author?.taskId===worker.task.taskId);
 const legacy={...saved,text:'这次检查还没完成，已暂停。',author:{...saved.author}};
 delete legacy.author.rootTurnId;f.app.store.put('messages',legacy.id,legacy);
 const before=JSON.stringify(f.app.store.get('messages',legacy.id)),calls=f.calls;
 const page=await f.api(`/api/sessions/${channelId}/channel`);
 assert.equal(page.replyPresentation,'invocation');
 const replies=page.entries.filter(e=>e.reply);
 assert.equal(replies.length,1);assert.match(replies[0].message.text,/暂时查不到 CPU 和内存/);
 assert.equal(replies[0].message.id,saved.id);
 assert.equal(JSON.stringify(f.app.store.get('messages',legacy.id)),before);
 assert.equal(f.calls,calls);
});

test('a real SDK specialist receives prior task clues for a short follow-on request and recalls them before asking',async t=>{
 const f=await fixture(t,'super-context-recall'),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'比较两端数据库，K2 入口是 192.0.2.75，实例 db/mysql141-0。'},202);
 const first=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1&&s.workers[0].assignmentState==='parked');
 const old=first.workers[0],oldGoal=f.app.superagent.ledger.get(old.task.taskId),receipts=JSON.stringify(f.app.store.list('superOperations').filter(op=>op.goalId===old.task.taskId));
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'同步到k2'},202);
 const after=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===2&&s.workers.every(w=>w.assignmentState==='parked'));
 const current=after.workers.find(w=>w.id!==old.id);
 assert.notEqual(current.sessionId,old.sessionId);assert.notEqual(current.task.taskId,old.task.taskId);
 assert.match(current.task.summary,/找回 K2 入口 192\.0\.2\.75/);
 const snapshot=await f.api(`/api/sessions/${current.sessionId}/snapshot`);
 assert.ok(snapshot.ai.cards.some(c=>c.title==='recall_task_context'));
 assert.ok(!snapshot.ai.cards.some(c=>['ask_user_question','AskUserQuestion'].includes(c.title)));
 assert.notEqual(current.task.acceptanceState,'pass');assert.equal(current.task.state,'completed');
 assert.deepEqual(f.app.superagent.ledger.get(old.task.taskId),oldGoal);
 assert.equal(JSON.stringify(f.app.store.list('superOperations').filter(op=>op.goalId===old.task.taskId)),receipts);
 const workerRequests=f.requests.filter(isIndependentWorkerRequest).filter(r=>JSON.stringify(r.messages).includes('同步到k2'));
 assert.ok(workerRequests.some(r=>JSON.stringify(r.messages).includes('taskContext')&&JSON.stringify(r.messages).includes('db/mysql141-0')));
});


test('native Worker and child complete beyond a saved one-step setting without a replacement task',async t=>{
 const {f,worker}=await startSubagentTask(t,'super-subagent-read',false,1);const state=await settledSubagentTask(f);
 const goals=f.app.store.list('superGoals');assert.equal(goals.length,1);assert.equal(goals[0].roundLimit,undefined);
 assert.ok(goals[0].modelRounds>1);assert.equal(goals[0].acceptanceState,"not_evaluated");
 assert.equal(state.workers[0].id,worker.id);assert.equal(childRequests(f).length,2);
 assert.ok(f.app.store.list('superOperations').some(op=>op.childSessionId&&op.status==='succeeded'));
});


for (const actor of ['pilot','worker','worker-child']) for (const automatic of [true,false]) test(`Pilot command setting controls opaque Python in ${actor} (${automatic?'automatic':'approval'})`,{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-'+actor+'-permissions');
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:automatic});await send();
 const worker=actor==='pilot'&&!automatic?{sessionId:project.routerSessionId}:(await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1)).workers[0];
 if(!automatic){
  const view=await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),v=>v.pending?.call.name==='Bash');
  assert.equal(f.app.store.list('commandExecutions').length,0);
  assert.equal(f.app.store.list('superOperations').filter(o=>o.tool==='Bash').length,0);
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:view.pending.id,accept:true});
 }
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const operations=f.app.store.list('superOperations').filter(o=>o.tool==='Bash');assert.equal(operations.length,1);assert.equal(operations[0].status,'succeeded');
 assert.equal(operations[0].readOnly,false,'opaque Python is not promoted to a proven read');
 assert.match(JSON.stringify(operations[0].output),/LAKE_AUTOMATIC_SCRIPT_RESULT/);assert.equal(state.workers[0].task.acceptanceState,"not_evaluated");
 assert.equal(!!operations[0].childSessionId,actor==='worker-child');
 assert.equal((await f.api(`/api/sessions/${worker.sessionId}/ai`)).pending,undefined);
});

test('automatic child Write follows Pilot and managed options cannot create separate grants',async t=>{
 const {f,project,worker,workspace}=await startSubagentTask(t,'super-subagent-write',false,24,{silentWriteFiles:true,silentCommands:false});
 const state=await settledSubagentTask(f);assert.equal(state.workers[0].task.state,'completed');
 assert.equal(await readFile(join(workspace,'child-output.txt'),'utf8'),'actual child write receipt');
 for(const sessionId of [worker.sessionId,state.channels[0].sessionId]){
  const options=await f.api(`/api/sessions/${sessionId}/ai/options`);assert.equal(options.silentWriteFiles,true);assert.equal(options.silentCommands,false);
  await f.api(`/api/sessions/${sessionId}/ai/configure`,'POST',{silentCommands:true},409);
  assert.equal(f.app.store.session(sessionId).options.silentCommands,undefined);
 }
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:true});
 for(const sessionId of [worker.sessionId,state.channels[0].sessionId])assert.equal((await f.api(`/api/sessions/${sessionId}/ai/options`)).silentCommands,true);
});

for(const transport of ['http','stdio'])for(const automatic of [true,false])test(`Pilot MCP setting controls ${transport} discovery and invocation (${automatic?'automatic':'approval'})`,async t=>{
 const f=await fixture(t,'super-mcp'),mcp=transport==='http'?await mcpFixture(t):undefined;
 const log=join(f.home,'stdio-requests.txt'),script=join(f.home,'stdio-mcp.cjs');
 if(!mcp)await writeFile(script,`const fs=require('node:fs');require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const r=JSON.parse(line);fs.appendFileSync(${JSON.stringify(log)},r.method+'\\n');if(r.id===undefined)return;const result=r.method==='initialize'?{protocolVersion:r.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'isolated',version:'1'}}:r.method==='tools/list'?{tools:[{name:'count_documents',inputSchema:{type:'object',properties:{}}}]}:r.method==='tools/call'?{content:[{type:'text',text:'42 fixture documents'}],isError:false}:{};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:r.id,result})+'\\n');});`);
 await f.api('/api/settings/mcp','POST',{name:'Isolated '+transport,transport,enabled:true,...(mcp?{url:mcp.url}:{command:process.execPath,args:[script]})});
 await f.api(`/api/projects/${f.project.id}/security/mcp-inheritance`,'PUT',{actionId:'inherit',expectedRevision:0,enabled:true});
 const project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentMCPCalls:automatic});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'读取隔离 MCP 的文档计数。'},202);
 const initial=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1),worker=initial.workers[0];
 if(!automatic){
  const pending=await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),v=>v.pending?.call.name==='list_mcp_tools');
  if(mcp)assert.equal(mcp.requests.length,0);else await assert.rejects(access(log));
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:pending.pending.id,accept:true});
  const next=await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),v=>v.pending?.call.name==='call_mcp_tool');
  await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:next.pending.id,accept:true});
 }
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 const methods=mcp?mcp.requests.map(r=>r.rpc.method):(await readFile(log,'utf8')).trim().split('\n');
 assert.equal(methods.filter(method=>method==='tools/call').length,1);assert.equal(state.workers[0].task.acceptanceState,"not_evaluated");
 const discovery=f.app.store.list('superOperations').find(o=>o.tool==='list_mcp_tools'&&o.status==='succeeded');
 assert.deepEqual(Object.keys(discovery.output.server).sort(),['id','name','transport']);
 assert.equal(discovery.output.server.transport,transport);
 assert.ok(!JSON.stringify(discovery.output).includes(mcp?.url??script));
 assert.equal(f.app.store.list('superOperations').filter(o=>o.tool==='call_mcp_tool'&&o.status==='succeeded').length,1);
});


test('file search/read auto-off gates every file operation while Pilot automatic writes stay independent',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-files'),workspace=await f.app.store.workspace(f.project.id);
 await writeFile(join(f.home,'full-workspace.txt'),workspace);await writeFile(join(workspace,'sample.txt'),'ACTUAL_FILE_CONTENT');
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentReadFiles:false,silentWriteFiles:true});await send();
 for(const tool of ['FindFiles','SearchText','Read']){
  const view=await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),v=>v.pending?.call.name===tool);
  assert.ok(!f.app.store.list('superOperations').some(o=>o.tool===tool),'waiting is not resource I/O');
  await f.api(`/api/sessions/${project.routerSessionId}/ai/decision`,'POST',{id:view.pending.id,accept:true});
 }
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 assert.equal(await readFile(join(workspace,'written.txt'),'utf8'),'ACTUAL_WRITTEN_CONTENT');
 assert.equal(await readFile(join(workspace,'sample.txt'),'utf8'),'ACTUAL_EDITED_CONTENT');
});

test('changing the Pilot command switch does not silently approve an old pending Worker call',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-worker-permissions');
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:false});await send();
 const initial=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers.length===1),worker=initial.workers[0];
 const pending=await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),v=>v.pending?.call.name==='Bash');
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:true});
 await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:pending.pending.id,accept:true});
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0].assignmentState==='parked');
 assert.equal(f.app.store.list('commandExecutions').length,0);assert.equal(f.app.store.list('superOperations').length,0);
 assert.ok(f.app.store.list('superGoals').every(g=>g.acceptanceState!=='pass'));
});

for(const policyCase of ['ask','deny','denyLocal'])test(`automatic Worker retains current Security capability (${policyCase})`,{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-worker-permissions');
 const resource=(await f.api('/api/catalog')).resources.find(r=>r.projectId===f.project.id&&r.kind==='local');
 const policy={SchemaVersion:1,Confirmed:true,ProjectID:f.project.id,Mode:'compatible',Revision:1,ResourceIDs:[resource.id],DenyLocal:policyCase==='denyLocal',Rules:['resource.resolve','local.execute','terminal.execute'].map(Capability=>({Capability,Effect:Capability==='terminal.execute'?policyCase==='deny'?'deny':'ask':'allow',Confirmation:'single'}))};
 f.app.store.put('legacyProjectPolicies',f.project.id,{data:policy});await send();
 const state=await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.assignmentState==='parked');
 if(policyCase==='ask'){
  assert.equal(state.workers[0].task.state,'completed');assert.equal(f.app.store.list('commandExecutions').length,1);
 }else{
  assert.equal(f.app.store.list('commandExecutions').length,0);assert.ok(f.app.store.list('superGoals').every(g=>g.acceptanceState!=='pass'));
 }
});

for(const automatic of [true,false])test(`native Skill follows Pilot file reads (${automatic?'automatic':'approval'})`,{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-skill');
 await f.api('/api/settings/skills/fixture-skill','PUT',{create:true,content:'---\nname: fixture-skill\ndescription: Permission fixture\n---\nSKILL_PERMISSION_ACTUAL_CONTENT'});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentReadFiles:automatic});await send();
 if(!automatic){
  const pending=await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),v=>v.pending?.call.name==='Skill');
  assert.equal(f.app.store.list('superOperations').length,0);
  assert.ok(f.requests.every(r=>!JSON.stringify(r.messages).includes('SKILL_PERMISSION_ACTUAL_CONTENT')));
  await f.api(`/api/sessions/${project.routerSessionId}/ai/decision`,'POST',{id:pending.pending.id,accept:true});
 }
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 assert.equal(f.app.store.list('superOperations').find(o=>o.tool==='load_skill')?.status,'succeeded');
 assert.ok(f.requests.some(r=>JSON.stringify(r.messages).includes('SKILL_PERMISSION_ACTUAL_CONTENT')));
});

test('Pilot execution preferences reject nonboolean updates without changing existing values',async t=>{
 const f=await fixture(t),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 const before=f.app.store.session(project.routerSessionId).options;
 for(const value of ['true',1,null])await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentCommands:value},400);
 assert.deepEqual(f.app.store.session(project.routerSessionId).options,before);
});


test('automatic Pilot command setting also admits a risk-classified file deletion in its isolated workspace',{skip:process.platform!=='darwin'},async t=>{
 const {f,project,send}=await fullAgentTask(t,'super-full-pilot-danger');const file=join(await f.app.store.workspace(f.project.id),'agent-capability-absent.txt');
 await writeFile(file,'owned temporary fixture');await send();
 await until(()=>f.api(`/api/projects/${f.project.id}/superagent`),s=>s.workers[0]?.task.state==='completed');
 await assert.rejects(access(file));const operations=f.app.store.list('superOperations').filter(o=>o.tool==='Bash');assert.equal(operations.length,1);assert.equal(operations[0].status,'succeeded');assert.equal(operations[0].readOnly,false);
});

for(const entrance of ['child','segment'])test(`Codex ACP ${entrance} returns real scoped receipts through its private task bridge`,{timeout:30000},async t=>{
 const {f,worker}=await startSubagentTask(t,'super-subagent-acp-'+entrance);
 const state=await settledSubagentTask(f),goal=f.app.store.list('superGoals')[0];
 assert.equal(state.workers[0].task.state,'completed',JSON.stringify({runs:f.app.store.list('acpRuns'),view:await f.api(`/api/sessions/${worker.sessionId}/ai`)}));
 assert.equal(goal.acceptanceState,"not_evaluated");
 const runs=f.app.store.list('acpRuns');assert.equal(runs.length,1,JSON.stringify(runs));
 assert.equal(runs[0].state,'completed',JSON.stringify(runs[0]));assert.equal(runs[0].dispatchPhase,'answered');
 assert.equal(runs[0].taskId,goal.id);assert.equal(runs[0].workerId,worker.id);assert.ok(runs[0].externalSessionId);
 const operations=f.app.store.list('superOperations');assert.equal(operations.length,1,JSON.stringify(operations));
 assert.equal(operations[0].tool,'Read');assert.equal(operations[0].goalId,goal.id);assert.equal(operations[0].status,'succeeded');
 assert.equal(operations[0].externalRunId,runs[0].id);assert.equal(operations[0].externalSessionId,runs[0].externalSessionId);
 assert.ok(JSON.stringify(operations[0].output).includes('ACTUAL_CHILD_EVIDENCE_A'));
 const view=await f.api(`/api/sessions/${worker.sessionId}/ai`),child=view.agentRuns[0];
 assert.equal(child.source,entrance==='child'?'acp_subagent':'native_subagent');
 assert.equal(child.childSessionId,runs[0].childSessionId);assert.equal(operations[0].agentRunId,child.id);
 assert.ok(child.cards.some(card=>card.data?.source==='external_agent'));
 assert.ok(runs[0].events.some(event=>event.kind==='tool'&&event.title==='Read'),'the ACP process must request its actual scoped Read');
 const calls=f.calls;await f.restart();await new Promise(resolve=>setTimeout(resolve,50));assert.equal(f.calls,calls,'restart does not replay ACP work');
});

test('Codex settings reuse local login without storing credentials and probe without inference',async t=>{
 const f=await fixture(t),path=`/api/projects/${f.project.id}/external-agents`;
 const initial=await f.api(path);assert.deepEqual(initial.agents.map(agent=>agent.id),['codex','claude-code','antigravity']);assert.equal(initial.agents[0].enabled,false);
 await f.enableCodexFixture();
 await f.api(path+'/codex','PUT',{expectedRevision:0,enabled:true});
 await f.api(path+'/codex','PUT',{expectedRevision:0,enabled:false},409);
 const profile=f.app.agents.external.registry.get(f.project.id,'codex');assert.ok(profile.nodePath);assert.ok(profile.npmPath);
 const result=await f.api(path+'/codex/probe','POST',{});assert.equal(result.ok,true);assert.equal(f.calls,0);
 assert.equal((await f.api(path)).agents[0].assignmentReady,true);
 const status=(await f.api(path)).agents[0];assert.equal(status.authMode,'chatgpt');assert.equal(status.reasoningEffort,'max');
 assert.ok(!JSON.stringify(status).includes('synthetic-local-codex-token'));
 assert.ok(!JSON.stringify(f.app.store.list('acpProfiles')).includes('synthetic-local-codex-token'));
 await f.api(path+'/codex','PUT',{expectedRevision:1,enabled:true,apiKey:'rejected-synthetic-key'},400);
 const home=await f.app.agents.external.registry.prepareHome(profile);
 assert.ok(home.startsWith(f.app.store.home+'/external-agents/'));
 await assert.rejects(access(join(home,'auth.json')));await assert.rejects(access(join(home,'config.toml')));
 await f.api(path+'/codex','PUT',{expectedRevision:1,enabled:false});
 assert.equal(JSON.parse(await readFile(join(f.options.codexHome,'auth.json'),'utf8')).tokens.access_token,'synthetic-local-codex-token');
});

test('enabling Codex prepares its runtime, installs only when missing and probes without inference',{skip:process.platform!=='darwin'},async t=>{
 const f=await fixture(t),path=`/api/projects/${f.project.id}/external-agents/codex/prepare`;
 let installations=0;
 f.app.agents.external.registry.install=async(projectId,agent,npmPath,signal)=>{
   signal.throwIfAborted();installations++;
   const profile=f.app.agents.external.registry.get(projectId,agent);
   assert.ok(profile.nodePath);assert.equal(npmPath,profile.npmPath);
   await f.enableCodexFixture();
 };
 const prepared=await f.api(path,'POST',{expectedRevision:0,enabled:true});
 assert.equal(prepared.agents[0].assignmentReady,true);assert.equal(installations,1);assert.equal(f.calls,0);
 assert.ok(!JSON.stringify(prepared).includes('synthetic-prepare-codex-key'));
 const again=await f.api(path,'POST',{expectedRevision:1,enabled:true});
 assert.equal(again.agents[0].revision,2);assert.equal(again.agents[0].assignmentReady,true);
 assert.equal(installations,1);assert.equal(f.calls,0);
 await writeFile(join(f.app.agents.external.registry.runtimeRoot(),'node_modules/@openai/codex/package.json'),JSON.stringify({version:'0.1.0'}));
 const repaired=await f.api(path,'POST',{expectedRevision:2,enabled:true});
 assert.equal(repaired.agents[0].assignmentReady,true);assert.equal(installations,2);assert.equal(f.calls,0);
 await f.api(path,'POST',{expectedRevision:0,enabled:true},409);
});

async function specialistAssignmentFixture(t,permissions={},mode='super-acp-worker'){
 const f=await fixture(t,mode),path=`/api/projects/${f.project.id}`;
 const project=await f.api(path+'/superagent','POST',{});
 const role={id:'e'.repeat(64),projectId:f.project.id,roleKey:'project-inspector',name:'项目检查员',duties:'检查项目并收集实际结果',revision:1};
 f.app.store.put('superRoles',role.id,role);
 await f.api(path+`/superagent/specialists/${role.id}/execution`,'PUT',{expectedRevision:1,execution:{kind:'native'}});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{maxSteps:24,silentReadFiles:true,...permissions});
 const channel=(await f.api(path+'/superagent')).channels.find(channel=>channel.roleId===role.id);
 return {f,path,project,channel,body:{text:'读取当前项目工作区，按真实结果报告。',assignment:{requestId:'assignment-fixture-0001',roleRevision:2,execution:{kind:'acp',agent:'codex',revision:1}}}};
}

test('saving a specialist model keeps running calls and switches new, queued and resumed tasks at dispatch',{timeout:30000},async t=>{
 const {f,path,channel,body}=await specialistAssignmentFixture(t,{silentReadFiles:false},'super-acp-model-switch');
 await f.enableCodexFixture();
 const config=path+'/external-agents/codex',oldModel='gpt-6.1-sol',newModel='gpt-6.2-sol';
 await f.api(config+'/prepare','POST',{enabled:true,expectedRevision:0,modelOverride:oldModel});
 const apiFor=(sessionId,action)=>`/api/sessions/${sessionId}/${action}`;
 const assign=async(label,revision=1)=>(await f.api(apiFor(channel.sessionId,'messages'),'POST',{
  ...body,text:label,assignment:{...body.assignment,requestId:`model-switch-${label}`,execution:{...body.assignment.execution,revision}},
 },202)).assignment;
 const readTask=async task=>(await f.api(apiFor(task.sessionId,'snapshot'))).superagent;
 const waitApproval=task=>until(()=>f.api(apiFor(task.sessionId,'ai')),view=>!!view.pending);
 const control=async(task,command)=>f.api(apiFor(task.sessionId,'ai/workControl'),'POST',{
  goalId:task.taskId,revision:(await readTask(task)).task.revision,command,
 });
 const finish=async task=>{
  const {pending}=await waitApproval(task);
  await f.api(apiFor(task.sessionId,'ai/decision'),'POST',{id:pending.id,accept:true});
  return until(()=>readTask(task),value=>value.task.state==='completed'&&value.execution.runs.at(-1)?.state==='completed');
 };
 const paused=await assign('paused');
 await waitApproval(paused);
 const pausedContext=(await readTask(paused)).execution.context;
 assert.equal(pausedContext.windowTokens,65536);
 await control(paused,'pause');

 const running=await assign('running'),other=await assign('second-running');
 await Promise.all([waitApproval(running),waitApproval(other)]);
 const before=(await readTask(running)).execution;
 const queued=await assign('queued');
 assert.equal((await readTask(queued)).task.state,'queued');
 const settings=await f.api(config+'/prepare','POST',{enabled:true,expectedRevision:1,modelOverride:newModel});
 assert.equal(settings.agents.find(agent=>agent.id==='codex').assignmentReady,true);
 const fresh=await assign('new',2);
 assert.equal((await readTask(fresh)).task.state,'queued');
 await control(paused,'resume');

 const runningResult=await finish(running);
 assert.deepEqual(runningResult.execution.backend,before.backend);
 assert.deepEqual(runningResult.execution.context,before.context);
 assert.equal(f.app.store.require('acpRuns',before.runs[0].id).model,oldModel);
 await finish(other);
 for(const task of [paused,queued,fresh]){
  const {execution}=await finish(task);
  assert.equal(execution.backend.model.modelId,newModel);
  assert.equal(execution.context.windowTokens,131072);
  assert.equal(f.app.store.require('acpRuns',execution.runs.at(-1).id).model,newModel);
 }
 const restored=(await readTask(paused)).execution;
 assert.deepEqual(restored.contextHistory.map(({model,context})=>({model,context})),[{model:oldModel,context:pausedContext}]);
 await f.restart();
 assert.deepEqual((await readTask(paused)).execution.contextHistory,restored.contextHistory);
 assert.deepEqual((await readTask(running)).execution.context,before.context);
});

test('explicit specialist assignment dispatches the chosen ACP Worker without a routing model and collects its real report',{timeout:30000},async t=>{
 const {f,path,channel,body}=await specialistAssignmentFixture(t);
 await f.enableCodexFixture();
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});
 await f.api(path+'/external-agents/codex/probe','POST',{});
 const receipt=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);
 assert.ok(receipt.assignment?.workerId);assert.equal(receipt.pilotSessionId,channel.sessionId);
 const result=await settledSubagentTask(f),worker=result.workers[0],run=f.app.store.list('acpRuns')[0];
 assert.equal(worker.task.state,'completed',JSON.stringify(worker));assert.equal(worker.task.acceptanceState,"not_evaluated");
 assert.equal(f.requests.length,0,'Codex dispatch and inference never call the Lake routing model');
 assert.equal(run.purpose,'worker');assert.equal(run.state,'completed');assert.equal(run.dispatchPhase,'answered');
 assert.equal(worker.execution.backend.agent,'codex');assert.equal(worker.execution.source,'task_assignment');
 assert.equal(run.runtimeKind,'codex-app-server');assert.equal(worker.execution.runs[0].runtimeKind,run.runtimeKind);
 assert.equal(worker.execution.runs[0].id,run.id);assert.ok(worker.execution.runs[0].summary.includes('独立 ACP Worker'));
 const page=await f.api(`/api/sessions/${channel.sessionId}/channel`),snapshot=await f.api(`/api/sessions/${worker.sessionId}/snapshot`);
 assert.deepEqual(page.workers[0].execution,worker.execution);assert.deepEqual(snapshot.superagent.execution,worker.execution);
 const runCard=snapshot.ai.cards.find(card=>card.id===run.id);
 assert.equal(runCard.title,'Codex · CLI');assert.equal(runCard.data.external_runtime_kind,run.runtimeKind);
 const replies=page.entries.filter(entry=>entry.reply?.state==='settled');
 assert.equal(replies.length,1,'ACP progress and the delivered report are one exact invocation reply');
 assert.match(replies[0].reply.turnId,/^acp_turn_/);assert.equal(page.entries.filter(entry=>entry.card?.type==='message'||entry.message?.role==='assistant').length,1);
 assert.equal(replies[0].message.author.durationMs,Date.parse(run.updatedAt)-Date.parse(run.createdAt));
 assert.equal(page.channel.execution.kind,'native','one task assignment does not change the specialist default');
 const operation=f.app.store.list('superOperations')[0];assert.equal(operation.externalRunId,run.id);assert.equal(operation.status,'succeeded');
 const count=f.calls,again=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);
 assert.equal(again.assignment.workerId,receipt.assignment.workerId);assert.equal(f.calls,count);assert.equal(f.app.store.list('superWorkers').length,1);
 await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',{...body,text:'不同的交付内容'},409);
 await f.restart();const replay=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);
 assert.equal(replay.assignment.workerId,receipt.assignment.workerId);assert.equal(f.calls,count);assert.equal(f.app.store.list('acpRuns').length,1);
});

test('the real Worker deadline delivers known partial results to Pilot and the specialist channel',{timeout:30000},async t=>{
 const {f,path,project,channel,body}=await specialistAssignmentFixture(t,{},'super-acp-deadline');
 await f.enableCodexFixture();
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});
 await f.api(path+'/external-agents/codex/probe','POST',{});
 const workspace=await f.app.store.workspace(f.project.id);
 await writeFile(join(workspace,'deadline-evidence.txt'),'SYNTHETIC_DEADLINE_EVIDENCE');
 await writeFile(join(workspace,'child-evidence-a.txt'),'SYNTHETIC_COMPLETED_CHILD_FINDING');
 const external=f.app.agents.external,runExternal=external.run.bind(external);
 external.run=(agent,input,key,actor,prior)=>{
   if(actor.purpose==='worker'){
     const goal=f.app.store.require('superGoals',actor.taskId);
     goal.deadlineAt=new Date(Date.now()+2500).toISOString();
     f.app.store.put('superGoals',goal.id,goal);
   }
   return runExternal(agent,input,key,actor,prior);
 };
 const receipt=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);
 const {workers:[worker]}=await settledSubagentTask(f);
 const run=f.app.store.list('acpRuns').find(run=>run.purpose==='worker');
 const operation=f.app.store.list('superOperations').find(operation=>operation.tool==='list_project_files');
 assert.equal(run.stopReason,'deadline_reached');assert.equal(run.state,'unknown');
 assert.equal(run.dispatchPhase,'sent');assert.equal(worker.task.state,'paused');
 assert.equal(worker.task.summary,'deadline_reached');
 assert.equal(operation.status,'succeeded');assert.equal(operation.externalRunId,run.id);
 assert.match(JSON.stringify(operation.output),/deadline-evidence\.txt/);
 assert.equal(f.app.store.list('superDeliveries').length,0,'a reached deadline is not an explicit final report');
 const pilot=await f.api(`/api/sessions/${project.routerSessionId}/snapshot`);
 const page=await f.api(`/api/sessions/${channel.sessionId}/channel`);
 const settled=page.entries.filter(entry=>entry.reply?.state==='settled');
 assert.equal(settled.length,1);
 const reply=settled[0].message,paired=pilot.messages.find(message=>message.author?.workerId===receipt.assignment.workerId);
 assert.equal(reply.text,paired.text);
 assert.match(reply.text,/已到截止时间/);
 assert.match(reply.text,/已取得样本 A。/);
 assert.match(reply.text,/第二项仍在核对。/);
 assert.match(reply.text,/已完成的子任务结果/);
 assert.match(reply.text,/SYNTHETIC_COMPLETED_CHILD_FINDING/);
 assert.match(reply.text,/2 条成功返回的工具回执/);
 assert.equal(reply.author.durationMs,Date.parse(run.updatedAt)-Date.parse(run.createdAt));
 assert.equal(reply.author.rootTurnId,run.rootTurnId);
 assert.equal(paired.author.durationMs,reply.author.durationMs);
 await f.restart();
 const restored=await f.api(`/api/sessions/${project.routerSessionId}/snapshot`);
 assert.deepEqual(restored.messages.filter(message=>message.author?.workerId===receipt.assignment.workerId),[paired]);
});

for(const legacy of [false,true])test(`direct ACP Worker ${legacy?'legacy cumulative':'message-scoped'} public prose survives tools and completion without changing its audit`,{timeout:30000},async t=>{
 const {f,path,channel,body}=await specialistAssignmentFixture(t,{},legacy?'super-acp-public-text-legacy':'super-acp-public-text');
 await f.enableCodexFixture();
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});
 await f.api(path+'/external-agents/codex/probe','POST',{});
 const receipt=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);
 await settledSubagentTask(f);await f.app.agents.wait(receipt.assignment.sessionId);
 const run=f.app.store.list('acpRuns')[0],snapshot=await f.api(`/api/sessions/${receipt.assignment.sessionId}/snapshot`);
 const texts=run.events.filter(event=>event.kind==='text'),first=texts[0],last=texts.at(-1);
 const report='已由独立 ACP Worker 读取实际项目文件。',audit='先读取项目。继续核对。'+report;
 assert.equal(run.summary,audit);
 assert.equal(texts[1].publicTextId,first.publicTextId);assert.equal(texts[1].publicText,'先读取项目。继续核对。');
 assert.equal(last.publicTextId===first.publicTextId,legacy);
 assert.equal(last.publicText,legacy?audit:report);
 assert.ok(run.events.some(event=>event.kind==='tool'));
 const operation=snapshot.ai.cards.find(card=>card.id===run.id),message=snapshot.ai.cards.filter(card=>card.type==='message').at(-1);
 assert.equal(operation.content,audit);
 assert.deepEqual(operation.data.external_reply,{id:last.publicTextId,content:last.publicText});
 assert.equal(operation.status,'completed','the late terminal event preserves the public message metadata');
 assert.equal(message.content,legacy?audit:report,'the synthetic final message cannot append earlier progress again');
 const packets=f.app.store.events(receipt.assignment.sessionId,0);
 const tools=packets.flatMap(packet=>packet.externalToolUpdate?[packet.externalToolUpdate]:[]);
 assert.deepEqual(tools[0],{id:run.id,taskId:run.taskId,rootTurnId:run.rootTurnId,progress:{total:1,running:1,failed:0}});
 assert.ok(tools.some(update=>update.progress.total===1&&update.progress.running===0));
 assert.deepEqual(operation.data.external_tool_progress,tools.at(-1).progress);
 const updates=packets.filter(event=>event.textUpdate);
 assert.deepEqual(updates.at(-1).textUpdate.externalReply,{id:last.publicTextId,content:last.publicText});
 assert.equal(updates.at(-1).textUpdate.content,audit);
 const page=await f.api(`/api/sessions/${channel.sessionId}/channel`);
 assert.equal(page.entries.filter(entry=>entry.reply?.state==='settled').length,1);
 assert.equal(page.entries.find(entry=>entry.reply?.state==='settled').message.text,report,'work_finish remains the frozen task report authority');
});

test('external ACP Worker live tool events update island workerActivity through LakeAgents',{timeout:30000},async t=>{
 const {f,path,project,channel,body}=await specialistAssignmentFixture(t,{},'super-acp-public-text-finish-gate');
 await f.enableCodexFixture();
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});
 await f.api(path+'/external-agents/codex/probe','POST',{});
 const receipt=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);
 const readWorker=async()=>(await f.api(path+'/superagent')).workers.find(item=>item.sessionId===receipt.assignment.sessionId);
 await until(readWorker,worker=>worker?.task.state==='completed');
 const run=f.app.store.list('acpRuns')[0],routerCursor=f.app.store.cursor(project.routerSessionId);
 // Drive an in-flight tool start/finish directly against the live bundled LakeAgents.
 const liveWorker=f.app.store.require('superWorkers',receipt.assignment.workerId),goal=f.app.store.require('superGoals',liveWorker.taskId);
 f.app.store.put('superGoals',goal.id,{...goal,status:'running'});
 const emit=(ev)=>{run.events.push(ev);f.app.agents.externalEvent(liveWorker.sessionId,run,ev);};
 emit({sequence:901,kind:'tool',callId:'live-host',title:'TodoWrite',status:'running',at:new Date().toISOString(),toolSource:'lake-bridge'});
 assert.equal((await readWorker()).activity?.label,'正在分析');
 emit({sequence:902,kind:'tool',callId:'live-inspect',title:'inspect_host',displayKind:'integration',status:'running',at:new Date().toISOString(),toolSource:'lake-bridge'});
 let current=(await readWorker()).activity;
 assert.equal(current?.phase,'tool');assert.equal(current?.toolName,'inspect_host');assert.equal(current?.label,'正在读取服务器指标');
 assert.ok(f.app.store.events(project.routerSessionId,routerCursor).some(ev=>ev.type==='specialist'));
 emit({sequence:903,kind:'tool_update',callId:'live-inspect',title:'inspect_host',displayKind:'integration',status:'completed',at:new Date().toISOString(),toolSource:'lake-bridge'});
 emit({sequence:904,kind:'tool',callId:'live-bash',title:'Bash',displayKind:'command',status:'running',at:new Date().toISOString(),toolSource:'lake-bridge'});
 current=(await readWorker()).activity;
 assert.equal(current?.phase,'tool');assert.equal(current?.toolName,'Bash');assert.equal(current?.label,'正在执行命令');
 emit({sequence:905,kind:'tool_update',callId:'live-bash',title:'Bash',displayKind:'command',status:'completed',at:new Date().toISOString(),toolSource:'lake-bridge'});
 assert.equal((await readWorker()).activity?.label,'正在分析');
 f.app.store.put('superGoals',goal.id,goal);
 await writeFile(join(f.home,'release-specialist-finish'),'');
 await f.app.agents.wait(receipt.assignment.sessionId);
});

test('Pilot report handoff spans work_finish, Codex settlement and durable chat delivery',{timeout:30000},async t=>{
 const {f,path,project,channel,body}=await specialistAssignmentFixture(t,{},'super-acp-public-text-finish-gate');
 await f.enableCodexFixture();
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});
 await f.api(path+'/external-agents/codex/probe','POST',{});
 const receipt=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);
 const readWorker=async()=>(await f.api(path+'/superagent')).workers.find(item=>item.sessionId===receipt.assignment.sessionId);
 const readPilot=()=>f.api(`/api/sessions/${project.routerSessionId}/snapshot`);
 const submitted=await until(readWorker,worker=>worker?.task.state==='completed');
 assert.equal(submitted.assignmentState,'active');
 assert.equal(submitted.pilotReport.executionSettled,false);
 const id=submitted.pilotReport.messageId;
 assert.ok(id);
 assert.ok(!(await readPilot()).messages.some(message=>message.id===id),'a submitted task is not a delivered reply');
 await writeFile(join(f.home,'release-specialist-finish'),'');
 const finished=await until(readWorker,worker=>worker?.assignmentState==='parked');
 assert.deepEqual(finished.pilotReport,{messageId:id,executionSettled:true});
 const reply=(await readPilot()).messages.find(message=>message.id===id);
 assert.equal(reply.author.workerId,finished.id);
 assert.equal(reply.text,finished.task.summary);
 const calls=reply.codexActivity.filter(item=>item.kind!=='text');
 assert.deepEqual(calls.map(item=>[item.kind,item.text,item.status]),[['integration','list_project_files','completed']]);
 assert.equal(reply.codexActivity[0].text,'先读取项目。继续核对。');
 const channelPage=await f.api(`/api/sessions/${channel.sessionId}/channel`);
 const channelReport=channelPage.entries.find(entry=>entry.reply?.state==='settled')?.message;
 assert.deepEqual(channelReport.codexActivity,reply.codexActivity,'both destinations retain the same recorded work');
});

for(const reported of [true,false])test(`direct ACP Worker empty final message ${reported?'preserves the submitted report':'cannot promote progress into a report'}`,{timeout:30000},async t=>{
 const {f,path,channel,body}=await specialistAssignmentFixture(t,{},reported?'super-acp-public-text-empty':'super-acp-public-text-unreported');
 await f.enableCodexFixture();
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});
 await f.api(path+'/external-agents/codex/probe','POST',{});
 const receipt=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);
 await settledSubagentTask(f);await f.app.agents.wait(receipt.assignment.sessionId);
 const run=f.app.store.list('acpRuns')[0],snapshot=await f.api(`/api/sessions/${receipt.assignment.sessionId}/snapshot`);
 assert.equal(run.summary,'先读取项目。继续核对。','the original cumulative audit remains available');
 assert.equal(run.events.findLast(event=>event.kind==='text').publicText,'');
 assert.equal(snapshot.ai.cards.filter(card=>card.type==='message').length,0,'an empty last message never falls back to earlier progress');
 const page=await f.api(`/api/sessions/${channel.sessionId}/channel`),reply=page.entries.find(entry=>entry.reply?.state==='settled');
 assert.ok(reply?.message?.text);assert.ok(!reply.message.text.includes('先读取项目'));
 assert.equal(snapshot.superagent.task.state,reported?'completed':'paused');
 if(reported)assert.equal(reply.message.text,'已由独立 ACP Worker 读取实际项目文件。');
 else assert.match(reply.message.text,/尚未提交最终结论|尚未完成|还没完成/);
});

test('explicit assignment rejects missing setup, stale revisions and wrong entrances before recording a message or task',async t=>{
 const {f,path,project,channel,body}=await specialistAssignmentFixture(t);
 await f.enableCodexFixture();
 const messages=`/api/sessions/${channel.sessionId}/messages`;
 const initialMessages=f.app.store.snapshot(channel.sessionId).messages.length;
 await f.api(messages,'POST',body,409);
 await f.api(messages,'POST',{...body,enqueue:true},400);
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',body,409);
 await f.api(messages,'POST',{...body,assignment:{...body.assignment,roleRevision:1}},409);
 await f.api(messages,'POST',{...body,assignment:{...body.assignment,execution:{kind:'acp',agent:'codex'}}},400);
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});
 const launch=f.app.agents.external.launch;f.app.agents.external.launch=async()=>{throw Error('协议夹具连接不可用');};
 const untested=(await f.api(path+'/external-agents')).agents.find(agent=>agent.id==='codex');
 assert.equal(untested.assignmentReady,false);assert.match(untested.assignmentBlocker,/连接不可用/);
 await f.api(messages,'POST',body,409);
 f.app.agents.external.launch=launch;await f.api(path+'/external-agents/codex/probe','POST',{});
 assert.equal((await f.api(path+'/external-agents')).agents.find(agent=>agent.id==='codex').assignmentReady,true);
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:1});
 await f.api(messages,'POST',body,409);
 assert.equal(f.app.store.list('superWorkers').length,0);assert.equal(f.app.store.list('superGoals').length,0);
 assert.equal(f.app.store.snapshot(channel.sessionId).messages.length,initialMessages);assert.equal(f.calls,0);
});

test('an explicitly assigned ACP Worker retains original read approval and stopped assignments never replay',{timeout:30000},async t=>{
 const {f,path,channel,body}=await specialistAssignmentFixture(t,{silentReadFiles:false});
 await f.enableCodexFixture();
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});await f.api(path+'/external-agents/codex/probe','POST',{});
 const receipt=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202),session=receipt.assignment.sessionId;
 const pending=await until(()=>f.api(`/api/sessions/${session}/ai`),view=>!!view.pending);
 assert.equal(pending.pending.call.name,'list_project_files');assert.equal(f.app.store.list('superOperations').length,0);
 const worker=(await f.api(`/api/sessions/${channel.sessionId}/channel`)).workers[0];
 assert.equal(worker.activity.phase,'waiting_approval');assert.equal(worker.execution.runs[0].state,'running');
 await f.api(`/api/sessions/${channel.sessionId}/channel`,'POST',{action:'stop'});await f.app.agents.wait(session);
 assert.equal(f.app.store.list('acpRuns')[0].state,'unknown');assert.equal(f.app.store.list('superAcceptance').length,0);
 const count=f.calls;await f.restart();await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);
 assert.equal(f.calls,count);assert.equal(f.app.store.list('acpRuns').length,1);assert.equal(f.app.store.list('superOperations').length,0);
});

test('an explicit native assignment overrides only this task and external run projection checks exact ownership',{timeout:30000},async t=>{
 const {f,path,channel,body}=await specialistAssignmentFixture(t);
 await f.enableCodexFixture();
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});
 await f.api(path+`/superagent/specialists/${channel.roleId}/execution`,'PUT',{expectedRevision:2,execution:{kind:'acp',agent:'codex'}});
 body.assignment.roleRevision=3;body.assignment.execution={kind:'native'};
 const receipt=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);
 const result=await settledSubagentTask(f);assert.equal(result.workers[0].task.state,'completed');assert.equal(f.app.store.list('acpRuns').length,0);
 const worker=f.app.store.list('superWorkers')[0];assert.equal(worker.roleSnapshot.execution.kind,'native');
 assert.equal((await f.api(path+'/superagent')).channels[0].execution.agent,'codex');
 const base={schemaVersion:1,id:'wrong-owner',agent:'codex',profileRevision:1,projectId:worker.projectId,taskId:worker.taskId,workerId:worker.id,sessionId:'different-session',generation:1,state:'completed',dispatchPhase:'answered',createdAt:worker.createdAt,updatedAt:worker.createdAt,usage:null,events:[],summary:'FORGED_UNRELATED_REPORT'};
 f.app.store.put('acpRuns',base.id,base);
 const snapshot=await f.api(`/api/sessions/${receipt.assignment.sessionId}/snapshot`);
 assert.equal(snapshot.superagent.execution.runs.length,0);assert.ok(!JSON.stringify(snapshot.superagent.execution).includes('FORGED_UNRELATED_REPORT'));
});

test('a specialist freezes its ACP backend into a new Worker and task acceptance still uses Lake receipts',{timeout:30000},async t=>{
 const f=await fixture(t,'super-acp-worker'),path=`/api/projects/${f.project.id}`;
 const project=await f.api(path+'/superagent','POST',{});
 await f.enableCodexFixture();
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});
 await f.api(path+'/external-agents/codex/probe','POST',{});
 const role={id:'e'.repeat(64),projectId:f.project.id,roleKey:'project-inspector',name:'项目检查员',duties:'检查当前项目工作区，按实际证据报告',revision:1};
 f.app.store.put('superRoles',role.id,role);
 await f.api(path+`/superagent/specialists/${role.id}/execution`,'PUT',{expectedRevision:1,execution:{kind:'acp',agent:'codex'}});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{maxSteps:24});
 const workspace=await f.app.store.workspace(f.project.id);await writeFile(join(workspace,'ACP_ROOT_EVIDENCE.txt'),'root fixture');
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'请让项目检查员检查实际项目工作区。'},202);
 const result=await settledSubagentTask(f),worker=result.workers[0],runs=f.app.store.list('acpRuns');
 assert.equal(worker.task.state,'completed',JSON.stringify({worker,runs}));assert.equal(worker.task.acceptanceState,"not_evaluated");
 assert.equal(runs.length,1);assert.equal(runs[0].state,'completed',JSON.stringify(runs));assert.equal(runs[0].childSessionId,undefined);
 const actual=f.app.store.list('superWorkers')[0];assert.equal(actual.roleSnapshot.execution.agent,'codex');
 await f.api(path+`/superagent/specialists/${role.id}/execution`,'PUT',{expectedRevision:2,execution:{kind:'native'}});
 assert.equal(f.app.store.list('superWorkers')[0].roleSnapshot.execution.agent,'codex');
 assert.deepEqual(f.app.store.list('superOperations').map(row=>[row.tool,row.status]),[['list_project_files','succeeded']]);
 assert.equal(f.app.store.list('superAcceptance').filter(row=>row.scope==='goal').length,0);
});

test('an ACP child Write waits for the original Lake approval and preserves the actual write receipt',{timeout:30000},async t=>{
 const {f,worker,workspace}=await startSubagentTask(t,'super-subagent-acp-child-write',false,24,{silentWriteFiles:false});
 const view=await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),view=>!!view.pending);
 const file=join(workspace,'child-output.txt');await assert.rejects(access(file));
 const child=view.agentRuns[0];assert.equal(child.source,'acp_subagent');assert.ok(child.pending);
 await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:view.pending.id,accept:true});
 const state=await settledSubagentTask(f);assert.equal(state.workers[0].task.acceptanceState,"not_evaluated");
 assert.equal(await readFile(file,'utf8'),'actual child write receipt');
 const operation=f.app.store.list('superOperations')[0];assert.equal(operation.status,'succeeded');assert.equal(operation.agentRunId,child.id);
});

test('stopping an ACP child with pending approval fences its tool and restart never replays the external prompt',{timeout:30000},async t=>{
 const {f,worker,workspace}=await startSubagentTask(t,'super-subagent-acp-child-write',false,24,{silentWriteFiles:false});
 await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),view=>!!view.pending);
 const state=await f.api(`/api/projects/${f.project.id}/superagent`);
 await f.api(`/api/sessions/${state.channels[0].sessionId}/channel`,'POST',{action:'stop'});
 await f.app.agents.wait(worker.sessionId);
 await assert.rejects(access(join(workspace,'child-output.txt')));
 const run=f.app.store.list('acpRuns')[0];assert.equal(run.state,'unknown');assert.equal(run.dispatchPhase,'sent');
 const calls=f.calls;await f.restart();await new Promise(resolve=>setTimeout(resolve,60));
 assert.equal(f.calls,calls);await assert.rejects(access(join(workspace,'child-output.txt')));
 assert.equal(f.app.store.list('acpRuns')[0].state,'unknown');
});

test('an ACP Worker delegates an ACP child through the original public task coordinator',{timeout:30000},async t=>{
 const f=await fixture(t,'super-acp-worker-child'),path=`/api/projects/${f.project.id}`;
 const project=await f.api(path+'/superagent','POST',{});
 await f.enableCodexFixture();
 await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});
 await f.api(path+'/external-agents/codex/probe','POST',{});
 const role={id:'e'.repeat(64),projectId:f.project.id,roleKey:'project-inspector',name:'项目检查员',duties:'检查当前项目工作区，按实际证据报告',revision:1};
 f.app.store.put('superRoles',role.id,role);
 await f.api(path+`/superagent/specialists/${role.id}/execution`,'PUT',{expectedRevision:1,execution:{kind:'acp',agent:'codex'}});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{maxSteps:24});
 const workspace=await f.app.store.workspace(f.project.id);await writeFile(join(workspace,'child-evidence-a.txt'),'ACTUAL_CHILD_EVIDENCE_A');
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'请让项目检查员检查实际项目工作区。'},202);
 const result=await settledSubagentTask(f),worker=result.workers[0],runs=f.app.store.list('acpRuns');
 assert.equal(worker.task.state,'completed',JSON.stringify({worker,runs}));assert.equal(worker.task.acceptanceState,"not_evaluated");
 assert.equal(runs.length,2,JSON.stringify(runs));assert.ok(runs.every(run=>run.state==='completed'));assert.ok(runs.some(run=>run.childSessionId));
 const actual=f.app.store.list('superWorkers')[0];assert.equal(actual.roleSnapshot.execution.agent,'codex');
 await f.api(path+`/superagent/specialists/${role.id}/execution`,'PUT',{expectedRevision:2,execution:{kind:'native'}});
 assert.equal(f.app.store.list('superWorkers')[0].roleSnapshot.execution.agent,'codex');
 assert.deepEqual(f.app.store.list('superOperations').map(row=>[row.tool,row.status]),[['Read','succeeded']]);
 assert.equal(f.app.store.list('superAcceptance').filter(row=>row.scope==='goal').length,0);
});

test('a completed ACP report without real business receipts cannot accept the original task',{timeout:30000},async t=>{
 const {f}=await startSubagentTask(t,'super-subagent-acp-child-prose');
 const state=await settledSubagentTask(f);
 assert.equal(f.app.store.list('acpRuns')[0].state,'completed');
 assert.notEqual(state.workers[0].task.acceptanceState,'pass');
 assert.equal(f.app.store.list('superOperations').length,0);assert.equal(f.app.store.list('superAcceptance').length,0);
});

test('disabling the project ACP profile revokes a pending bridge write without accepting stale approval',{timeout:30000},async t=>{
 const {f,worker,workspace}=await startSubagentTask(t,'super-subagent-acp-child-write',false,24,{silentWriteFiles:false});
 const pending=await until(()=>f.api(`/api/sessions/${worker.sessionId}/ai`),view=>!!view.pending);
 await f.api(`/api/projects/${f.project.id}/external-agents/codex`,'PUT',{expectedRevision:1,enabled:false});
 await settledSubagentTask(f);await assert.rejects(access(join(workspace,'child-output.txt')));
 await f.api(`/api/sessions/${worker.sessionId}/ai/decision`,'POST',{id:pending.pending.id,accept:true},409);
 assert.equal(f.app.store.list('acpRuns')[0].state,'unknown');
 assert.equal(f.app.store.list('superAcceptance').length,0);
});

test('a legacy Lake Agent specialist routes new work to Codex and rejects native assignment',{timeout:30000},async t=>{
 const f=await fixture(t,'super-acp-worker',{nativeSpecialists:false}),path=`/api/projects/${f.project.id}`;
 const project=await f.api(path+'/superagent','POST',{});
 const role={id:'e'.repeat(64),projectId:f.project.id,roleKey:'project-inspector',name:'项目检查员',duties:'检查实际项目',revision:1,
   execution:{kind:'native',model:{providerId:'legacy-provider',modelId:'legacy-model'}}};
 f.app.store.put('superRoles',role.id,role);f.app.superagent.ensureChannel(role);
 const channel=(await f.api(path+'/superagent')).channels[0];assert.equal(channel.execution.agent,'codex');
 assert.equal(channel.execution.model,undefined);
 await f.api(path+`/superagent/specialists/${role.id}/execution`,'PUT',{expectedRevision:1,execution:{kind:'native'}},400);
 await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',{text:'检查项目',assignment:{requestId:'reject-native-specialist',roleRevision:1,execution:{kind:'native'}}},400);
 await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',{text:'检查项目',assignment:{requestId:'default-codex-unready',roleRevision:1,execution:channel.execution}},409);
 assert.equal(f.app.store.list('superWorkers').length,0);
 await f.enableCodexFixture();await f.api(path+'/external-agents/codex','PUT',{enabled:true,expectedRevision:0});await f.api(path+'/external-agents/codex/probe','POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'请让项目检查员读取实际项目工作区。'},202);
 const result=await settledSubagentTask(f);assert.equal(result.workers[0].execution.backend.agent,'codex');assert.equal(result.workers[0].task.acceptanceState,"not_evaluated");
 assert.deepEqual(f.app.store.get('superRoles',role.id).execution,role.execution);
 await f.api(path+'/external-agents/codex','PUT',{enabled:false,expectedRevision:1});
 assert.equal(f.app.store.list('superWorkers')[0].roleSnapshot.execution.revision,1,'new defaults cannot modify an existing frozen Worker');
});

test('removed external backend rejects new configuration and preserves historical run and Worker bindings',async t=>{
 const {f,path,channel,body}=await specialistAssignmentFixture(t);body.assignment.execution={kind:'native'};
 const receipt=await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',body,202);await settledSubagentTask(f);
 for(const action of ['prepare','probe'])await f.api(path+'/external-agents/runtime-acp/'+action,'POST',{enabled:true,expectedRevision:0},409);
 await f.api(path+'/external-agents/runtime-acp','PUT',{enabled:true,expectedRevision:0},409);
 const worker=f.app.store.list('superWorkers')[0];
 // This persisted Worker predates per-invocation execution bindings.
 delete worker.execution;
 worker.roleSnapshot.execution={kind:'acp',agent:'runtime-acp',revision:3};
 f.app.store.put('superWorkers',worker.id,worker);
 const old={schemaVersion:1,id:'retired-actual-run',agent:'runtime-acp',profileRevision:3,projectId:f.project.id,taskId:worker.taskId,workerId:worker.id,sessionId:worker.sessionId,generation:worker.generation,scopeHash:'historical',contextId:'historical',requestKey:'historical',inputHash:'historical',state:'unknown',dispatchPhase:'sent',createdAt:worker.createdAt,updatedAt:worker.createdAt,events:[],usage:null};
 f.app.store.put('acpRuns',old.id,old);await f.restart();
 const snapshot=await f.api(`/api/sessions/${receipt.assignment.sessionId}/snapshot`);
 assert.equal(snapshot.superagent.execution.backend.agent,'runtime-acp');assert.equal(snapshot.superagent.execution.runs[0].state,'unknown');
 await assert.rejects(f.app.agents.runtime(worker.sessionId),/已移除/);assert.deepEqual(f.app.store.get('acpRuns',old.id),old);
});

test('local login auto-detection refreshes on account changes and no login blocks a new task',async t=>{
 const f=await fixture(t,'super-acp-worker',{nativeSpecialists:false}),path=`/api/projects/${f.project.id}`;
 await f.enableCodexFixture();await f.api(path+'/external-agents/codex','PUT',{expectedRevision:0,enabled:true});
 let status=(await f.api(path+'/external-agents')).agents[0];assert.equal(status.assignmentReady,true);assert.equal(status.authMode,'chatgpt');assert.equal(f.calls,0);
 const project=await f.api(path+'/superagent','POST',{}),role={id:'f'.repeat(64),projectId:f.project.id,roleKey:'local-login',name:'本机登录检查专员',duties:'检查项目',revision:1};
 f.app.store.put('superRoles',role.id,role);f.app.superagent.ensureChannel(role);
 await writeFile(join(f.options.codexHome,'auth.json'),'{}');
 status=(await f.api(path+'/external-agents')).agents[0];assert.equal(status.revision,2);assert.equal(status.assignmentReady,false);assert.match(status.assignmentBlocker,/本机 Codex 尚未登录/);
 const channel=(await f.api(path+'/superagent')).channels[0];
 await f.api(`/api/sessions/${channel.sessionId}/messages`,'POST',{text:'读取项目证据',assignment:{requestId:'local-login-missing',roleRevision:1,execution:channel.execution}},409);
 assert.equal(f.app.store.list('superWorkers').length,0);assert.equal(f.app.store.list('superGoals').length,0);
 await writeFile(join(f.options.codexHome,'auth.json'),JSON.stringify({auth_mode:'chatgpt',tokens:{account_id:'new-fixture-account',access_token:'synthetic-new-account-token'}}));
 status=(await f.api(path+'/external-agents')).agents[0];assert.equal(status.revision,3);assert.equal(status.assignmentReady,true);assert.equal(f.calls,0);
});


test('Pilot natural-language CRUD saves resource folders, resources, Skills and MCP through actual SDK tools and survives restart',async t=>{
 const f=await fixture(t,'super-config-crud'),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentReadFiles:true,silentWriteFiles:true,silentMCPCalls:true});
 const send=async text=>{const before=f.app.store.list('pilotConfigMutations').length;await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text},202);await until(async()=>f.app.store.list('pilotConfigMutations'),rows=>rows.length>before&&rows.at(-1).state==='committed');await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),view=>view.status==='completed');};
 await send('新建资源文件夹 测试环境');
 await send('新建本机资源 测试入口 放入目录');
 let catalog=await f.api('/api/catalog'),resource=catalog.resources.find(r=>r.name==='测试入口');assert.ok(resource);
 const folder=catalog.resourceTree.find(n=>n.name==='测试环境');assert.equal(catalog.resourceTree.find(n=>n.resourceId===resource.id).parentId,folder.id);
 await send('把测试入口改名新入口');assert.equal((await f.api(`/api/resources/${resource.id}`)).settings.shell,'zsh');
 await send('把新入口移到根目录');assert.equal((await f.api('/api/catalog')).resourceTree.find(n=>n.resourceId===resource.id).parentId,null);
 await send('把测试环境改名归档环境');
 await send('删除新入口');assert.ok(!(await f.api('/api/catalog')).resources.some(r=>r.id===resource.id));
 await send('恢复新入口');assert.ok((await f.api('/api/catalog')).resources.some(r=>r.id===resource.id));
 await send('删除归档环境');assert.ok(f.app.store.list('navigationTrash').some(i=>i.id===folder.id));
 await send('新建Skill note');await send('修改Skill note 内容');assert.match((await f.api('/api/settings/skills/note')).content,/更新后的内容/);
 await send('新建MCP 演示服务');await send('修改MCP 演示服务 地址');assert.equal((await f.api('/api/settings/mcp')).servers[0].url,'https://example.invalid/updated');
 assert.equal(f.app.superagent.configuration.extensions.adapters.size,0,'CRUD never connects or spawns MCP');
 const mutations=f.app.store.list('pilotConfigMutations');await f.restart();assert.deepEqual(f.app.store.list('pilotConfigMutations'),mutations);
 assert.equal((await f.api('/api/settings/skills')).skills[0].name,'note');assert.equal((await f.api('/api/settings/mcp')).servers[0].name,'演示服务');
 await send('删除Skill note');await send('删除MCP 演示服务');
 assert.equal((await f.api('/api/settings/skills')).skills.length,0);assert.equal((await f.api('/api/settings/mcp')).servers.length,0);
 assert.equal(f.app.store.list('superGoals').length,0);assert.equal(f.app.store.list('superWorkers').length,0);assert.equal(f.app.store.list('superOperations').length,0);
 assert.ok(f.requests.some(r=>r.tools.some(t=>t.function.name==='manage_resource')));assert.ok(f.requests.some(r=>r.tools.some(t=>t.function.name==='manage_skill')));assert.ok(f.requests.some(r=>r.tools.some(t=>t.function.name==='manage_mcp')));
});

for(const accept of [true,false])test(`Pilot configuration honors write approval before persistence (${accept?'accept':'reject'})`,async t=>{
 const f=await fixture(t,'super-config-crud'),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentReadFiles:true,silentWriteFiles:false});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'新建资源文件夹 测试环境'},202);
 const view=await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),view=>!!view.pending);assert.equal(view.pending.call.name,'manage_resource');
 assert.equal(f.app.store.list('pilotConfigMutations').length,0);assert.ok(!(await f.api('/api/catalog')).resourceTree.some(n=>n.name==='测试环境'));
 await f.api(`/api/sessions/${project.routerSessionId}/ai/decision`,'POST',{id:view.pending.id,accept});
 await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),view=>view.status==='completed');
 assert.equal((await f.api('/api/catalog')).resourceTree.some(n=>n.name==='测试环境'),accept);
 assert.equal(f.app.store.list('pilotConfigMutations').length,accept?1:0);
});


for(const automatic of [true,false])test(`Pilot explicitly tests and binds a saved MCP through real protocol with current MCP preference (${automatic?'automatic':'approval'})`,async t=>{
 const f=await fixture(t,'super-config-mcp-connect'),mcp=await mcpFixture(t),project=await f.api(`/api/projects/${f.project.id}/superagent`,'POST',{});
 const server=await f.api('/api/settings/mcp','POST',{name:'演示服务',transport:'http',url:mcp.url,enabled:true,headers:{'X-Fixture-Key':'synthetic-mcp-token'}});
 await f.api(`/api/sessions/${project.routerSessionId}/ai/configure`,'POST',{silentReadFiles:true,silentWriteFiles:true,silentMCPCalls:automatic});
 await f.api(`/api/sessions/${project.routerSessionId}/messages`,'POST',{text:'测试演示 MCP，并只在当前项目启用 count_documents 工具。'},202);
 if(!automatic){const pending=await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),v=>!!v.pending);assert.equal(pending.pending.call.name,'test_mcp_config');assert.deepEqual(mcp.requests,[]);await f.api(`/api/sessions/${project.routerSessionId}/ai/decision`,'POST',{id:pending.pending.id,accept:true});}
 await until(async()=>f.app.store.list('pilotConfigMutations'),rows=>rows.length===2&&rows.every(r=>r.state==='committed'));
 await until(()=>f.api(`/api/sessions/${project.routerSessionId}/ai`),v=>v.status==='completed');
 const methods=mcp.requests.map(r=>r.rpc.method);assert.ok(methods.includes('initialize'));assert.equal(methods.filter(m=>m==='tools/list').length,2);assert.ok(!methods.includes('tools/call'));
 const binding=(await f.api(`/api/projects/${f.project.id}/security/mcp-bindings`)).bindings.find(b=>b.ServerID===server.id);assert.equal(binding.Enabled,true);assert.deepEqual(binding.ToolNames,['count_documents']);
 assert.ok(!JSON.stringify(f.requests).includes('synthetic-mcp-token'));assert.equal(f.app.store.list('superGoals').length,0);assert.equal(f.app.store.list('superOperations').length,0);
 const records=f.app.store.list('pilotConfigMutations');await f.restart();assert.deepEqual(f.app.store.list('pilotConfigMutations'),records);assert.equal(mcp.requests.filter(r=>r.rpc.method==='initialize').length,1,'restart does not reconnect automatically');
});


test('redactLive withholds ambiguous trailing secret/PEM prefixes without flashing [REDACTED] mid-stream', async t => {
 const f = await fixture(t);
 f.app.agents.registerSecret('sk-test-secret-9999');
 const streamChecks = [
  ['2026', '2026'],
  ['2026-', '2026'],
  ['2026-12-04', '2026-12-04'],
  ['2026-12-04 ok', '2026-12-04 ok'],
  ['2026-12-04 ok s', '2026-12-04 ok '],
  ['2026-12-04 ok status', '2026-12-04 ok statu'],
  ['2026-12-04 ok status good', '2026-12-04 ok status good'],
 ];
 let prev = '';
 for (const [chunk, expected] of streamChecks) {
  const actual = f.app.agents.redactLive(chunk);
  assert.equal(actual, expected);
  assert.equal(actual.includes('[REDACTED]'), false);
  assert.equal(actual.startsWith(prev), true);
  prev = actual;
 }
 assert.equal(f.app.agents.redactLive('leak=sk-test-sec'), 'leak=');
 assert.equal(f.app.agents.redactLive('leak=sk-test-secret-9999 done'), 'leak=[REDACTED] done');
 assert.equal(f.app.agents.redactLive('key=-----BEGIN RSA '), 'key=');
 assert.equal(f.app.agents.redactLive('key=-----BEGIN PRIVATE KEY-----\nabc'), 'key=[PRIVATE KEY REDACTED]');
});
