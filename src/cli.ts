#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { doctor, usage, version } from "./help.js";
import { recommend, type Request } from "./router.js";

// Node.js 22 prints this ahead of JSON errors, which would break a calling harness.
const warn = process.emitWarning;
process.emitWarning = ((warning: string | Error, ...rest: []) => {
  if (!String(warning).includes("SQLite is an experimental feature")) warn.call(process, warning, ...rest);
}) as typeof process.emitWarning;

async function readInput() {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stdin) {
    size += chunk.length;
    if (size > 1_048_576) throw new Error("Input too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function demo(catalog: "claude" | "gpt") {
  const fixture: Request = JSON.parse(readFileSync(
    new URL(`../examples/${catalog}.json`, import.meta.url), "utf8",
  ));
  console.log(`Smart Model Router · ${fixture.harness} · simulated access and capabilities`);
  console.log("Preview only. No prompt will be sent.");
  const rl = stdin.isTTY ? createInterface({ input: stdin, output: stdout }) : undefined;
  try {
    const text = (rl ? await rl.question("What do you want to do? ") : await readInput()).trim();
    if (!text) return;
    fixture.task.text = text;
    let result = recommend(fixture);
    while (rl && result.decision === "clarify") {
      const detail = (await rl.question(`${result.reason} (Enter to cancel) `)).trim();
      if (!detail) return;
      fixture.task.text += "\n" + detail;
      result = recommend(fixture);
    }
    if (result.decision === "recommend") console.log("\nSuggested model:", result.model);
    console.log(result.reason);
    if (result.decision === "recommend") {
      console.log(`Task level: ${result.state.level} · Risk: ${result.state.risk}`);
    }
    if (result.reviewRequired) console.log("Review required. Model choice does not approve any action.");
    if (result.decision !== "recommend") return;
    const choices = [result.model, ...result.alternatives];
    choices.forEach((key, i) => {
      const labels = [i === 0 && "recommended", key === fixture.active && "current"].filter(Boolean);
      console.log(`  ${i + 1}. ${key}${labels.length ? " (" + labels.join(", ") + ")" : ""}`);
    });
    if (rl) {
      while (true) {
        const answer = (await rl.question("Preview a choice by number, or press Enter to cancel: ")).trim();
        if (!answer) {
          console.log("Cancelled.");
          return;
        }
        const key = choices.find((_, i) => String(i + 1) === answer);
        if (!key) {
          console.log("Choose a number from the list.");
          continue;
        }
        const choice = key === result.model ? "accepted the recommendation"
          : key === fixture.active ? "kept the current model" : "chose an alternative";
        console.log(`Preview only. You ${choice} (${key}). No settings changed.`);
        return;
      }
    }
  } finally {
    rl?.close();
  }
}

const [command, catalog = "claude"] = process.argv.slice(2);
if (command === "demo" && catalog === "execution" && process.argv.length === 4) {
  try {
    await import(new URL("../benchmark/execution.mjs", import.meta.url).href);
  } catch {
    console.error("Execution demo failed. Check Node.js, OpenSSL, temporary storage and loopback access.");
    process.exitCode = 1;
  }
} else if (command === "demo" && catalog === "outcomes" && process.argv.length === 4) {
  const { demoOutcomes } = await import("./demo-outcomes.js");
  try {
    await demoOutcomes();
  } catch {
    console.error("Cannot run the offline demo. Check personal mode and temporary storage.");
    process.exitCode = 1;
  }
} else if ((["route","outcome","outcomes","verify"].includes(command ?? "") && process.argv.length === 3) ||
    (command === "lessons" && process.argv.length === 4)) {
  const { HistoryError, openLearner, TeamModeError, TicketError } = await import("./learning.js");
  try {
    const input = command === "outcomes" || command === "lessons" ? undefined : JSON.parse(await readInput());
    if (command === "route") {
      let output;
      try {
        const learner = openLearner();
        try { output = learner.route(input); } finally { learner.close(); }
      } catch (error) {
        // History only refines a suggestion. Without it, use the rules and skip learning.
        if (!(error instanceof HistoryError) && (error as { errcode?: number }).errcode === undefined) throw error;
        output = { result: recommend(input), ticket: null };
        console.error((error instanceof HistoryError ? error.message : "Local history is busy or cannot be written.") + " Using the default rules.");
      }
      console.log(JSON.stringify(output));
    } else {
      const learner = openLearner();
      try {
        const output = command === "lessons" ? learner.lessons(catalog) :
          command === "verify" ? await learner.verify(input) :
          command === "outcome" ? learner.record(input) : learner.stats();
        console.log(JSON.stringify(output));
      } finally { learner.close(); }
    }
  } catch (error) {
    // Name the cause without repeating the task, the answer or the ticket.
    const [code, message] = error instanceof HistoryError ? ["HISTORY_" + error.code, error.message]
      : error instanceof TeamModeError ? ["TEAM_MODE", "Personal learning is off in team mode."]
      : error instanceof TicketError ? ["TICKET", "The ticket is unknown, used, expired or does not match the harness and model."]
      : (error as { errcode?: number }).errcode !== undefined ? ["HISTORY_UNAVAILABLE", "Local history is busy or cannot be written."]
      : ["INVALID_INPUT", "The input does not match the expected JSON format."];
    console.error(JSON.stringify({ error: "LEARNING_UNAVAILABLE", code, message }));
    process.exitCode = 1;
  }
} else if (command === "execution" && process.argv.length === 4) {
  try {
    const { executeManaged } = await import("./execution.js");
    const result = await executeManaged(catalog, JSON.parse(await readInput()));
    console.log(JSON.stringify(result));
    if (["denied","busy","unconfirmed"].includes(result.status)) process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({error:"EXECUTION_UNAVAILABLE",message:"Check the host before retrying. No automatic replay."}));
    process.exitCode = 1;
  }
} else if ((command === "claude-identity" || command === "codex-identity" || command === "pi-identity") && process.argv.length === 5) {
  try {
    const enroll = command === "pi-identity"
      ? (await import("./managed-pi.js")).piIdentity
      : command === "codex-identity"
        ? (await import("./managed-codex.js")).codexIdentity
        : (await import("./managed-claude.js")).claudeIdentity;
    console.log(JSON.stringify(await enroll(catalog, process.argv[4]!)));
  } catch {
    console.error("Cannot verify provider login. Check absolute paths, account and subscription.");
    process.exitCode = 1;
  }
} else if (command === "execution-serve" && process.argv.length === 4) {
  const fail = () => {
    console.error("Cannot start execution service. Check worker configuration, audit file and TLS.");
    process.exitCode = 1;
  };
  try {
    const { readJson } = await import("./managed.js");
    const worker = readJson(catalog);
    if (!worker || typeof worker !== "object") throw new Error();
    const create = "piPath" in worker
      ? (await import("./managed-pi.js")).createPiService
      : "codexPath" in worker
        ? (await import("./managed-codex.js")).createCodexService
        : (await import("./managed-claude.js")).createClaudeService;
    const { server, host, port } = create(catalog);
    server.on("error", fail);
    server.listen(port, host, () => {
      const address = server.address();
      if (address && typeof address !== "string") console.log("Execution service listening on port " + address.port);
    });
  } catch { fail(); }
} else if (command === "policy-serve") {
  const { createPolicyService } = await import("./managed.js");
  const fail = () => {
    console.error("Cannot start policy service. Check configuration, TLS files and listening address.");
    process.exitCode = 1;
  };
  try {
    if (process.argv.length !== 4) throw new Error();
    const { server, host, port } = createPolicyService(catalog);
    server.on("error", fail);
    server.listen(port, host, () => {
      const address = server.address();
      if (address && typeof address !== "string") console.log("Policy service listening on port " + address.port);
    });
  } catch { fail(); }
} else if (command === "rollout") {
  const { RolloutError, ...rollout } = await import("./rollout.js");
  const { TeamError } = await import("./team.js");
  const { readJson } = await import("./managed.js");
  const [action, store = "", value = "", ...teams] = process.argv.slice(3);
  const policy = () => {
    try { return readJson(value); }
    catch { throw new TeamError("INVALID_POLICY"); }
  };
  const revision = Number(value);
  try {
    const single = !teams.length;
    const result = !store ? undefined
      : action === "status" && !value ? rollout.rolloutStatus(store)
      : !value ? undefined
      : action === "init" && single ? rollout.initRollout(store, policy())
      : action === "stage" ? rollout.stagePolicy(store, policy(), teams)
      : action === "expand" ? rollout.expandRollout(store, revision, teams)
      : action === "promote" && single ? rollout.promoteRollout(store, revision)
      : action === "rollback" && single ? rollout.rollbackPolicy(store, revision) : undefined;
    if (result) console.log(JSON.stringify(result, null, 2));
    else {
      console.error("Usage: smr rollout init STORE POLICY | status STORE | stage STORE POLICY TEAM... | expand STORE REVISION TEAM... | promote STORE REVISION | rollback STORE REVISION");
      process.exitCode = 2;
    }
  } catch (error) {
    const known = error instanceof RolloutError || error instanceof TeamError;
    console.error(JSON.stringify({ error: known ? error.code : "STORE_UNAVAILABLE" }));
    process.exitCode = 1;
  }
} else if (command === "policy") {
  const { evaluateTeam, TeamError } = await import("./team.js");
  const [file, organization, team, project, ...extra] = process.argv.slice(3);
  try {
    if (!file || !organization || !team || !project || extra.length) throw new TeamError("UNKNOWN_SCOPE");
    const raw = readFileSync(file);
    if (raw.length > 1_048_576) throw new TeamError("INVALID_POLICY");
    const policy = JSON.parse(raw.toString("utf8"));
    let input: unknown;
    try { input = JSON.parse(await readInput()); }
    catch { throw new TeamError("INVALID_REQUEST"); }
    console.log(JSON.stringify(evaluateTeam(input, policy, { organization, team, project }), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ error: error instanceof TeamError ? error.code : "INVALID_POLICY" }));
    process.exitCode = 1;
  }
} else if (command === "feedback") {
  try {
    const { feedbackCommand } = await import("./history.js");
    feedbackCommand(process.argv.slice(3));
  } catch (error) {
    const { HistoryError } = await import("./history.js");
    console.error(error instanceof HistoryError ? error.message
      : "Feedback unavailable. Check the ticket age, the model and whether this rating was already recorded.");
    process.exitCode = 1;
  }
} else if (command === "pi" && process.argv.length === 3) {
  const { spawn } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const pi = spawn("pi", ["-e", fileURLToPath(new URL("./pi.js", import.meta.url))], {stdio:"inherit"});
  pi.on("error", () => { console.error("Cannot launch Pi. Check that pi is installed."); process.exitCode = 1; });
  pi.on("exit", code => { process.exitCode = code ?? 1; });
} else if (command === "codex" || command === "claude") {
  const { terminal } = await import("./terminal.js");
  await terminal(command, process.argv.slice(3));
} else if (command === "recommend" && process.argv.length === 3) {
  try {
    console.log(JSON.stringify(recommend(JSON.parse(await readInput()))));
  } catch {
    console.log(JSON.stringify({ error: "INVALID_REQUEST", message: "Expected a valid v1 request up to 1 MiB." }));
    process.exitCode = 1;
  }
} else if (command === "demo" && (catalog === "gpt" || catalog === "claude")) {
  try {
    await demo(catalog);
  } catch {
    console.error("Unable to preview. Check the task length and sample catalog.");
    process.exitCode = 1;
  }
} else if (["help", "--help", "-h"].includes(command ?? "")) {
  console.log(usage);
} else if (command === "--version" || command === "-v") {
  console.log(version());
} else if (command === "doctor" && process.argv.length === 3) {
  await doctor();
} else {
  if (command) console.error("Unknown command or wrong number of arguments: " + command + "\n");
  console.error(usage);
  process.exitCode = 2;
}
