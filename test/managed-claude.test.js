import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fixture } from "../benchmark/managed-fixture.mjs";
import { createClaudeService } from "@rajveerx11/smart-model-router/managed-claude";
import { executeManaged } from "@rajveerx11/smart-model-router/execution";

const preview = {
  action: "preview",
  text: "Draft a supplier email to PrivateRecipient about a delayed shipment.",
};
const confirm = (offer) => ({ action: "confirm", ticket: offer.ticket, model: "anthropic/sonnet" });
const cli = `#!${process.execPath}
const fs = require("node:fs");
const home = process.env.HOME;
const args = process.argv.slice(2);
const file = home + "/login.json";
const login = JSON.parse(fs.readFileSync(file));
if (process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_CONFIG_DIR || fs.readdirSync(".").length) process.exit(1);
if (args.join(" ") === "auth status --json") {
  console.log(JSON.stringify(login));
} else {
  const text = fs.readFileSync(0,"utf8");
  fs.appendFileSync(home+"/jobs", JSON.stringify({args,text,cwd:process.cwd()})+"\\n");
  if (login.switch) fs.writeFileSync(file,JSON.stringify({...login,email:"switched@example.test"}));
  const id = args[args.indexOf("--model")+1];
  console.log(JSON.stringify({type:"result",subtype:"success",is_error:false,stop_reason:"end_turn",
    result:"PrivateReply",num_turns:login.turns ?? 1,usage:{output_tokens:login.output ?? 5},
    modelUsage:login.usage ?? {[id]:{inputTokens:4,outputTokens:5}}}));
}
`;

async function setup(t) {
  const f = await fixture();
  let service;
  const stop = async () => {
    if (service?.server.listening) await new Promise((resolve) => service.server.close(resolve));
  };
  t.after(async () => {
    await stop();
    await f.close();
  });
  const worker = {
    serverFile: "server.json",
    accountsFile: "accounts.json",
    auditFile: "audit.sqlite",
    retentionDays: 2,
    claudePath: f.path("claude"),
  };
  f.save("worker.json", worker);
  writeFileSync(worker.claudePath, cli, { mode: 0o700 });
  const accounts = { organization: f.roster.organization, accounts: [] };
  const login = {
    loggedIn: true,
    authMethod: "claude.ai",
    apiProvider: "firstParty",
    subscriptionType: "team",
    orgId: "tenant",
    storedClaudeAiLogin: true,
    storedLoginOrganizationUuid: "tenant",
  };
  for (const member of f.roster.members) {
    member.executionProjects = ["launch"];
    const home = f.path(member.team);
    mkdirSync(home + "/.claude", { recursive: true });
    f.save(member.team + "/login.json", {
      ...login,
      configDirectory: home + "/.claude",
      email: member.team + "@example.test",
    });
    const pin = JSON.parse(
      execFileSync(process.execPath, ["dist/cli.js", "claude-identity", worker.claudePath, home]),
    );
    assert.deepEqual(Object.keys(pin).sort(), ["identity", "subscriptionType"]);
    assert.match(pin.identity, /^[a-f0-9]{64}$/);
    accounts.accounts.push({
      ...pin,
      home,
      fingerprint256: member.fingerprint256,
      generation: 1,
      includedModels: [
        { alias: "haiku", id: "claude-haiku-4-5-20251001" },
        { alias: "sonnet", id: "claude-sonnet-4-6" },
      ],
    });
  }
  f.save("members.json", f.roster);
  const save = () => f.save("accounts.json", accounts);
  save();
  const start = async () => {
    service = createClaudeService(f.path("worker.json"));
    service.server.listen(service.port, service.host);
    await once(service.server, "listening");
  };
  await start();
  const send = (action, name = "marketing") =>
    executeManaged(
      f.client(name, {
        endpoint: "https://127.0.0.1:" + service.server.address().port,
      }),
      action,
    );
  const jobs = (name = "marketing") => {
    const path = f.path(name + "/jobs");
    return existsSync(path)
      ? readFileSync(path, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
      : [];
  };
  const change = (updates) =>
    f.save("marketing/login.json", {
      ...login,
      email: "marketing@example.test",
      configDirectory: f.path("marketing/.claude"),
      ...updates,
    });
  return { ...f, send, start, stop, accounts, save, jobs, change, audit: () => service.audit() };
}

test("managed Claude runs the chosen exact model once in the employee's home with no inherited key or tools", async (t) => {
  const f = await setup(t);
  const old = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "never-forward";
  t.after(() => {
    if (old === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = old;
  });
  const offer = await f.send(preview);
  assert.equal(offer.result.model, "anthropic/haiku");
  assert.deepEqual(f.jobs(), []);
  assert.equal((await f.send(confirm(offer), "engineering")).status, "denied");
  assert.deepEqual(await f.send(confirm(offer)), {
    status: "completed",
    model: "anthropic/sonnet",
    output: "PrivateReply",
  });
  assert.equal((await f.send(confirm(offer))).status, "denied");
  assert.equal(f.jobs().length, 1);
  assert.equal(f.jobs("engineering").length, 0);
  const [{ args, text, cwd }] = f.jobs();
  assert.equal(text, preview.text);
  assert.equal(existsSync(cwd), false);
  assert.equal(args.includes(text), false);
  for (const flag of [
    "-p",
    "--safe-mode",
    "--disable-slash-commands",
    "--strict-mcp-config",
    "--no-session-persistence",
  ])
    assert.ok(args.includes(flag));
  for (const [flag, value] of [
    ["--model", "claude-sonnet-4-6"],
    ["--tools", ""],
    ["--permission-mode", "dontAsk"],
    ["--permission-prompts", "none"],
  ])
    assert.equal(args[args.indexOf(flag) + 1], value);
  const second = await f.send(preview, "engineering");
  assert.equal((await f.send(confirm(second), "engineering")).status, "completed");
  assert.equal(f.jobs("engineering").length, 1);
});

test("rotation, revocation and an account or plan change invalidate pending choices", async (t) => {
  const f = await setup(t);
  const offer = await f.send(preview);
  f.accounts.accounts[0].generation++;
  f.save();
  assert.equal((await f.send(confirm(offer))).status, "denied");
  for (const update of [
    { subscriptionType: "pro" },
    { email: "another@example.test" },
    { orgId: "wrong" },
    { storedClaudeAiLogin: false },
    { authMethod: "apiKey" },
    { configDirectory: f.path("engineering/.claude") },
  ]) {
    const fresh = await f.send(preview);
    f.change(update);
    assert.equal((await f.send(confirm(fresh))).status, "denied");
    f.change({});
  }
  const fresh = await f.send(preview);
  f.accounts.accounts.shift();
  f.save();
  assert.equal((await f.send(confirm(fresh))).status, "denied");
  assert.deepEqual(f.jobs(), []);
});

test("provider rejects duplicate bindings, ambiguous models and organization changes", async (t) => {
  const f = await setup(t);
  const [first, second] = f.accounts.accounts;
  for (const key of ["home", "identity", "fingerprint256"]) {
    f.accounts.accounts[1] = { ...second, [key]: first[key] };
    f.save();
    assert.equal((await f.send(preview)).status, "denied");
  }
  f.accounts.accounts[1] = second;
  for (const models of [
    [{ alias: "haiku", id: "claude-opus-4-6" }],
    Array(2).fill(first.includedModels[0]),
  ]) {
    f.accounts.accounts[0] = { ...first, includedModels: models };
    f.save();
    assert.equal((await f.send(preview)).status, "denied");
  }
  f.accounts.accounts[0] = first;
  f.accounts.organization = "other";
  f.save();
  assert.equal((await f.send(preview)).status, "denied");
  assert.throws(() => createClaudeService(f.path("worker.json")), /organization mismatch/);
});

test("an unexpected model, mixed usage or a mid-run account switch withholds output without retry", async (t) => {
  const f = await setup(t);
  const tokens = { inputTokens: 4, outputTokens: 5 };
  const updates = [
    { usage: { "claude-sonnet-4-5": tokens } },
    { usage: { "claude-sonnet-4-6": tokens, other: tokens } },
    { usage: { "claude-sonnet-4-6": {} } },
    { usage: { "claude-sonnet-4-6": { ...tokens, outputTokens: 0 } } },
    { usage: {} },
    { turns: 2 },
    { output: 6 },
    { switch: true },
  ];
  for (const update of updates) {
    f.change(update);
    const offer = await f.send(preview);
    assert.deepEqual(await f.send(confirm(offer)), { status: "unconfirmed" });
    assert.equal((await f.send(confirm(offer))).status, "denied");
  }
  assert.equal(f.jobs().length, updates.length);
});

test("private audit survives restart without task, answer, ticket or account data and purges expired events", async (t) => {
  const f = await setup(t);
  const offer = await f.send(preview);
  assert.equal((await f.send(confirm(offer))).status, "completed");
  const pending = await f.send(preview);
  const events = f.audit();
  assert.deepEqual(
    events.map((e) => e.status),
    ["offered", "submitted", "completed", "offered"],
  );
  await f.stop();
  const path = f.path("audit.sqlite");
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const raw = readFileSync(path).toString();
  for (const value of [
    "Private",
    offer.ticket,
    pending.ticket,
    "@example.test",
    f.accounts.accounts[0].identity,
    f.roster.members[0].fingerprint256,
  ])
    assert.ok(!raw.includes(value));
  const db = new DatabaseSync(path);
  db.prepare("UPDATE events SET at=? WHERE status='submitted'").run(Date.now() - 3 * 86400000);
  db.close();
  await f.start();
  assert.deepEqual(
    f.audit(),
    events.filter((e) => e.status !== "submitted"),
  );
  assert.equal((await f.send(confirm(pending))).status, "denied");
  assert.equal(f.jobs().length, 1);
});

test("audit write failures block dispatch and suppress unrecorded completions", async (t) => {
  const f = await setup(t);
  const db = new DatabaseSync(f.path("audit.sqlite"));
  t.after(() => db.close());
  for (const [status, expected] of [
    ["submitted", "denied"],
    ["completed", "unconfirmed"],
  ]) {
    const offer = await f.send(preview);
    db.exec(
      `CREATE TRIGGER fail BEFORE INSERT ON events WHEN NEW.status='${status}' BEGIN SELECT RAISE(ABORT,'unavailable'); END`,
    );
    assert.deepEqual(await f.send(confirm(offer)), { status: expected });
    assert.equal(f.jobs().length, status === "submitted" ? 0 : 1);
    db.exec("DROP TRIGGER fail");
  }
});

test("a failed audit maintenance check consumes the ticket before recovery", async (t) => {
  const f = await setup(t);
  const offer = await f.send(preview);
  const db = new DatabaseSync(f.path("audit.sqlite"));
  try {
    db.exec("CREATE TRIGGER fail BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT,'unavailable'); END");
    db.exec("UPDATE events SET at=0");
    assert.deepEqual(await f.send(confirm(offer)), { status: "denied" });
    db.exec("DROP TRIGGER fail");
    assert.deepEqual(await f.send(confirm(offer)), { status: "denied" });
    assert.equal(f.jobs().length, 0);
  } finally {
    db.close();
  }
});
