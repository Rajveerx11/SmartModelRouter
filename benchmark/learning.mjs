// Simulated agents with hidden weaknesses. This tests the learning mechanism.
// It says nothing about which real models have these weaknesses.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import gpt from "../examples/gpt.json" with { type: "json" };

const [luna, sol, astra] = gpt.models.map((m) => m.key);
const seeds = 30;
// Constants were chosen on seeds 1 to 30. The report uses different ones.
const firstSeed = Number(process.env.SMR_BENCH_SEED ?? 1001);

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The trait IDs belong to this simulation. The router sees only the wording.
const tasks = {
  first: ["Draft a short message to {name} about the {thing}.", "Write a note thanking {name} for the {thing}.",
    "Rewrite this reminder about the {thing} for {name}."],
  later: ["Format the {thing} list for {name}.", "Convert the {thing} labels for {name}.", "Translate the {thing} caption for {name}."],
};
const traits = {
  letters: ["Start each sentence with the letter {letter}.", "Use only one-syllable words, no longer syllables.", "Make it rhyme."],
  sums: ["Include how many are left after {n} go.", "State the total for {n} and 17.", "Show what 15% of {n} is."],
  negation: ["Do not mention the price.", "Avoid the word nice.", "Leave it without a greeting."],
  casual: ["Quick one, thanks.", "This should be easy.", "Real quick."],
};
// Blind spots for a learner limited to its own list of single traits. One world
// hides a weakness behind a word nobody listed. In the other, two traits are
// harmless apart and hard together.
const languages = ["French", "German", "Hindi"];
const worlds = {
  listed: { make: makeTask, needed },
  unlisted: {
    make(pick) {
      const language = pick() < 0.4 ? languages[Math.floor(pick() * 3)] : undefined;
      const text = language ? `Translate the {thing} caption into ${language} for {name}.` : "Rewrite this {thing} note for {name} as a {form}.";
      return { text: fill(text.replace("{form}", ["table", "checklist", "summary"][Math.floor(pick() * 3)]), pick), trait: language };
    },
    needed: (language) => (language === "Hindi" ? sol : luna),
  },
  combined: {
    make(pick) {
      const chosen = ["letters", "sums"].filter(() => pick() < 0.55);
      const text = ["Draft a short message to {name} about the {thing}.", ...chosen.map((t) => traits[t][Math.floor(pick() * 3)])].join(" ");
      return { text: fill(text, pick), trait: chosen.length === 2 ? "both" : undefined };
    },
    needed: (trait) => (trait === "both" ? sol : luna),
  },
};
const names = ["Ana", "Ben", "Chidi", "Dee", "Eva", "Farid"];
const things = ["picnic", "bookshelf", "garden", "bus tour", "bake sale", "choir"];

function makeTask(pick, family) {
  const trait = pick() < 0.5 ? undefined : Object.keys(traits)[Math.floor(pick() * 4)];
  const choose = (list) => list[Math.floor(pick() * list.length)];
  const text = [choose(tasks[family]), trait && choose(traits[trait])].filter(Boolean).join(" ");
  return { text: fill(text, pick), trait };
}

function fill(text, pick) {
  const choose = (list) => list[Math.floor(pick() * list.length)];
  return text.replace("{name}", choose(names)).replace("{thing}", choose(things))
    .replace("{letter}", choose(["b", "m", "t"])).replace("{n}", String(20 + Math.floor(pick() * 60)));
}

// Hidden truth. Midway, the lightest model improves at sums.
function needed(trait, improved) {
  if (trait === "letters") return astra;
  if (trait === "sums") return improved ? luna : sol;
  return luna;
}
const order = [luna, sol, astra];
const steady = [{ name: "First 150 tasks", n: 150 }, { name: "Next 250 tasks", n: 250 }];
const changing = [
  { name: "Learning", family: "first", n: 80 },
  { name: "New task types", family: "later", n: 60 },
  { name: "Light model improves", family: "later", n: 400, improved: true },
];

export function simulate(openLearner, policy, noise = 0.1, runs = seeds, world = "listed") {
  const phases = world === "listed" ? changing : steady;
  const { make, needed } = worlds[world];
  const totals = phases.map(() => ({ tasks: 0, right: 0, tricky: 0, trickyRight: 0, extra: 0, lateExtra: 0, late: 0 }));
  for (let seed = firstSeed; seed < firstSeed + runs; seed++) {
    const pick = random(seed);
    const root = mkdtempSync(join(tmpdir(), "smr-learning-"));
    const learner = openLearner(root);
    try {
      phases.forEach((phase, p) => {
        for (let i = 0; i < phase.n; i++) {
          const { text, trait } = make(pick, phase.family);
          const flip = pick() < noise;
          const need = order.indexOf(needed(trait, phase.improved));
          const { result, ticket } = learner.route({ ...gpt, task: { ...gpt.task, text } });
          if (!ticket) throw new Error("Simulation task was not eligible for learning: " + text);
          const model = policy === "learned" ? result.model : policy;
          const right = order.indexOf(model) >= need;
          learner.record({ ticket, harness: gpt.harness, model, status: "completed",
            checks: right !== flip ? { passed: 1, failed: 0 } : { passed: 0, failed: 1 } });
          const t = totals[p];
          const extra = Math.max(0, order.indexOf(model) - need);
          t.tasks++; t.right += right; t.extra += extra;
          if (need) { t.tricky++; t.trickyRight += right; }
          if (i >= phase.n * 0.75) { t.late++; t.lateExtra += extra; }
        }
      });
    } finally {
      learner.close();
      rmSync(root, { recursive: true, force: true });
    }
  }
  return phases.map(({ name }, p) => ({ name, ...totals[p] }));
}

const percent = (a, b) => (b ? Math.round((100 * a) / b) + "%" : "-");
export function report(rows) {
  for (const r of rows)
    console.log("  " + r.name.padEnd(22), percent(r.right, r.tasks).padStart(5), percent(r.trickyRight, r.tricky).padStart(8),
      (r.extra / r.tasks).toFixed(2).padStart(8), (r.lateExtra / r.late).toFixed(2).padStart(12));
}

if (import.meta.main ?? process.argv[1]?.endsWith("learning.mjs")) {
  const { openLearner } = await import(process.env.SMR_BENCH_DIST ?? "../dist/learning.js");
  console.log(`Learning simulation · ${seeds} seeds · 540 tasks each · 10% of checks are wrong · no model calls`);
  console.log("  Phase                  Solved   Tricky   Extra tiers  (last quarter)");
  for (const [label, policy, noise] of [["Rules only", luna], ["Always strongest", astra], ["Learned", "learned"],
    ["Learned, every check right", "learned", 0], ["Learned, 20% of checks wrong", "learned", 0.2]]) {
    console.log(label);
    report(simulate(openLearner, policy, noise));
  }
  for (const [world, title] of [["unlisted", "Weakness outside the trait list"], ["combined", "Weakness only when two traits meet"]]) {
    console.log("\n" + title);
    for (const [label, policy] of [["Rules only", luna], ["Learned", "learned"]]) {
      console.log(label);
      report(simulate(openLearner, policy, 0.1, seeds, world));
    }
  }
}
