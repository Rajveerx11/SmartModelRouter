import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { executeManaged } from "@rajveerx11/smart-model-router/execution";
import { createCodexService } from "@rajveerx11/smart-model-router/managed-codex";
import { fixture } from "../benchmark/managed-fixture.mjs";

const preview = {
  action: "preview",
  text: "Draft a supplier email to PrivateRecipient about a delayed shipment.",
};
const luna = "gpt-6-luna";
const sol = "gpt-6.1-sol";
const confirm = (offer, id = luna) => ({
  action: "confirm",
  ticket: offer.ticket,
  model: "openai-codex/" + id,
});

// The worker launches this function as a separate executable over real stdio pipes.
function fakeServer() {
  const fs = require("node:fs");
  const home = process.env.HOME;
  const cwd = process.cwd();
  const dir = process.env.CODEX_HOME;
  const args = process.argv.slice(2);
  if (
    dir !== home + "/.codex" ||
    process.env.PATH !== "/usr/bin:/bin" ||
    process.env.OPENAI_API_KEY ||
    fs.readdirSync(cwd).length ||
    args.slice(0, 3).join(" ") !== "app-server --stdio --strict-config"
  )
    process.exit(1);
  const config = {
    mcp_servers: {},
    plugins: {},
    model_providers: {},
    features: {},
    history: {},
    chatgpt_base_url: "https://chatgpt.com/backend-api/",
  };
  for (let i = 3; i < args.length; i += 2) {
    if (args[i] !== "-c") process.exit(2);
    const [key, value] = args[i + 1].split("=");
    const parts = key.split(".");
    (parts.length === 1 ? config : config[parts[0]])[parts.at(-1)] = JSON.parse(value);
  }
  const state = JSON.parse(fs.readFileSync(home + "/state.json"));
  const send = (value) => console.log(JSON.stringify(value));
  const context = { threadId: "thread", turnId: "turn" };
  const notify = (method, params) => send({ method, params: { ...context, ...params } });
  let thread,
    submitted = false,
    reads = 0;
  require("node:readline")
    .createInterface({ input: process.stdin })
    .on("line", (line) => {
      const { id, method, params: p } = JSON.parse(line);
      const result = (result) => send({ id, result });
      switch (method) {
        case "initialize":
          return result({ codexHome: state.wrongHome ? "/other" : dir });
        case "initialized":
          return;
        case "account/read":
          return result({
            account: { type: state.type ?? "chatgpt", planType: state.plan ?? "pro" },
            userId: submitted && state.switch ? "changed" : state.user,
          });
        case "account/rateLimits/read":
          return result({
            ordinaryUsageAllowed: state.allowed ?? true,
            accountId: state.account ?? "workspace",
            rateLimits: { spendControlReached: state.spent ?? false, rateLimitReachedType: null },
          });
        case "config/read":
          if (p.cwd !== cwd) process.exit(3);
          if (state.shell) config.features.shell_tool = true;
          return result({ config });
        case "configRequirements/read":
          return result({ requirements: null });
        case "modelProvider/capabilities/read":
          return result({ webSearch: true });
        case "mcpServerStatus/list":
          return result({ data: state.mcp ? [{}] : [], nextCursor: null });
        case "model/list":
          return result({
            nextCursor: null,
            data: ["gpt-6-luna", "gpt-6.1-sol", "gpt-6.3-astra"].map((model) => ({
              model,
              hidden: state.hidden === model,
              isDefault: false,
              inputModalities: ["text"],
              defaultServiceTier: state.paid === model ? "priority" : null,
            })),
          });
        case "thread/start":
          thread = p;
          if (state.revoke)
            fs.writeFileSync(
              home + "/../members.json",
              JSON.stringify({ organization: "northwind", members: [] }),
            );
          return result({
            thread: {
              id: "thread",
              model: p.model,
              modelProvider: "openai",
              ephemeral: !state.persist,
              cwd,
              path: null,
              environments: [],
            },
            model: state.other ? "gpt-6.3-astra" : p.model,
            modelProvider: "openai",
            serviceTier: state.fast ? "priority" : null,
            cwd,
            approvalPolicy: p.approvalPolicy,
            instructionSources: [],
            sandbox: { type: "readOnly", networkAccess: !!state.network },
          });
        case "turn/start":
          fs.appendFileSync(home + "/jobs", JSON.stringify({ thread, turn: p, cwd, args }) + "\n");
          submitted = true;
          if (state.disconnect) process.exit(0);
          if (state.receipt) {
            if (!thread.experimentalRawEvents || process.env.LOG_FORMAT !== "json") process.exit(7);
            const usage = { inputTokens: 10, outputTokens: 10, totalTokens: 20 };
            const diagnostic = {
              target: "codex_core::session",
              level: "INFO",
              fields: { message: "server reported model " + thread.model + " (matches requested model)" },
              spans: [
                {
                  name: "turn",
                  "thread.id": "thread",
                  "turn.id": state.stale ? "old" : "turn",
                  model: thread.model,
                },
              ],
            };
            if (state.mismatch) {
              diagnostic.level = "WARN";
              diagnostic.fields.message =
                "server reported model other while requested model was " + thread.model;
            }
            if (state.spoof)
              notify("item/completed", {
                item: {
                  type: "agentMessage",
                  phase: "commentary",
                  text: JSON.stringify(diagnostic),
                },
              });
            else console.error(JSON.stringify(diagnostic));
            notify("rawResponse/completed", {
              responseId: "response",
              usage,
              turnId: state.otherTurn ? "old" : "turn",
            });
            if (state.extra) notify("rawResponse/completed", { responseId: "second", usage });
            const total = state.badTotals ? { ...usage, inputTokens: 12, totalTokens: 22 } : usage;
            if (!state.omitTotals)
              notify("thread/tokenUsage/updated", { tokenUsage: { last: total, total } });
          }
          if (state.approval)
            return send({ id, method: "item/commandExecution/requestApproval", params: {} });
          if (state.settings) notify("thread/settings/updated", { threadSettings: { model: "other" } });
          if (state.reroute) notify("model/rerouted", {});
          if (state.tool) notify("item/started", { item: { type: "commandExecution" } });
          notify("item/completed", {
            item: { type: "agentMessage", phase: "commentary", text: "Do not return" },
          });
          notify("item/completed", {
            item: { type: "agentMessage", phase: "final_answer", text: "PrivateReply" },
          });
          notify("turn/completed", {
            turn: { id: "turn", status: state.failed ? "failed" : "completed", error: null, items: [] },
          });
          return result({ turn: { id: state.wrongTurn ? "other" : "turn", status: "inProgress" } });
        case "account/usage/read": {
          if (state.delayed && !reads++) return result({ threadUsage: null });
          if (state.missing) return result({});
          if (state.unavailable) return result({ threadUsage: null });
          const models = state.usage ?? [thread.model];
          return result({
            threadUsage: {
              threadId: state.wrongThread ? "other" : p.threadId,
              groups: models.map((model) => ({
                model,
                outputTokens: 10,
                totalTokens: state.badReport ? 21 : 20,
                speed: state.speed ?? null,
              })),
            },
          });
        }
        default:
          process.exit(5);
      }
    });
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
  const codexPath = f.path("codex");
  writeFileSync(codexPath, "#!" + process.execPath + "\n(" + fakeServer.toString() + ")()\n", {
    mode: 0o700,
  });
  f.save("worker.json", {
    serverFile: "server.json",
    accountsFile: "accounts.json",
    auditFile: "audit.sqlite",
    retentionDays: 1,
    codexPath,
  });
  const accounts = { organization: f.roster.organization, accounts: [] };
  const change = (state, team = "marketing") =>
    f.save(team + "/state.json", { user: team + "-private", ...state });
  for (const member of f.roster.members) {
    member.executionProjects = ["launch"];
    const home = f.path(member.team);
    mkdirSync(home + "/.codex", { recursive: true });
    change({}, member.team);
    const pin = JSON.parse(
      execFileSync(process.execPath, ["dist/cli.js", "codex-identity", codexPath, home]),
    );
    assert.deepEqual(Object.keys(pin).sort(), ["identity", "subscriptionType"]);
    assert.match(pin.identity, /^[a-f0-9]{64}$/);
    accounts.accounts.push({
      ...pin,
      home,
      fingerprint256: member.fingerprint256,
      generation: 1,
      includedModels: [luna, sol],
    });
  }
  f.save("members.json", f.roster);
  const saveAccounts = () => f.save("accounts.json", accounts);
  saveAccounts();
  const start = async () => {
    worker = createCodexService(f.path("worker.json"));
    worker.server.listen(0, worker.host);
    await once(worker.server, "listening");
  };
  await start();
  const send = (action, name = "marketing", project = "launch") =>
    executeManaged(
      f.client(name, { project, endpoint: "https://127.0.0.1:" + worker.server.address().port }),
      action,
    );
  const jobs = (name = "marketing") => {
    const path = f.path(name + "/jobs");
    return existsSync(path)
      ? readFileSync(path, "utf8")
          .trim()
          .split("\n")
          .map((s) => JSON.parse(s))
      : [];
  };
  return { ...f, accounts, saveAccounts, send, change, jobs, start, stop, audit: () => worker.audit() };
}

test("Codex binds a one-use offer to the employee and runs only the confirmed text on a clean thread", async (t) => {
  const old = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "do-not-forward";
  t.after(() => {
    if (old === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = old;
  });
  const f = await setup(t);
  const cancelled = await f.send(preview);
  assert.equal((await f.send({ action: "cancel", ticket: cancelled.ticket })).status, "cancelled");
  assert.equal((await f.send(confirm(cancelled))).status, "denied");
  const offer = await f.send(preview);
  assert.equal(offer.result.model, "openai-codex/" + luna);
  assert.deepEqual(offer.result.alternatives, ["openai-codex/" + sol]);
  const choice = confirm(offer, sol);
  assert.equal((await f.send(choice, "engineering")).status, "denied");
  assert.deepEqual(f.jobs(), []);
  assert.deepEqual(await f.send(choice), {
    status: "completed",
    model: choice.model,
    output: "PrivateReply",
  });
  assert.equal((await f.send(choice)).status, "denied");
  assert.equal(f.jobs().length, 1);
  assert.deepEqual(f.jobs("engineering"), []);
  const [{ thread, turn, cwd, args }] = f.jobs();
  assert.equal(thread.ephemeral, true);
  assert.equal(thread.model, sol);
  assert.equal(thread.allowProviderModelFallback, false);
  assert.equal(thread.sandbox, "read-only");
  assert.deepEqual(thread.environments, []);
  assert.deepEqual(thread.dynamicTools, []);
  assert.equal(turn.approvalPolicy, "never");
  assert.equal(turn.serviceTierForTurn, "default");
  assert.deepEqual(turn.sandboxPolicy, { type: "readOnly", networkAccess: false });
  assert.equal(turn.model, sol);
  assert.equal(turn.input[0].text, preview.text);
  assert.ok(!existsSync(cwd) && !args.join(" ").includes(preview.text));
});

test("Codex rejects identity, generation, eligibility and visible catalog changes before submission", async (t) => {
  const f = await setup(t);
  const offer = await f.send(preview);
  f.accounts.accounts[0].generation++;
  f.saveAccounts();
  assert.equal((await f.send(confirm(offer))).status, "denied");
  for (const value of [
    { user: "other" },
    { plan: "team" },
    { type: "apiKey" },
    { account: "other" },
    { wrongHome: true },
    { allowed: false },
    { spent: true },
    { shell: true },
    { mcp: true },
    { hidden: luna },
    { paid: luna },
  ]) {
    const next = await f.send(preview);
    f.change(value);
    assert.equal((await f.send(confirm(next))).status, "denied");
    f.change({});
  }
  assert.deepEqual(f.jobs(), []);
});

test("Codex refuses unsafe thread settings and access revoked while the thread opens", async (t) => {
  const f = await setup(t);
  for (const state of [
    { other: true },
    { network: true },
    { persist: true },
    { fast: true },
    { revoke: true },
  ]) {
    f.change(state);
    const reply = await f.send(confirm(await f.send(preview)));
    assert.equal(reply.status, "unconfirmed");
  }
  assert.deepEqual(f.jobs(), []);
});

test("Codex withholds output on reroute, failed or mismatched turns, tools, disconnect or account switch", async (t) => {
  const f = await setup(t);
  const states = [
    { settings: true },
    { reroute: true },
    { failed: true },
    { wrongTurn: true },
    { tool: true },
    { approval: true },
    { disconnect: true },
    { switch: true },
  ];
  for (const state of states) {
    f.change(state);
    const action = confirm(await f.send(preview));
    assert.deepEqual(await f.send(action), { status: "unconfirmed" });
    assert.equal((await f.send(action)).status, "denied");
  }
  assert.equal(f.jobs().length, states.length);
});

test("only one matching usage group can release the answer, even if the report arrives late", async (t) => {
  const f = await setup(t);
  for (const state of [
    { usage: [] },
    { usage: [sol] },
    { usage: [luna, sol] },
    { wrongThread: true },
    { missing: true },
    { speed: "priority" },
  ]) {
    f.change(state);
    assert.deepEqual(await f.send(confirm(await f.send(preview))), { status: "unconfirmed" });
  }
  f.change({ delayed: true });
  assert.equal((await f.send(confirm(await f.send(preview)))).status, "completed");
  assert.equal(f.jobs().length, 7);
});

test("Codex preserves private audit across restart and never dispatches without a submission record", async (t) => {
  const f = await setup(t);
  const offer = await f.send(preview);
  await f.send(confirm(offer));
  await f.stop();
  const path = f.path("audit.sqlite");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const audit = readFileSync(path);
  for (const value of [
    "Private",
    offer.ticket,
    "marketing-private",
    f.accounts.accounts[0].identity,
    f.roster.members[0].fingerprint256,
  ])
    assert.ok(!audit.includes(value));
  await f.start();
  assert.deepEqual(
    f.audit().map((e) => e.status),
    ["offered", "submitted", "completed"],
  );
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "CREATE TRIGGER fail BEFORE INSERT ON events WHEN NEW.status='submitted' BEGIN SELECT RAISE(ABORT,'unavailable'); END",
    );
    assert.equal((await f.send(confirm(await f.send(preview)))).status, "denied");
    assert.equal(f.jobs().length, 1);
  } finally {
    db.close();
  }
});

test("Codex accepts bundled skills but rejects custom skills, config overrides and non-private logins", async (t) => {
  const f = await setup(t);
  mkdirSync(f.path("marketing/.codex/skills/.system"), { recursive: true });
  assert.ok((await f.send(preview)).ticket);
  const login = f.path("marketing/.codex/auth.json");
  f.save("marketing/.codex/auth.json", {});
  chmodSync(login, 0o644);
  assert.equal((await f.send(preview)).status, "denied");
  chmodSync(login, 0o600);
  mkdirSync(f.path("marketing/.codex/skills/custom"));
  assert.equal((await f.send(preview)).status, "denied");
  writeFileSync(f.path("engineering/.codex/config.toml"), 'model_provider="custom"');
  assert.equal((await f.send(preview, "engineering")).status, "denied");
  assert.deepEqual(f.jobs(), []);
});

test("Codex rejects ambiguous pins and unknown or duplicate models", async (t) => {
  const f = await setup(t);
  const [first, second] = f.accounts.accounts;
  for (const key of ["identity", "home", "fingerprint256"]) {
    f.accounts.accounts[1] = { ...second, [key]: first[key] };
    f.saveAccounts();
    assert.equal((await f.send(preview)).status, "denied");
  }
  f.accounts.accounts[1] = second;
  for (const includedModels of [[luna, luna], ["auto"], ["openai-codex/" + sol], []]) {
    f.accounts.accounts[0] = { ...first, includedModels };
    f.saveAccounts();
    assert.throws(() => createCodexService(f.path("worker.json")));
  }
});

test("Codex never starts a turn for a review-only project, an unapproved model or a pending ticket after restart", async (t) => {
  const f = await setup(t);
  f.roster.members[0].executionProjects.push("press");
  f.save("members.json", f.roster);
  const reviewed = await f.send(preview, "marketing", "press");
  assert.equal(reviewed.result.reviewRequired, true);
  assert.equal(reviewed.ticket, null);
  const denied = await f.send(confirm(await f.send(preview), "gpt-6.3-astra"));
  assert.equal(denied.status, "denied");
  const pending = await f.send(preview);
  await f.stop();
  await f.start();
  assert.equal((await f.send(confirm(pending))).status, "denied");
  assert.deepEqual(f.jobs(), []);
});

test("null usage always withholds output and distinguishes a provider match from assistant text", async (t) => {
  await Promise.all(
    [{}, { spoof: true }, { omitTotals: true }, { receipt: false }].map(async (state) => {
      const f = await setup(t);
      f.change({ receipt: true, unavailable: true, ...state });
      const action = confirm(await f.send(preview));
      const result = await f.send(action);
      assert.deepEqual(result, {
        status: "unconfirmed",
        code: state.spoof || state.omitTotals || state.receipt === false
          ? "MODEL_ATTRIBUTION_UNAVAILABLE"
          : "THREAD_USAGE_UNAVAILABLE",
      });
      assert.equal((await f.send(action)).status, "denied");
      assert.equal(f.jobs().length, 1);
      assert.deepEqual(
        f.audit().map((r) => r.status),
        ["offered", "submitted", result.status],
      );
      assert.ok(!readFileSync(f.path("audit.sqlite")).includes("server reported model"));
    }),
  );
});

test("a server match cannot override conflicting billing, stale turns or absent report fields", async (t) => {
  const f = await setup(t);
  f.change({ receipt: true });
  const action = confirm(await f.send(preview));
  assert.deepEqual(await f.send(action), {
    status: "completed", model: action.model, output: "PrivateReply",
  });
  for (const state of [
    { usage: [sol] },
    { usage: [luna, sol] },
    { speed: "priority" },
    { wrongThread: true },
    { badReport: true },
    { otherTurn: true },
    { stale: true },
    { mismatch: true },
    { extra: true },
    { badTotals: true },
    { missing: true },
  ]) {
    f.change({ receipt: true, ...state });
    assert.deepEqual(await f.send(confirm(await f.send(preview))), { status: "unconfirmed" });
  }
});
