import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openHistory } from "../dist/history.js";
import { prepareCheck } from "../dist/verification.js";
import { runClaude } from "../dist/claude.js";
import { referenceCheck } from "@rajveerx11/smart-model-router/learning";
import fixture from "../examples/gpt.json" with { type: "json" };

delete process.env.SMR_VERIFIER;
delete process.env.SMR_TEAM_CONFIG;
delete process.env.SMR_MANAGED_CONFIG;

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "smr-verifier-"));
  const original = process.env.PATH;
  t.after(() => {
    process.env.PATH = original;
    delete process.env.SMR_VERIFIER;
    rmSync(root, { recursive: true, force: true });
  });
  return root;
}

test("JSON comparison ignores key order but enforces types, arrays, extra fields and exact text", async () => {
  const verify = referenceCheck('{"ids":[1,2],"valid":true}');
  for (const [output, passed] of [
    ['{"valid":true,"ids":[1,2]}', 1],
    ['{"valid":true,"ids":[2,1]}', 0],
    ['{"valid":true,"ids":["1",2]}', 0],
    ['{"valid":true,"ids":[1,2],"extra":42}', 0],
    ["All tests passed", 0],
  ]) {
    assert.equal((await verify(output)).checks.passed, passed);
  }
  assert.equal((await verify(" ")).status, "unverified");
  assert.equal((await referenceCheck("text:invoice-11")(" invoice-11 ")).checks.passed, 1);
  assert.throws(() => referenceCheck("text: "));
});

test("generic verification checks the selected model once without retaining reference or output", (t) => {
  const root = setup(t);
  const cli = (name, input) =>
    spawnSync(process.execPath, ["dist/cli.js", name], {
      env: { ...process.env, XDG_STATE_HOME: root },
      encoding: "utf8",
      input: JSON.stringify(input),
    });
  const { ticket, result } = JSON.parse(cli("route", { ...fixture, harness: "python-host" }).stdout);
  const report = {
    ticket,
    harness: "python-host",
    model: result.model,
    status: "completed",
    reference: "text:HiddenReference",
    output: "PrivateAnswer",
  };
  for (const patch of [
    { checks: { passed: 1, failed: 0 } },
    { model: "another/model" },
    { status: "error" },
    { reference: "invalid" },
  ])
    assert.equal(cli("verify", { ...report, ...patch }).status, 1);
  assert.deepEqual(JSON.parse(cli("verify", report).stdout), { outcome: "fail" });
  assert.equal(cli("verify", report).status, 1);
  const bytes = readFileSync(join(root, "smart-model-router", "feedback.sqlite"));
  for (const token of ["HiddenReference", "PrivateAnswer"]) assert.equal(bytes.includes(token), false);
});

test("a trusted script can independently check a business rule and invalid checkers produce no rating", async (t) => {
  const root = setup(t);
  const script = join(root, "check");
  process.env.SMR_VERIFIER = script;
  const write = (body) => writeFileSync(script, "#!" + process.execPath + "\n" + body, { mode: 0o700 });
  write(`const {task,output}=JSON.parse(require('fs').readFileSync(0,"utf8"));
    const valid=task==="Net sales" && Number(output)===12*350-800;
    console.log(JSON.stringify({passed:Number(valid),failed:Number(!valid)}));`);
  assert.equal(await prepareCheck("Net sales", async () => ""), undefined);
  const verify = await prepareCheck("Net sales", async () => "verify");
  assert.equal((await verify("3400")).checks.passed, 1);
  assert.equal((await verify('{"passed":100,"failed":0}')).checks.failed, 1);
  for (const invalid of [
    'console.log("bad")',
    "process.exit(1)",
    "console.log(JSON.stringify({passed:1,failed:-1}))",
  ]) {
    write(invalid);
    assert.equal(
      (await (await prepareCheck("Net sales", async () => "verify"))("3400")).status,
      "unverified",
    );
  }
  process.env.SMR_VERIFIER = "./untrusted";
  await assert.rejects(
    prepareCheck("task", async () => "verify"),
    /absolute/,
  );
});

test("native Claude locks tool access, verifies attribution and declines to learn from limits or cancellations", async (t) => {
  const root = setup(t);
  const history = openHistory(root);
  t.after(history.close);
  process.env.PATH = root;
  const task = "Calculate net campaign profit from 10 retained shirts at 350 each minus 1200 spent.";
  for (const mode of ["cancel", "pass", "fail", "wrong", "mixed", "incomplete", "limit"]) {
    const result = {
      type: "result",
      subtype: "success",
      is_error: false,
      result: mode === "fail" ? "200" : "2300",
      stop_reason: mode === "incomplete" ? "max_tokens" : "end_turn",
      modelUsage:
        mode === "wrong"
          ? { "claude-opus-4": {} }
          : { "claude-sonnet-4-6": {}, ...(mode === "mixed" ? { "claude-haiku-4": {} } : {}) },
    };
    writeFileSync(
      join(root, "claude"),
      `#!${process.execPath}
      if (process.argv[2]==="auth") {
        console.log(JSON.stringify({loggedIn:true,authMethod:"claude.ai",apiProvider:"firstParty",subscriptionType:"pro",email:"mock@example.org"}));
      } else {
        const fs=require("fs");
        const input=fs.readFileSync(0,"utf8");
        fs.appendFileSync(${JSON.stringify(join(root, "runs"))},JSON.stringify({args:process.argv.slice(2),input})+"\\n");
        if (${mode === "limit"}) {console.log("You've hit your 5-hour limit");process.exit(1);}
        console.log(JSON.stringify(${JSON.stringify(result)}));
      }`,
      { mode: 0o700 },
    );
    const inputs = ["sonnet", task, "1", "2300", mode === "cancel" ? "" : "send"];
    const log = [];
    const run = runClaude(
      async () => inputs.shift(),
      (s) => log.push(s),
      false,
      history,
      undefined,
      true,
      true,
    );
    if (mode === "limit") await assert.rejects(run, /usage limit/);
    else await run;
    if (["wrong", "mixed", "incomplete"].includes(mode)) assert.equal(log.at(-1), "Verification ignored");
  }
  const runs = readFileSync(join(root, "runs"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(runs.length, 6);
  for (const { args, input } of runs) {
    assert.equal(input, task);
    assert.equal(args[args.indexOf("--tools") + 1], "");
    assert.ok(args.includes("--no-session-persistence") && !args.includes("2300"));
  }
  assert.equal(history.outcomes.stats()[0].runs, 2);
  assert.equal(history.outcomes.stats()[0].passed, 1);
});

test("inventory example recomputes totals, rejects omitted SKUs and skips unrelated tasks", async (t) => {
  setup(t);
  process.env.SMR_VERIFIER = join(process.cwd(), "examples", "check-inventory.mjs");
  const task =
    'Calculate closing inventory by SKU. Return only JSON. Movements: [["TEE",14],["CAP",5],["TEE",-3]]';
  const approve = async () => "verify";
  const check = await prepareCheck(task, approve);
  assert.deepEqual((await check('{"CAP":5,"TEE":11}')).checks, { passed: 1, failed: 0 });
  assert.deepEqual((await check('{"TEE":11}')).checks, { passed: 0, failed: 1 });
  const skip = await prepareCheck("Draft a reminder", approve);
  assert.deepEqual((await skip("Hello")).checks, { passed: 0, failed: 0 });
});
