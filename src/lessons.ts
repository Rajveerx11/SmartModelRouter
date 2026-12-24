import type { Signal } from "./signals.js";

// One verified task. Steps count model tiers above the lightest eligible model.
export type Attempt = { signals: Signal[]; words?: string[]; steps: number; passed: boolean };
export type Lesson = { signal: string; difficulty: number; failures: number };

// Before any evidence, trust the rules. Each tier up makes success more likely.
const baseline = 2;
const tier = 2;
const target = 0.7;
const rate = 1.5;

const chance = (steps: number, difficulty: number) =>
  1 / (1 + Math.exp(difficulty - baseline - tier * steps));

// How much harder the task looks after this result. Negative means easier.
const surprise = (p: number, passed: boolean, slip: number) =>
  passed ? p - 1 : ((1 - slip) * p * (1 - p)) / (1 - (1 - slip) * p);

// Two traits can be easy apart and hard together, so each pair is a trait too.
const traitsOf = (names: readonly string[]) =>
  names.flatMap((name, i) => [name, ...names.slice(i + 1).map((other) => name + " with " + other)]);

// The chance of at least this many failures if the word made no difference.
function luck(failures: number, runs: number, rate: number) {
  let term = (1 - rate) ** runs;
  let below = 0;
  for (let k = 0; k < failures; k++) {
    below += term;
    term *= ((runs - k) / (k + 1)) * (rate / (1 - rate));
  }
  return Math.max(0, 1 - below);
}

// Look for words that explain failures on tasks no known trait covers. Compare
// each word with the other tasks, and ask for stronger proof the more words
// there are to try. Set aside what a word explains, then look again.
function discover(attempts: readonly Attempt[]) {
  const found: string[] = [];
  let rest = attempts.filter((a) => !a.signals.length && !a.steps);
  for (;;) {
    const seen = new Set(rest.flatMap((a) => a.words ?? []));
    let best = { word: "", p: 0.01 / seen.size };
    for (const word of seen) {
      const matching = rest.filter((a) => a.words?.includes(word));
      const others = rest.length - matching.length;
      const failures = matching.filter((a) => !a.passed).length;
      if (failures < 3 || others < 10) continue;
      const elsewhere = rest.filter((a) => !a.passed).length - failures;
      const p = luck(failures, matching.length, (elsewhere + 1) / (others + 2));
      if (p < best.p) best = { word, p };
    }
    if (!best.word) return found;
    found.push(best.word);
    rest = rest.filter((a) => !a.words?.includes(best.word));
  }
}

// Replay the results in order. Predict each one from the lessons so far, then
// let the size of the mistake decide how far those lessons move. Success on a
// stronger model slowly weakens a lesson until the lighter one is tried again,
// so the router also finds out when its own correction is no longer needed.
export function learn(attempts: readonly Attempt[]) {
  const discovered = discover(attempts);
  const named = (signals: readonly string[], words: readonly string[] = []) => [
    ...signals,
    ...discovered.filter((word) => words.includes(word)).map((word) => `"${word}"`),
  ];
  const lessons = new Map<string, { difficulty: number; failures: number }>();
  // Some checks fail for reasons unrelated to difficulty. Plain tasks show how
  // often, which keeps one surprising failure from counting as proof.
  let plain = 20;
  let plainFailures = 1;
  for (const { signals, words, steps, passed } of attempts) {
    const traits = traitsOf(named(signals, words));
    if (!traits.length) {
      plain++;
      if (!passed) plainFailures++;
      continue;
    }
    const slip = Math.min(0.2, plainFailures / plain);
    const involved = traits.map((trait) => lessons.get(trait) ?? { difficulty: 0, failures: 0 });
    const total = involved.reduce((sum, lesson) => sum + lesson.difficulty, 0);
    // Traits share the blame. Later tasks with only some of them settle which one mattered.
    const move = (rate * surprise(chance(steps, total), passed, slip)) / traits.length;
    traits.forEach((trait, i) => {
      const { difficulty, failures } = involved[i]!;
      lessons.set(trait, {
        difficulty: Math.min(8, Math.max(0, difficulty + move)),
        failures: failures + Number(!passed),
      });
    });
  }

  return {
    // Words that failed checks have singled out so far.
    discovered,
    // Choose the lightest option likely to pass. Options are in the router's
    // order, so a lesson can move up from its choice but never below it.
    choose(
      task: { signals: readonly Signal[]; words?: readonly string[] },
      options: readonly { model: string; steps: number }[],
    ) {
      const relevant = traitsOf(named(task.signals, task.words))
        .map((signal) => ({ signal, difficulty: lessons.get(signal)?.difficulty ?? 0 }))
        .filter((r) => r.difficulty > 0)
        .sort((a, b) => b.difficulty - a.difficulty);
      const total = relevant.reduce((sum, r) => sum + r.difficulty, 0);
      const likely = options.find((o) => chance(o.steps, total) >= target);
      const strongest = options.reduce((best, o) => (o.steps > best.steps ? o : best));
      return {
        model: (likely ?? strongest).model,
        uncertain: !likely,
        because: relevant.slice(0, 2).map((r) => r.signal),
      };
    },
    list(): Lesson[] {
      return [...lessons]
        .filter(([, lesson]) => lesson.failures)
        .map(([signal, lesson]) => ({ signal, ...lesson, difficulty: +lesson.difficulty.toFixed(2) }))
        .sort((a, b) => b.difficulty - a.difficulty);
    },
  };
}
