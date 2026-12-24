// Ten confusing tasks with answers a program can check. Each runs once on the
// model the learner suggests at that moment. A temporary history starts empty.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { discover, sendOnce } from "../dist/codex.js";
import { openLearner } from "../dist/learning.js";
import { assertFresh, check, includedModels, message, modelId } from "../dist/live.js";
import { CodexServer } from "../dist/rpc.js";
import gpt from "../examples/gpt.json" with { type: "json" };

const models = ["gpt-6-luna", "gpt-6.1-sol", "gpt-6.3-astra"];
const clean = (s) => s.trim().replace(/^["'`*]+|["'`*.]+$/g, "").trim().toLowerCase();
const reversed = (s) => [...s].reverse().join("");
const same = (expected) => (s) => clean(s).replace(/\s+/g, " ") === expected;
const number = (expected) => (s) => {
  const found = s.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  return found.at(-1) === expected;
};
const words = (count, banned) => (s) => {
  const list = clean(s).split(/\s+/).filter((w) => /[a-z]/.test(w));
  return list.length === count && !clean(s).includes(banned);
};
const after = (start, days, weekdays = false) => {
  const date = new Date(start + "T00:00:00Z");
  while (days) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (!weekdays || date.getUTCDay() % 6) days--;
  }
  return date.toISOString().slice(0, 10);
};
const tongue = "she sells striped shells beside the misty southern seashore";
const byLast = ["violin", "guitar", "piano", "drums", "flute", "clarinet", "cello bow", "banjo pick", "synth", "harp"];
const seats = (s) => {
  const row = clean(s).split(/[\s,>-]+/).filter(Boolean);
  const at = (name) => row.indexOf(name);
  return row.length === 5 && ["ana", "ben", "cy", "dee", "eli"].every((n) => at(n) >= 0) &&
    Math.abs(at("ana") - at("ben")) > 1 && at("cy") === at("dee") - 1 && ![0, 4].includes(at("ben")) && at("eli") > at("ana");
};

export const tasks = [
  { id: "missing-letter", text: "Write one sentence of exactly 14 words about the sea in which the letter e is absent.",
    pass: words(14, "e"), right: "A big calm bay at dawn is my favorit spot for a long swim", wrong: "The sea is calm." },
  { id: "backwards", text: "Rewrite this phrase backwards, letter by letter, spaces included: winter harvest festival parade",
    pass: same(reversed("winter harvest festival parade")), right: reversed("winter harvest festival parade"), wrong: "parade festival harvest winter" },
  { id: "sum", text: "Rewrite this line with the blank filled in: 17% of 4,350 plus 38 times 47 is ___.",
    pass: number(2525.5), right: "17% of 4,350 plus 38 times 47 is 2,525.5.", wrong: "17% of 4,350 plus 38 times 47 is 2,535.5." },
  { id: "date", text: "Format as YYYY-MM-DD the date that is 100 days after 2027-11-25.",
    pass: same(after("2027-11-25", 100)), right: after("2027-11-25", 100), wrong: "2028-03-05" },
  { id: "letter-count", text: `Write a short line saying how many times the letter s appears in "${tongue}". End with the number.`,
    pass: number([...tongue].filter((c) => c === "s").length), right: "It appears " + [...tongue].filter((c) => c === "s").length + ".", wrong: "It appears 9." },
  { id: "seating", text: "Quick one: seat Ana, Ben, Cy, Dee and Eli in a row so that Ana is not next to Ben, Cy is directly left of Dee, Ben is not at an end and Eli sits somewhere after Ana. Give only the names in order.",
    pass: seats, right: "Ana, Cy, Dee, Ben, Eli", wrong: "Ana, Ben, Cy, Dee, Eli" },
  { id: "missing-letter-2", text: "Compose a reminder of exactly 13 words about watering plants in which the letter a is absent.",
    pass: words(13, "a"), right: "Tomorrow morning give every fern in the porch some fresh cool sink moisture", wrong: "Water all plants." },
  { id: "backwards-2", text: "Convert this to reversed spelling, keeping the spaces: copper lantern orchard mystery",
    pass: same(reversed("copper lantern orchard mystery")), right: reversed("copper lantern orchard mystery"), wrong: "mystery orchard" },
  { id: "last-letter", text: "Sort these ten items by their final letter from A to Z, and by first letter when the final letters match. Give a comma-separated list: " + byLast.join(", "),
    pass: same([...byLast].sort((a, b) => a.at(-1).localeCompare(b.at(-1)) || a.localeCompare(b)).join(", ")),
    right: [...byLast].sort((a, b) => a.at(-1).localeCompare(b.at(-1)) || a.localeCompare(b)).join(", "), wrong: byLast.join(", ") },
  { id: "business-days", text: "Format as YYYY-MM-DD the date 45 business days after 2027-02-10, counting Monday to Friday and ignoring holidays.",
    pass: same(after("2027-02-10", 45, true)), right: after("2027-02-10", 45, true), wrong: "2027-04-15" },
];
const prompt = (task) => task.text + " Answer directly and skip tools. Reply with the answer only.";

function requestFor(catalog, task) {
  const text = prompt(task);
  return { version: 1, requestId: randomUUID(), harness: "codex", active: catalog.active, allowedProviders: ["openai-codex"],
    models: includedModels(catalog, models.join(" ")), task: { text, contextTokens: Buffer.byteLength(text) + 16384 } };
}

// Prove the checkers and eligibility before spending anything.
export function preflight(catalog, learner) {
  return tasks.map((task) => {
    check(task.pass(task.right) && !task.pass(task.wrong) && !task.pass(""), "Checker is wrong for " + task.id);
    const { result, ticket } = learner.route(requestFor(catalog, task));
    check(ticket && !result.reviewRequired && !result.state.tools, "Task needs manual attention: " + task.id);
    return { id: task.id, model: modelId(result.model), level: result.state.level };
  });
}

async function live() {
  const root = process.cwd();
  const directory = mkdtempSync(join(tmpdir(), "smr-live-learning-"));
  const learner = openLearner(join(directory, "history"));
  const report = { generated: new Date().toISOString(), complete: false, rows: [] };
  let server;
  try {
    process.chdir(directory);
    server = new CodexServer();
    await server.initialize();
    const catalog = await discover(server);
    preflight(catalog, learner);
    for (const task of tasks) {
      const row = { id: task.id, status: "unconfirmed" };
      report.rows.push(row);
      const start = performance.now();
      const { result, outcome } = await learner.run(requestFor(catalog, task), {
        choose: async ([first]) => first,
        async execute(key) {
          const model = modelId(key);
          const opened = await server.call("thread/start", { model, ephemeral: true, cwd: directory, sandbox: "read-only", config: { web_search: "disabled" } });
          check(opened?.model === model && opened.modelProvider === "openai" && opened.sandbox?.type === "readOnly" &&
            (opened.serviceTier == null || opened.serviceTier === "default") && opened.thread?.id, "Unexpected thread settings.");
          assertFresh(catalog, await discover(server));
          const answer = [];
          row.model = model;
          row.tokens = (await sendOnce(server, opened.thread.id, model, prompt(task), (part) => answer.push(part), true))?.totalTokens;
          return { model: key, output: answer.join("\n") };
        },
        verify: async (output) => {
          const ok = task.pass(output);
          return { status: "completed", checks: { passed: Number(ok), failed: Number(!ok) } };
        },
      });
      Object.assign(row, { status: outcome, code: result.code, elapsedMs: Math.round(performance.now() - start) });
      console.log(task.id.padEnd(18), row.model.padEnd(14), result.code.padEnd(12), outcome, row.tokens ?? "-", "tokens");
    }
    report.lessons = learner.lessons("codex");
    report.complete = true;
    console.log("Lessons", JSON.stringify(report.lessons));
  } catch (error) {
    console.error(message(error), "Stopped. No task was repeated.");
    process.exitCode = 1;
  } finally {
    server?.close();
    learner.close();
    process.chdir(root);
    mkdirSync("results", { recursive: true });
    const file = resolve("results", "live-learning-" + Date.now() + ".json");
    writeFileSync(file, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    console.log(file);
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1]?.endsWith("live-learning.mjs")) {
  if (process.argv[2] === "--confirm-included" && process.argv.length === 3) await live();
  else {
    const directory = mkdtempSync(join(tmpdir(), "smr-live-learning-"));
    const learner = openLearner(directory);
    try {
      console.table(preflight({ harness: "codex", models: gpt.models }, learner));
      console.log("Checkers verified. Nothing sent. Add --confirm-included to use up to ten turns on your Codex plan.");
    } finally {
      learner.close();
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
