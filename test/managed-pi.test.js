import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fixture } from "../benchmark/managed-fixture.mjs";
import { createPiService } from "@rajveerx11/smart-model-router/managed-pi";
import { executeManaged } from "@rajveerx11/smart-model-router/execution";

const preview = {
  action: "preview",
  text: "Draft a supplier email to PrivateRecipient about a delayed shipment.",
};
const luna = "openai-codex/gpt-6-luna";
const sol = "openai-codex/gpt-6.1-sol";
const confirm = (offer, model = luna) => ({ action: "confirm", model, ticket: offer.ticket });

// Run the compiled bridge unchanged inside a child with a synthetic registry.
// No test makes a real provider request or requires a login.
async function fakePi() {
  const fs = require("node:fs");
  const args = process.argv.slice(2);
  const root = __dirname;
  const state = JSON.parse(fs.readFileSync(root + "/state"));
  const agent = args[args.indexOf("--agent-dir") + 1];
  if (
    process.env.OPENAI_API_KEY ||
    process.env.PI_CODING_AGENT_DIR ||
    process.env.HOME !== process.cwd() ||
    fs.readdirSync(agent).join() !== "auth.json"
  )
    process.exit(2);
  const auth = JSON.parse(fs.readFileSync(agent + "/auth.json"))["openai-codex"];
  const model = {
    provider: "openai-codex",
    api: "openai-codex-responses",
    contextWindow: state.window ?? 64000,
    baseUrl: state.url ?? "https://chatgpt.com/backend-api",
    input: ["text"],
  };
  globalThis.fetch = async (url, init) => {
    if (init.redirect !== "error") throw Error();
    if (url === "https://chatgpt.com/backend-api/wham/usage") {
      return Response.json({
        plan_type: state.plan ?? "plus",
        rate_limit: { allowed: !state.limited, limit_reached: false },
        spend_control: { reached: !!state.spent },
        rate_limit_reached_type: state.block ?? null,
      });
    }
    if (url !== "https://chatgpt.com/backend-api/codex/responses" || init.method !== "POST") throw Error();
    fs.appendFileSync(root + "/calls", "1");
    return new Response("", {
      status: state.failure ? 429 : 200,
      headers: state.header ? { "openai-model": "other" } : {},
    });
  };
  const registry = {
    getError() {},
    getProviderAuthStatus: () => ({ configured: true, source: state.source ?? "stored" }),
    getProvider: () => ({ auth: { oauth: { isSubscription: !state.paid } } }),
    getAvailable: () => (state.ids ?? ["gpt-6-luna", "gpt-6.1-sol"]).map((id) => ({ ...model, id })),
    isUsingOAuth: () => !state.key,
    getApiKeyAndHeaders: () => ({ ok: true, apiKey: auth.access }),
    async complete(m, context, options) {
      const { id } = m;
      const { transport, maxRetries, serviceTier, toolChoice, cacheRetention } = options;
      fs.appendFileSync(
        root + "/jobs",
        JSON.stringify({
          id,
          context,
          args,
          transport,
          maxRetries,
          serviceTier,
          toolChoice,
          cacheRetention,
          cwd: process.cwd(),
        }) + "\n",
      );
      options.onPayload({
        model: id,
        store: false,
        stream: true,
        service_tier: serviceTier,
        tool_choice: toolChoice,
        tools: state.inject ? [{ type: "web_search" }] : [],
      });
      const send = () =>
        options.fetch(model.baseUrl + "/codex/responses", {
          method: "POST",
          headers: {
            authorization: "Bearer " + auth.access,
            "chatgpt-account-id": state.swap ? "wrong" : auth.accountId,
          },
        });
      await send();
      if (state.retry) await send();
      if (state.disconnect) process.exit(1);
      if (state.revoke) fs.writeFileSync(root + "/members.json", "{}");
      if (state.switch) fs.writeFileSync(root + "/state", '{"limited":true}');
      const event = options.onProviderStreamEvent;
      const live = { id: "receipt", model: id, status: "in_progress", service_tier: state.pending ?? "auto" };
      event({ type: "response.created", response: live });
      event({ type: "response.in_progress", response: live });
      const text = "PrivateReply";
      const item = {
        type: "message",
        phase: "final_answer",
        role: "assistant",
        content: [{ type: "output_text", text }],
      };
      if (state.tool) event({ type: "response.output_item.done", item: { type: "function_call" } });
      event({ type: "response.output_item.done", item, response_id: state.wrongId ? "other" : "receipt" });
      const response = {
        id: state.stale ? "old" : "receipt",
        model: state.absent ? undefined : (state.served ?? id),
        status: "completed",
        service_tier: state.untiered ? undefined : (state.tier ?? "default"),
        output: [item],
        usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
      };
      if (!state.missing) event({ type: "response.completed", response });
      if (state.duplicate) event({ type: "response.completed", response });
      return {
        role: "assistant",
        provider: m.provider,
        api: m.api,
        model: id,
        responseId: "receipt",
        responseModel: state.alias,
        stopReason: state.stop ?? "stop",
        content: [{ type: "text", text: state.substitute ?? text }],
        usage: { input: 7, cacheRead: 3, cacheWrite: 0, output: state.count ?? 2, totalTokens: 12 },
      };
    },
  };
  const bridge = await import(args[args.indexOf("--extension") + 1]);
  let start;
  bridge.default({
    getActiveTools: () => state.tools ?? [],
    on(type, fn) {
      if (type === "session_start") start = fn;
    },
  });
  await start({}, { modelRegistry: registry });
}

async function setup(t) {
  const f = await fixture();
  let worker;
  const stop = async () => {
    if (worker?.server.listening) await new Promise((r) => worker.server.close(r));
  };
  t.after(async () => {
    await stop();
    await f.close();
  });
  const path = f.path;
  const piPath = path("pi");
  writeFileSync(piPath, "#!" + process.execPath + "\n(" + fakePi.toString() + ")();", { mode: 0o700 });
  const change = (state) => f.save("state", state);
  change({});
  const member = f.roster.members[0];
  member.executionProjects = ["launch"];
  f.save("members.json", f.roster);
  const home = path("employee");
  mkdirSync(home + "/.pi/agent", { recursive: true });
  const login = (user = "test-user", extra = {}) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const claims = {
      exp,
      "https://api.openai.com/auth": {
        chatgpt_user_id: user,
        chatgpt_account_id: "team",
        chatgpt_plan_type: "plus",
      },
    };
    f.save("employee/.pi/agent/auth.json", {
      "openai-codex": {
        type: "oauth",
        accountId: "team",
        expires: exp * 1000,
        access: "fixture." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".fixture",
        refresh: "PrivateRefresh",
        ...extra,
      },
    });
  };
  login();
  const pin = JSON.parse(execFileSync(process.execPath, ["dist/cli.js", "pi-identity", piPath, home]));
  assert.deepEqual(Object.keys(pin).sort(), ["identity", "subscriptionType"]);
  assert.match(pin.identity, /^[a-f0-9]{64}$/);
  const entry = {
    ...pin,
    home,
    fingerprint256: member.fingerprint256,
    generation: 1,
    includedModels: ["gpt-6-luna", "gpt-6.1-sol"],
  };
  const save = (accounts = [entry]) =>
    f.save("accounts.json", { organization: f.roster.organization, accounts });
  save();
  const config = {
    serverFile: "server.json",
    accountsFile: "accounts.json",
    auditFile: "audit.sqlite",
    retentionDays: 1,
    piPath,
  };
  f.save("worker.json", config);
  worker = createPiService(path("worker.json"));
  worker.server.listen(worker.port, worker.host);
  await once(worker.server, "listening");
  const send = (action, team = "marketing") =>
    executeManaged(f.client(team, { endpoint: "https://127.0.0.1:" + worker.server.address().port }), action);
  const jobs = () =>
    existsSync(path("jobs"))
      ? readFileSync(path("jobs"), "utf8")
          .trim()
          .split("\n")
          .map((x) => JSON.parse(x))
      : [];
  return { ...f, stop, login, change, entry, saveAccounts: save, send, jobs, config };
}

test("Pi binds the confirmed alternative to one private tool-free request and a durable audit", async (t) => {
  const f = await setup(t);
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = "/untrusted";
  t.after(() => {
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = old;
  });
  const cancel = await f.send(preview);
  assert.equal((await f.send({ action: "cancel", ticket: cancel.ticket })).status, "cancelled");
  const offer = await f.send(preview);
  assert.equal(offer.result.model, luna);
  const choice = confirm(offer, sol);
  assert.equal((await f.send(choice, "engineering")).status, "denied");
  assert.deepEqual(f.jobs(), []);
  assert.deepEqual(await f.send(choice), { status: "completed", model: sol, output: "PrivateReply" });
  assert.equal((await f.send(choice)).status, "denied");
  assert.equal(f.jobs().length, 1);
  const [job] = f.jobs();
  assert.equal(job.id, "gpt-6.1-sol");
  assert.equal(job.context.messages.length, 1);
  assert.equal(job.context.messages[0].content, preview.text);
  assert.equal(job.context.tools, undefined);
  assert.deepEqual(
    [job.maxRetries, job.transport, job.toolChoice, job.serviceTier, job.cacheRetention],
    [0, "sse", "none", "default", "none"],
  );
  assert.ok(!existsSync(job.cwd) && !job.args.join(" ").includes(preview.text));
  for (const flag of [
    "--no-tools",
    "--no-mcp",
    "--no-session",
    "--offline",
    "--no-extensions",
    "--no-context-files",
    "--no-approve",
    "--no-skills",
    "--no-prompt-templates",
  ])
    assert.ok(job.args.includes(flag));
  await f.stop();
  const db = new DatabaseSync(f.path("audit.sqlite"), { readOnly: true });
  const rows = db.prepare("SELECT status FROM events ORDER BY rowid").all();
  db.close();
  assert.deepEqual(
    rows.map((r) => r.status),
    ["offered", "cancelled", "offered", "submitted", "completed"],
  );
  const bytes = readFileSync(f.path("audit.sqlite"));
  for (const secret of [
    preview.text,
    "PrivateReply",
    choice.ticket,
    f.entry.identity,
    f.entry.fingerprint256,
    "PrivateRefresh",
    "test-user",
  ])
    assert.ok(!bytes.includes(secret));
});

test("Pi refuses non-subscription, blocked, redirected, unsafe or ambiguous catalogs", async (t) => {
  const f = await setup(t);
  for (const state of [
    { key: true },
    { paid: true },
    { source: "runtime" },
    { plan: "team" },
    { spent: true },
    { limited: true },
    { block: "usage" },
    { tools: ["bash"] },
    { url: "https://example.invalid" },
    { ids: ["gpt-6-luna", "gpt-6-luna"] },
    { ids: ["other"] },
  ]) {
    f.change(state);
    assert.deepEqual(await f.send(preview), { status: "denied" }, JSON.stringify(state));
  }
  f.change({});
  f.login("other");
  assert.equal((await f.send(preview)).status, "denied");
  f.login("test-user", { env: { OTHER: "!echo unsafe" } });
  assert.equal((await f.send(preview)).status, "denied");
  f.login();
  chmodSync(f.entry.home + "/.pi/agent/auth.json", 0o644);
  assert.equal((await f.send(preview)).status, "denied");
  assert.deepEqual(f.jobs(), []);
});

test("Pi rejects stale confirmations after rotation, catalog changes or revocation", async (t) => {
  const f = await setup(t);
  const first = confirm(await f.send(preview));
  f.entry.generation++;
  f.saveAccounts();
  assert.equal((await f.send(first)).status, "denied");
  const second = confirm(await f.send(preview));
  f.change({ window: 32000 });
  assert.equal((await f.send(second)).status, "denied");
  const third = confirm(await f.send(preview));
  f.saveAccounts([]);
  assert.equal((await f.send(third)).status, "denied");
  assert.deepEqual(f.jobs(), []);
});

test("Pi withholds conflicting or absent provider evidence and never resubmits", async (t) => {
  const f = await setup(t);
  const states = [
    { missing: true },
    { absent: true },
    { served: "other" },
    { alias: "other" },
    { header: true },
    { tier: "priority" },
    { tier: "auto" },
    { untiered: true },
    { pending: "priority" },
    { count: 0 },
    { wrongId: true },
    { stale: true },
    { duplicate: true },
    { tool: true },
    { substitute: "other" },
    { stop: "length" },
    { failure: true },
    { retry: true },
    { disconnect: true },
    { switch: true },
    { revoke: true },
  ];
  for (const state of states) {
    f.change(state);
    const action = confirm(await f.send(preview));
    assert.deepEqual(await f.send(action), { status: "unconfirmed" }, JSON.stringify(state));
    assert.equal((await f.send(action)).status, "denied");
  }
  assert.equal(f.jobs().length, states.length);
  assert.equal(readFileSync(f.path("calls")).length, states.length);
});

test("Pi blocks credential swaps and injected tools before provider dispatch", async (t) => {
  const f = await setup(t);
  for (const state of [{ swap: true }, { inject: true }]) {
    f.change(state);
    assert.deepEqual(await f.send(confirm(await f.send(preview))), { status: "unconfirmed" });
  }
  assert.ok(!existsSync(f.path("calls")));
});

test("Pi worker configuration rejects mixed paths, duplicate bindings and unknown IDs", async (t) => {
  const f = await setup(t);
  await f.stop();
  const open = () => createPiService(f.path("worker.json"));
  f.save("worker.json", { ...f.config, codexPath: f.config.piPath });
  assert.throws(open);
  f.save("worker.json", f.config);
  f.saveAccounts([f.entry, f.entry]);
  assert.throws(open);
  f.entry.includedModels = ["other"];
  f.saveAccounts();
  assert.throws(open);
});
