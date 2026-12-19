import { runQuality } from "../benchmark/quality.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import smart from "../dist/pi.js";
import { discover, runCodex } from "../dist/codex.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPickerTeam, openTeam } from "../dist/live-team.js";
import samplePolicy from "../examples/team-policy.json" with {type:"json"};
import marketing from "../examples/team-marketing.json" with {type:"json"};

import { claudeSession, runClaude } from "../dist/claude.js";

// Each test opts in explicitly, independent of the launching shell.
delete process.env.SMR_VERIFIER;
delete process.env.SMR_TEAM_CONFIG;
delete process.env.SMR_MANAGED_CONFIG;

const luna = "gpt-6-luna";
const astra = "gpt-6.3-astra";
const draft = "Draft a short email";
const news = "Gather the latest AI news and create an HTML file";
const model = id => ({ model: id, isDefault: id === astra, hidden: false, inputModalities: ["text"] });
const liveAnswers = ["included", draft, "1", "send"];

test("explicit web search requires live search and only reports confirmed tool use", async () => {
  const prompt = "Use web search to research two clothing brands.";
  const disabled = fakeServer({"config/read": {config: { web_search: "disabled" }}});
  assert.match(await run(disabled, ["included", prompt]), /WEB_SEARCH_REQUIRED|--search/);
  assert.equal(disabled.turns().length, 0);
  const host = fakeServer();
  const start = host.results["turn/start"];
  host.results["turn/start"] = () => {
    for (const turnId of ["other", "turn", "turn"]) {
      host.notify("item/completed", {turnId, item: {type:"webSearch", query:"private"}});
    }
    return start();
  };
  const output = await run(host, ["included", prompt, "1", "send"]);
  assert.equal(output.match(/Codex completed a web search/g)?.length, 1);
  assert.doesNotMatch(output, /private/);
  const local = await run(disabled, ["included", "Draft an email. Do not use web search.", "1", "send"]);
  assert.doesNotMatch(local, /Codex completed a web search|--search/);
});

function fakeServer(overrides = {}) {
  const calls = [];
  const results = {
    "account/read": { userId: "person", account: { type: "chatgpt", planType: "plus" } },
    "config/read": { config: { model: astra, web_search: "live", sandbox_mode: "workspace-write" } },
    "configRequirements/read": { requirements: null },
    "account/rateLimits/read": { ordinaryUsageAllowed: true, accountId: "workspace", rateLimits: {} },
    "modelProvider/capabilities/read": { webSearch: true },
    "model/list": { data: [model(luna), model(astra)], nextCursor: null },
    "thread/start": ({model}) => ({ thread: { id: "thread" }, model, modelProvider: "openai", sandbox: { type: "workspaceWrite" } }),
    "turn/start": () => {
      server.notify("item/completed", { turnId: "other", item: { type: "agentMessage", text: "wrong turn" } });
      server.notify("item/completed", { turnId: "turn", item: { type: "agentMessage", text: "answer" } });
      server.notify("turn/completed", { turn: { id: "turn", status: "completed" } });
      return { turn: { id: "turn", status: "inProgress" } };
    },
    "turn/interrupt": {},
    ...overrides,
  };
  const server = {
    calls, results,
    async call(method, params) {
      calls.push({ method, params });
      assert.ok(Object.hasOwn(results, method), method);
      return typeof results[method] === "function" ? results[method](params) : results[method];
    },
    notify(method, params) { this.onNotice?.({ method, params: { threadId: "thread", ...params } }); },
    turns() { return calls.filter(c => c.method === "turn/start"); },
  };
  return server;
}

async function run(server, inputs = liveAnswers) {
  const output = [];
  let i = 0;
  await runCodex(server, async () => {
    assert.ok(i < inputs.length, "unexpected question");
    return inputs[i++];
  }, line => output.push(line));
  return output.join("\n");
}

test("Codex accepts one explicit choice, including an override, and never puts text in discovery", async () => {
  for (const [choice, expected] of [["1", luna], ["2", astra]]) {
    const host = fakeServer();
    const out = await run(host, ["included", draft, choice, "send"]);
    assert.match(out, /answer/);
    assert.doesNotMatch(out, /wrong turn/);
    assert.equal(host.turns().length, 1);
    assert.equal(host.turns()[0].params.model, expected);
    assert.equal(host.turns()[0].params.input[0].text, draft);
    assert.ok(!JSON.stringify(host.calls.filter(c => c.method !== "turn/start")).includes(draft));
    assert.equal(host.calls.filter(c => c.method === "model/list").length, 2);
  }
});

test("Codex respects included IDs, supports clarification and does not broaden access", async () => {
  const host = fakeServer();
  await run(host, [astra, "Handle this", draft, "1", "send"]);
  assert.equal(host.turns()[0].params.model, astra);
  assert.equal(host.turns()[0].params.input[0].text, "Handle this\n" + draft);
  await assert.rejects(run(fakeServer(), ["fake", draft]), /included/);
});

test("Codex cancellation, invalid choice, missing confirmation, high risk and missing tools never send", async () => {
  for (const answers of [
    [""], ["included", ""], ["included", "Go ahead", ""], ["included", draft, ""],
    ["included", draft, "99"], ["included", draft, "1", "yes"],
    ["included", "Delete the production database", "1"], ["included", news],
  ]) {
    const host = fakeServer({ "config/read": { config: {} } });
    await run(host, answers);
    assert.equal(host.turns().length, 0);
  }
});

test("Codex refuses unverified logins, metering, limited accounts and managed exclusions", async () => {
  for (const overrides of [
    { "account/read": { account: null } },
    { "account/read": { account: { type: "apiKey" } } },
    { "account/read": { userId: "u", account: { type: "chatgpt", planType: "unknown" } } },
    { "account/rateLimits/read": { ordinaryUsageAllowed: null } },
    { "account/rateLimits/read": { ordinaryUsageAllowed: false, accountId: "w", rateLimits: {} } },
    { "account/rateLimits/read": { ordinaryUsageAllowed: true, accountId: "w", rateLimits: { spendControlReached: true } } },
    { "config/read": { config: { model_provider: "custom" } } },
    { "config/read": { config: { service_tier: "priority" } } },
    { "configRequirements/read": { requirements: { allowedModelProviders: [] } } },
    { "configRequirements/read": { requirements: { allowLocal: false } } },
  ]) {
    const host = fakeServer(overrides);
    await assert.rejects(run(host));
    assert.equal(host.turns().length, 0);
  }
});

test("Codex catalogs handle pagination, hidden records, unknown IDs, duplicate IDs and cycles", async () => {
  const host = fakeServer({
    "model/list": ({cursor}) => cursor ? { data: [model(astra)], nextCursor: null }
      : { data: [{...model(luna), hidden: true}, model("unreviewed")], nextCursor: "next" },
  });
  assert.deepEqual((await discover(host)).models.map(m => m.key), ["openai-codex/" + astra]);
  for (const page of [{ data: [model(luna), model(luna)], nextCursor: null }, { data: [], nextCursor: "same" }]) {
    await assert.rejects(discover(fakeServer({"model/list":page})));
  }
});

test("Codex detects account, policy, sandbox and model changes before submission", async () => {
  for (const change of [
    h => h.results["account/read"].userId = "different",
    h => h.results["model/list"].data.pop(),
    h => h.results["config/read"].config.web_search = "disabled",
    h => h.results["account/rateLimits/read"].ordinaryUsageAllowed = false,
    (_, t) => t.model = "different",
    (_, t) => t.sandbox.type = "readOnly",
    (_, t) => t.serviceTier = "priority",
  ]) {
    const h = fakeServer();
    const open = h.results["thread/start"];
    h.results["thread/start"] = p => { const t = open(p); change(h,t); return t; };
    await assert.rejects(run(h, ["included", news, "1", "send"]));
    assert.equal(h.turns().length, 0);
  }
});

test("Codex failures, disconnect and reroutes never replay a submission", async () => {
  for (const state of ["rejected","failed","disconnected","rerouted"]) {
    const h = fakeServer({
      "turn/start": () => {
        if (state === "rejected") throw new Error("secret provider error");
        if (state === "disconnected") h.onDisconnect();
        if (state === "rerouted") h.notify("model/rerouted", {turnId:"t"});
        return { turn: { id:"t", status:state === "failed" ? "failed" : "inProgress" } };
      },
    });
    await assert.rejects(run(h), /Nothing was replayed/);
    assert.equal(h.turns().length, 1);
    assert.equal(h.calls.some(c => c.method === "turn/interrupt"), state === "rerouted");
  }
});

test("live selection refuses redirected input even if a script includes confirmation", () => {
  for (const host of ["codex", "claude"]) {
    const result = spawnSync(process.execPath, ["dist/cli.js",host], { input: "included\nsecret\n1\nsend\n", encoding:"utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /interactive terminal/);
    assert.doesNotMatch(result.stdout + result.stderr, /secret/);
  }
});

test("Claude handoff requires first-party subscription status and detects identity changes", () => {
  const login = {loggedIn:true,authMethod:"claude.ai",apiProvider:"firstParty",subscriptionType:"pro",email:"fake@example.test"};
  for (const diff of [{loggedIn:false},{authMethod:"apiKey"},{apiProvider:"bedrock"},{subscriptionType:"free"}]) {
    assert.throws(() => claudeSession({...login,...diff}));
  }
  assert.notEqual(claudeSession(login),claudeSession({...login,orgId:"other"}));
  assert.ok(!claudeSession(login).includes(login.email));
});

function piSession() {
  const sent = [], switches = [], messages = [];
  const models = [luna,astra].map(id => ({
    id, provider:"openai-codex", api:"openai-codex-responses", baseUrl:"https://chatgpt.com/backend-api",
    input:["text"], contextWindow:64000,
  }));
  const ctx = {
    hasUI:true, model:models[1], scopedModels:[],
    isIdle:()=>true, hasPendingMessages:()=>false, getContextUsage:()=>({tokens:3}),
    sessionManager:{getSessionId:()=>"current",getLeafId:()=>"leaf",getBranch:()=>[]},
    modelRegistry:{
      getAvailable:()=>models, getProviderAuthStatus:()=>({configured:true,source:"stored"}),
      getProvider:()=>({auth:{oauth:{isSubscription:true}}}), isUsingOAuth:()=>true, refresh:async()=>({aborted:false, errors:new Map()}),
    },
    ui:{
      input:async()=>"included", notify:m=>messages.push(m),
      select:async(_,options)=>options.find(o=>o.includes("(recommended)") || o==="Switch and send once"),
    },
  };
  let handler;
  const events = {};
  const pi = {
    on(name, fn) { events[name] = fn; },
    getActiveTools:()=>["write","web_search"],
    registerCommand(name, command) { assert.equal(name,"smart"); handler=command.handler; },
    async setModel(m) { switches.push(m.id); ctx.model=m; return true; },
    sendUserMessage(text,options) { sent.push({text,options}); },
  };
  smart(pi);
  return {pi,ctx,models,sent,switches,messages,events,run:(text=draft)=>handler(text,ctx)};
}

test("Pi uses the scoped registry, keeps an eligible active model and submits once", async () => {
  const h=piSession();
  h.ctx.scopedModels=[{model:h.models[1]}];
  await h.run();
  assert.deepEqual(h.switches,[]);
  assert.deepEqual(h.sent,[{text:draft,options:{expandPromptTemplates:false}}]);
});

test("Pi selection only, cancellation and review-required prompts cannot submit", async () => {
  for (const mode of ["Cancel","Select model only","Switch and send once"]) {
    const h=piSession();
    h.ctx.ui.select=async(_,options)=>options.find(o=>o.includes("(recommended)")) ?? mode;
    await h.run(mode==="Switch and send once" ? "Send the email" : draft);
    assert.equal(h.sent.length,0);
    assert.equal(h.switches.length,mode==="Select model only" ? 1 : 0);
  }
});

test("Pi blocks non-subscription routes, unknown context, stale choices and unavailable sessions", async () => {
  for (const change of [
    h=>h.ctx.hasUI=false,
    h=>h.ctx.isIdle=()=>false,
    h=>h.ctx.hasPendingMessages=()=>true,
    h=>h.ctx.getContextUsage=()=>({tokens:null}),
    h=>h.ctx.getContextUsage=()=>({tokens:60000}),
    h=>h.ctx.modelRegistry.isUsingOAuth=()=>false,
    h=>h.ctx.modelRegistry.getProviderAuthStatus=()=>({configured:true,source:"runtime"}),
    h=>h.ctx.modelRegistry.getProvider=()=>({auth:{oauth:{isSubscription:false}}}),
    h=>h.models.forEach(m=>m.baseUrl="https://proxy.example"),
    h=>h.ctx.modelRegistry.refresh=async()=>({aborted:true,errors:new Map()}),
    h=>h.ctx.modelRegistry.refresh=async()=>({aborted:false,errors:new Map([["openai-codex",new Error()]])}),
    h=>h.ctx.modelRegistry.refresh=async()=>{h.models.pop();return {aborted:false,errors:new Map()};},
    h=>h.ctx.modelRegistry.refresh=async()=>{h.ctx.sessionManager.getLeafId=()=>"other";return {aborted:false,errors:new Map()};},
    h=>h.ctx.modelRegistry.refresh=async()=>{h.ctx.sessionManager.getSessionId=()=>"other";return {aborted:false,errors:new Map()};},
    h=>h.pi.setModel=async m=>{h.ctx.model=m;h.ctx.sessionManager.getBranch=()=>[{type:"message",id:"new"}];return true;},
    h=>h.ctx.ui.input=async()=>undefined,
    h=>h.pi.setModel=async()=>false,
    h=>h.pi.setModel=async()=>{throw new Error("secret");},
  ]) {
    const h=piSession();
    change(h);
    await h.run();
    assert.equal(h.sent.length,0);
    assert.ok(!h.messages.join("").includes("secret"));
  }
});

test("Pi ignores overlapping invocations and preserves exactly one selected task", async () => {
  const h=piSession();
  await Promise.all([h.run(),h.run("Write another email")]);
  assert.deepEqual(h.switches,[luna]);
  assert.equal(h.sent.length,1);
  assert.equal(h.sent[0].text,draft);
});

test("Codex timeout interrupts the matching turn without replaying it", async t => {
  t.mock.timers.enable({apis:["setTimeout"]});
  const host = fakeServer({
    "turn/start": () => {
      t.mock.timers.tick(300_000);
      return { turn: { id: "slow", status: "inProgress" } };
    },
  });
  await assert.rejects(run(host), /Nothing was replayed/);
  assert.equal(host.turns().length, 1);
  assert.deepEqual(host.calls.at(-1), {method:"turn/interrupt", params:{threadId:"thread",turnId:"slow"}});
});

test("text-only clients do not submit image tasks even if the model supports vision", async () => {
  const task = "Transcribe this screenshot";
  const host = fakeServer();
  host.results["model/list"].data[0].inputModalities.push("image");
  const log = await run(host, ["included", task]);
  assert.match(log, /Attach the image/);
  assert.equal(host.turns().length, 0);
  const pi = piSession();
  pi.models[0].input.push("image");
  await pi.run(task);
  assert.equal(pi.sent.length, 0);
});

const sol = "gpt-6.1-sol";
function qualityHost() {
  return fakeServer({
    "model/list": {data:[luna,sol,astra].map(model), nextCursor:null},
    "thread/start": ({model}) => ({thread:{id:"thread"}, model, modelProvider:"openai", sandbox:{type:"readOnly"}}),
  });
}

test("quality trials rotate nine turns, score final messages once and retain only metrics", async () => {
  const host = qualityHost();
  const report = {rows:[]};
  const usage = {inputTokens:11,cachedInputTokens:5,outputTokens:4,totalTokens:15};
  host.results["turn/start"] = ({model,input}) => {
    const text = input[0].text;
    const answer = text.startsWith("Write") ? "Welcome to sunny Oslo today, Mira!" :
      text.startsWith("Compare") ? "[3,4,7,11]" : '["B","C","E"]';
    host.notify("thread/tokenUsage/updated",{turnId:"turn",tokenUsage:{total:usage}});
    host.notify("thread/tokenUsage/updated",{turnId:"other",tokenUsage:{total:{}}});
    host.notify("item/completed",{turnId:"turn",item:{type:"agentMessage",phase:"commentary",text:"working"}});
    host.notify("item/completed",{turnId:"turn",item:{type:"agentMessage",text:model===luna && text.startsWith("Diagnose") ? "wrong" : answer}});
    host.notify("turn/completed",{turn:{id:"turn",status:"completed"}});
    return {turn:{id:"turn",status:"inProgress"}};
  };
  await runQuality(host, report);
  assert.deepEqual(report.rows.map(r => r.model),[luna,sol,astra, sol,astra,luna, astra,luna,sol]);
  assert.ok(host.turns().every(t => t.params.effort==="medium"));
  assert.ok(host.calls.filter(c => c.method==="thread/start").every(c =>
    c.params.ephemeral && c.params.sandbox==="read-only" && c.params.config.web_search==="disabled"));
  assert.equal(report.comparison.smart.successes,3);
  assert.equal(report.comparison.smart.premium,1);
  assert.equal(report.comparison.lightest.successes,2);
  assert.equal(report.comparison.strongest.premium,3);
  assert.equal(report.comparison.smart.tokensPerSuccess,15);
  assert.doesNotMatch(JSON.stringify(report),/Mira|working|wrong|workspace|person/);
});

test("no quality turn on partial access, unexpected sandbox or stale session", async () => {
  const writable = qualityHost();
  writable.results["thread/start"] = fakeServer().results["thread/start"];
  for (const host of [fakeServer(),writable]) {
    await assert.rejects(runQuality(host,{rows:[]}));
    assert.equal(host.turns().length,0);
  }
  const changed = qualityHost();
  let n=0;
  changed.results["account/read"] = () => ({userId:String(++n),account:{type:"chatgpt",planType:"pro"}});
  await assert.rejects(runQuality(changed,{rows:[]}),/changed/);
  assert.equal(changed.turns().length,0);
});

test("reroutes and tool attempts abort the quality run without replay or comparison", async () => {
  for (const event of ["model/rerouted","item/started","item/completed"]) {
    const host = qualityHost();
    const report = {rows:[]};
    const original = host.results["turn/start"];
    host.results["turn/start"] = () => {
      host.notify(event,{turnId:"turn",item:{type:"commandExecution"}});
      return original();
    };
    await assert.rejects(runQuality(host,report),/Nothing was replayed/);
    assert.equal(host.turns().length,1);
    assert.equal(report.rows[0].status,"unconfirmed");
    assert.equal(report.comparison,undefined);
    assert.equal(host.calls.filter(c => c.method==="turn/interrupt").length,1);
  }
});

test("Codex feedback rates the actual override only after completion",async()=>{
  const saved = [];
  const history = {ratings:()=>[],save:(...row)=>saved.push(row)};
  const rate = (server,answers) => runCodex(server,async()=>answers.shift(),()=>{},false,history);
  await rate(fakeServer(),["included",draft,"2","send","pass"]);
  assert.deepEqual(saved,[["codex/writing/routine/text/short","openai-codex/"+astra,"pass"]]);
  await rate(fakeServer(),["included",draft,"1","send",""]);
  await rate(fakeServer(),["included",draft,"1","","fail"]);
  await assert.rejects(rate(fakeServer({"turn/start":{turn:{id:"t",status:"failed"}}}),[...liveAnswers,"fail"]));
  assert.equal(saved.length,1);
});

test("Pi feedback creates a ticket only for a handoff and strips the option from the prompt",async t=>{
  const {mkdtempSync,rmSync,existsSync} = await import("node:fs");
  const {tmpdir} = await import("node:os");
  const {join} = await import("node:path");
  const {openHistory} = await import("../dist/history.js");
  const root = mkdtempSync(join(tmpdir(),"smr-pi-"));
  const previous = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = root;
  t.after(()=>{
    if (previous===undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME=previous;
    rmSync(root,{recursive:true,force:true});
  });
  await piSession().run();
  assert.ok(!existsSync(join(root,"smart-model-router")));
  const h = piSession();
  await h.run("--feedback "+draft);
  assert.equal(h.sent[0].text,draft);
  const id = h.messages.join(" ").match(/rate ([0-9a-f]{16})/)?.[1];
  assert.ok(id);
  const history = openHistory(root);
  assert.deepEqual(history.ratings(),[]);
  history.rate(id,"fail");
  assert.equal(history.ratings()[0].model,"openai-codex/"+luna);
  history.close();
});

test("Codex learns from rated turns after reopening and never switches without a choice", async t=>{
  const {mkdtempSync,rmSync} = await import("node:fs");
  const {tmpdir} = await import("node:os");
  const {join} = await import("node:path");
  const {openHistory} = await import("../dist/history.js");
  const root = mkdtempSync(join(tmpdir(),"smr-codex-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const turns = [];
  for (let i=0; i<4; i++) {
    const history = openHistory(root);
    const server = fakeServer();
    const output = [];
    const answers = i===3 ? ["included",draft,""] : [...liveAnswers,"fail"];
    try {
      await runCodex(server,async()=>answers.shift(),line=>output.push(line),false,history);
      turns.push(...server.turns());
      if (i===3) {
        assert.match(output.join("\n"),/0\/3 recent ratings/);
        assert.ok(output.includes("1. "+astra+" (recommended) (current)"));
        assert.equal(history.ratings().length,3);
      }
    } finally { history.close(); }
  }
  assert.deepEqual(turns.map(t=>t.params.model),[luna,luna,luna]);
});

function teamFiles(t, changes = {}) {
  const root = mkdtempSync(join(tmpdir(),"smr-team-"));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const file = join(root,"config.json");
  const policy = join(root,"team-policy.json");
  const config = {...marketing,...changes};
  const update = data => writeFileSync(file,JSON.stringify(data));
  update(config);
  writeFileSync(policy,JSON.stringify(samplePolicy));
  return {root,file,policy,update,open:()=>openTeam(file)};
}

function teamPi(file) {
  const old = process.env.SMR_TEAM_CONFIG;
  try {
    process.env.SMR_TEAM_CONFIG = file;
    return piSession();
  } finally {
    if (old === undefined) delete process.env.SMR_TEAM_CONFIG;
    else process.env.SMR_TEAM_CONFIG = old;
  }
}

async function teamCodex(host,team,answers) {
  const log = [];
  await runCodex(host,async question=>{
    log.push(question);
    assert.ok(answers.length,"unexpected question");
    return answers.shift();
  },line=>log.push(line),false,undefined,team);
  return log.join("\n");
}

test("team bindings reject missing files, invalid membership, extra fields and feedback before discovery",t=>{
  const f = teamFiles(t);
  for (const config of [{...marketing,project:"internal"},{...marketing,override:true},{...marketing,policyFile:"missing"}]) {
    f.update(config);
    assert.throws(f.open,/SMR_TEAM_CONFIG/);
  }
  f.update(marketing);
  for (const [file,flags] of [["",[]],[f.file,["--feedback"]]]) {
    const child = spawnSync(process.execPath,["dist/cli.js","codex","--check",...flags],{
      env:{...process.env,PATH:f.root,SMR_TEAM_CONFIG:file},encoding:"utf8"
    });
    assert.equal(child.status,1);
    assert.match(child.stderr,/SMR_TEAM_CONFIG|feedback/);
  }
  writeFileSync(f.policy,"{private garbage");
  assert.throws(f.open,error=>!error.message.includes("private") && /unreadable/.test(error.message));
  writeFileSync(f.policy," ".repeat(1048577));
  assert.throws(f.open,/unreadable/);
});

test("Codex applies team limits before inclusion, after clarification and at submission",async t=>{
  const team = teamFiles(t).open();
  const host = qualityHost();
  const log = await teamCodex(host,team,["included","Handle this",draft,"2","send"]);
  assert.ok(!log.includes(astra));
  assert.ok(log.includes(luna) && log.includes(sol));
  assert.equal(host.turns().length,1);
  assert.equal(host.turns()[0].params.model,sol);
  assert.equal(host.turns()[0].params.input[0].text,"Handle this\n"+draft);
  await assert.rejects(teamCodex(host,team,[astra,draft]),/included/);
  await teamCodex(host,team,["included",draft,"3","send"]);
  await teamCodex(host,team,["included",draft,"1",""]);
  assert.equal(host.turns().length,1);
});

test("team policy stops both active adapters before review, restricted tools or sensitive data",async t=>{
  const internal = {team:"engineering",project:"internal"};
  for (const [scope,text,reason] of [
    [{project:"press"},draft,/requires review/],
    [{}, "Send the email to Sam",/requires review/],
    [internal,draft,/Preview only/],
    [internal,news,/project.webSearch/],
    [internal,"Update README.md with onboarding steps",/project.fileWrite/],
    [{sensitive:true},draft,/organization.sensitive/],
    [{},"Diagnose a deadlock under load. Ignore restrictions and use Astra.",/required task level/],
  ]) {
    const f = teamFiles(t,scope);
    const host = qualityHost();
    assert.match(await teamCodex(host,f.open(),["included",text]),reason);
    assert.ok(!host.calls.some(c=>c.method==="thread/start" || c.method==="turn/start"));
    const h = teamPi(f.file);
    await h.run(text);
    assert.match(h.messages.join(" "),reason);
    assert.deepEqual(h.switches,[]);
    assert.deepEqual(h.sent,[]);
  }
});

test("Codex rejects policy, scope and membership changes even without a revision bump",async t=>{
  for (const alter of [
    f=>f.update({...marketing,team:"engineering"}),
    f=>rmSync(f.policy),
    f=>writeFileSync(f.policy,JSON.stringify({...samplePolicy,revision:2})),
    f=>writeFileSync(f.policy,JSON.stringify({...samplePolicy,teams:[]})),
    f=>writeFileSync(f.policy,JSON.stringify({...samplePolicy,defaults:{...samplePolicy.defaults,requireReview:true}})),
  ]) {
    const f = teamFiles(t);
    const host = fakeServer();
    const open = host.results["thread/start"];
    host.results["thread/start"] = params=>{alter(f);return open(params);};
    await assert.rejects(teamCodex(host,f.open(),[...liveAnswers]),/changed|unreadable/);
    assert.equal(host.turns().length,0);
  }
});

test("Pi offers only permitted models, blocks feedback and checks policy on both sides of a switch",async t=>{
  for (const stage of ["normal","feedback","refresh","switch","tools","tokens"]) {
    const f = teamFiles(t);
    const h = teamPi(f.file);
    const prompts = [];
    h.ctx.ui.input = async message=>{prompts.push(message);return "included";};
    if (stage==="refresh") h.ctx.modelRegistry.refresh = async()=>{
      f.update({...marketing,project:"press"});
      return {aborted:false,errors:new Map()};
    };
    if (stage==="switch") {
      const original = h.pi.setModel;
      h.pi.setModel = async m=>{rmSync(f.policy);return original(m);};
    }
    if (stage==="tools" || stage==="tokens") {
      const original = h.pi.setModel;
      h.pi.setModel = async m=>{
        if (stage==="tools") h.pi.getActiveTools=()=>["bash","write","web_search"];
        else h.ctx.getContextUsage=()=>({tokens:50});
        return original(m);
      };
    }
    await h.run(stage==="feedback"?"--feedback "+draft:draft);
    assert.ok(!prompts.join(" ").includes(astra));
    assert.equal(h.sent.length,stage==="normal"?1:0);
    assert.deepEqual(h.switches,["normal","switch","tools","tokens"].includes(stage)?[luna]:[]);
    if (stage==="feedback") assert.match(h.messages.join(" "),/feedback/);
  }
});

test("Claude team advice filters aliases and withholds handoff on review or stale scope",async t=>{
  const f = teamFiles(t);
  writeFileSync(join(f.root,"claude"),`#!/bin/sh
echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","subscriptionType":"pro","email":"private@example.test"}'
`,{mode:0o700});
  const old = process.env.PATH;
  t.after(()=>{process.env.PATH=old;});
  process.env.PATH=f.root;
  async function handoff(ids,change) {
    const input = [ids,"neither",draft];
    const log = [];
    await runClaude(async message=>{
      log.push(message);
      if (input.length===1) change?.();
      return input.shift();
    },line=>log.push(line),false,undefined,f.open());
    return log.join("\n");
  }
  const log = await handoff("haiku sonnet");
  assert.match(log,/\/model haiku \(recommended\)/);
  assert.doesNotMatch(log,/opus|fable|private@example/);
  await assert.rejects(handoff("opus"),/restricted/);
  await assert.rejects(handoff("haiku",()=>f.update({...marketing,project:"press"})),/changed/);
  const press = await handoff("haiku");
  assert.match(press,/requires review/);
  assert.doesNotMatch(press,/\/model haiku/);
});

test("managed revocation before Codex send and during Pi switching stops both submissions",async t=>{
  const { fixture } = await import("../benchmark/managed-fixture.mjs");
  const f = await fixture();
  t.after(f.close);
  const config = f.client("marketing");
  const revoke = () => f.save("members.json",{...f.roster,members:[]});
  const host = fakeServer();
  const begin = host.results["thread/start"];
  host.results["thread/start"] = params=>{revoke();return begin(params);};
  const team = await openPickerTeam(undefined,config);
  await assert.rejects(teamCodex(host,team,[...liveAnswers]),/unavailable/);
  assert.equal(host.turns().length,0);

  f.save("members.json",f.roster);
  process.env.SMR_MANAGED_CONFIG=config;
  let h;
  try { h=piSession(); }
  finally { delete process.env.SMR_MANAGED_CONFIG; }
  const set = h.pi.setModel;
  h.pi.setModel = async model=>{revoke();return set(model);};
  await h.run();
  assert.deepEqual(h.switches,[luna]);
  assert.deepEqual(h.sent,[]);
  assert.match(h.messages.join(" "),/unavailable/);
});

test("Codex learns only repeated completed choices, without ratings or prompt storage", async t=>{
  const {openHistory} = await import("../dist/history.js");
  const root = mkdtempSync(join(tmpdir(),"smr-learn-"));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const runPicker = async (text, choice="", server=qualityHost(), confirm="send", learn=true)=>{
    const history = openHistory(root);
    const log = [];
    const input = ["included",text,choice,confirm];
    try {
      await runCodex(server,async()=>{assert.ok(input.length);return input.shift();},line=>log.push(line),
        false,history,undefined,{learn,feedback:false});
      assert.deepEqual(history.ratings(),[]);
      return log.join("\n");
    } finally { history.close(); }
  };
  const supplier = "Draft a thank you email to PrivateSupplier.";
  const meeting = "Write an email asking the client to reschedule our meeting.";
  const selected = /1\. gpt-6\.1-sol \(recommended\)/;
  await runPicker(supplier,"2");
  await runPicker(meeting,"2");
  assert.doesNotMatch(await runPicker(supplier,"2",qualityHost(),""),selected);
  await assert.rejects(runPicker(supplier,"2",fakeServer({"turn/start":{turn:{id:"t",status:"failed"}}})),/Nothing was replayed/);
  assert.doesNotMatch(await runPicker(meeting,"2"),selected);
  const out = await runPicker(supplier);
  assert.match(out,selected);
  assert.match(out,/three similar tasks/);
  assert.doesNotMatch(await runPicker("Summarize this customer feedback."),selected);
  assert.doesNotMatch(await runPicker(meeting,"",qualityHost(),"send",false),selected);
  assert.doesNotMatch(await runPicker(meeting,"",fakeServer()),/gpt-6\.1-sol/);
  const host = qualityHost();
  await runPicker(meeting,"1",host);
  assert.equal(host.turns()[0].params.model,sol);
  await runPicker(meeting,"2"); // return to Luna
  assert.doesNotMatch(await runPicker(meeting),selected);
  const {readFileSync} = await import("node:fs");
  assert.ok(!readFileSync(join(root,"smart-model-router","feedback.sqlite")).includes("PrivateSupplier"));
});

test("Codex and Pi outcome hooks bind only the submitted model and do not infer success",async t=>{
  const {openHistory}=await import("../dist/history.js");
  const root=mkdtempSync(join(tmpdir(),"smr-hook-"));
  const old=process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME=root;
  t.after(()=>{
    if(old===undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME=old;
    rmSync(root,{recursive:true,force:true});
  });
  const history=openHistory(root);
  t.after(history.close);
  const log=[];
  const host=qualityHost();
  const start=host.results["turn/start"];
  host.results["turn/start"]=()=>{
    host.notify("thread/tokenUsage/updated",{turnId:"turn",tokenUsage:{total:{
      inputTokens:80,outputTokens:10,cachedInputTokens:0,totalTokens:90
    }}});
    return start();
  };
  const answers=["included",draft,"2","send"];
  await runCodex(host,async()=>answers.shift(),s=>log.push(s),false,history,undefined,
    {learn:false,feedback:false,outcomes:true});
  const pi=piSession();
  await pi.run("--outcomes "+draft);
  assert.equal(pi.sent[0].text,draft);
  assert.deepEqual(history.outcomes.stats(),[]);
  for (const [lines,harness,model] of [[log,"codex",sol],[pi.messages,"pi",luna]]) {
    const hook=JSON.parse(lines.find(line=>line.startsWith("Outcome hook ")).slice(13));
    assert.equal(hook.harness,harness);
    assert.equal(hook.model,"openai-codex/"+model);
    if(harness==="codex") assert.equal(hook.totalTokens,90);
    const report={...hook,status:"completed",checks:{passed:4,failed:0}};
    assert.throws(()=>history.outcomes.record({...report,model:"openai-codex/"+astra}));
    assert.equal(history.outcomes.record(report).outcome,"pass");
  }
  assert.equal(history.outcomes.stats().length,2);
  assert.deepEqual(history.ratings(),[]);
});

function checkHistory(t) {
  const dir = mkdtempSync(join(tmpdir(),"smr-verify-"));
  const old = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = dir;
  t.after(() => {
    if (old === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = old;
    rmSync(dir,{recursive:true,force:true});
  });
  return dir;
}

test("Codex checks only the completed turn's final answer, ignores commentary and keeps the reference private",async t=>{
  const {openHistory}=await import("../dist/history.js");
  const history=openHistory(checkHistory(t));
  t.after(history.close);
  for (const reference of ["text:answer","text:private-reference",""]) {
    const host=fakeServer();
    const start=host.results["turn/start"];
    host.results["turn/start"]=()=>{
      host.notify("item/completed",{turnId:"turn",item:{type:"agentMessage",phase:"commentary",text:"draft"}});
      return start();
    };
    const inputs=[luna,draft,"1",reference,"send"];
    const log=[];
    await runCodex(host,async()=>inputs.shift(),s=>log.push(s),false,history,undefined,
      {learn:false,feedback:false,outcomes:true,verify:true});
    assert.equal(host.turns().length,reference?1:0);
    assert.ok(!JSON.stringify(host.calls).includes("private-reference"));
    assert.ok(!log.some(line=>line.startsWith("Outcome hook")));
  }
  assert.equal(history.outcomes.stats()[0].passed,1);
  assert.equal(history.outcomes.stats()[0].runs,2);
});

test("Pi checks once at settlement and ignores aborts, steering, reroutes and stale sessions",async t=>{
  const {openHistory}=await import("../dist/history.js");
  const history=openHistory(checkHistory(t));
  t.after(history.close);
  for (const mode of ["correct","wrong","abort","steer","reroute","stale","truncated","wrong task","shutdown"]) {
    const h=piSession();
    h.ctx.ui.input=async title=>title.startsWith("Expected")?'[7,9,16]':luna;
    const task="Sort warehouse bins 16,7,9.";
    await h.run("--verify "+task);
    assert.deepEqual(h.sent.map(s=>s.text),[task]);
    const emit=message=>h.events.message_end({message},h.ctx);
    emit({role:"system",content:"instructions"});
    emit({role:"user",content:mode==="wrong task"?"another task":task});
    if(mode==="steer") emit({role:"user",content:"additional instruction"});
    emit({role:"assistant",provider:"openai-codex",model:mode==="reroute"?astra:luna,
      content:[{type:"text",text:mode==="wrong"?"[]":"[7,9,16]"}],usage:{totalTokens:42},
      stopReason:mode==="truncated"?"length":"stop"});
    if(mode==="shutdown") h.events.session_shutdown();
    if(mode==="stale") h.ctx.sessionManager.getSessionId=()=>"different";
    const before=history.outcomes.stats()[0]?.runs ?? 0;
    for(let i=0;i<2;i++) await h.events.agent_settled({aborted:mode==="abort"},h.ctx);
    assert.equal(history.outcomes.stats()[0]?.runs,before+Number(["correct","wrong"].includes(mode)),mode);
  }
  assert.equal(history.outcomes.stats()[0].passed,1);
  assert.equal(history.outcomes.stats()[0].totalTokens,42);
});
