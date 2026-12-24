import { signalNames, type Signal } from "./signals.js";

// One verified task. Steps count model tiers above the lightest eligible model.
export type Attempt = { signals: Signal[]; steps: number; passed: boolean };
export type Lesson = { signal: Signal; difficulty: number; failures: number };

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

// Replay the results in order. Predict each one from the lessons so far, then
// let the size of the mistake decide how far those lessons move. Success on a
// stronger model slowly weakens a lesson until the lighter one is tried again,
// so the router also finds out when its own correction is no longer needed.
export function learn(attempts: readonly Attempt[]) {
  const lessons = new Map<Signal, { difficulty: number; failures: number }>();
  // Some checks fail for reasons unrelated to difficulty. Plain tasks show how
  // often, which keeps one surprising failure from counting as proof.
  let plain = 20;
  let plainFailures = 1;
  for (const { signals, steps, passed } of attempts) {
    if (!signals.length) {
      plain++;
      if (!passed) plainFailures++;
      continue;
    }
    const slip = Math.min(0.2, plainFailures / plain);
    const involved = signals.map((signal) => lessons.get(signal) ?? { difficulty: 0, failures: 0 });
    const total = involved.reduce((sum, lesson) => sum + lesson.difficulty, 0);
    // Traits share the blame. Later tasks with only some of them settle which one mattered.
    const move = (rate * surprise(chance(steps, total), passed, slip)) / signals.length;
    signals.forEach((signal, i) => {
      const { difficulty, failures } = involved[i]!;
      lessons.set(signal, {
        difficulty: Math.min(8, Math.max(0, difficulty + move)),
        failures: failures + Number(!passed),
      });
    });
  }

  return {
    // Choose the lightest option likely to pass. Options are in the router's
    // order, so a lesson can move up from its choice but never below it.
    choose(signals: readonly Signal[], options: readonly { model: string; steps: number }[]) {
      const relevant = signals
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
      return signalNames.flatMap((signal) => {
        const lesson = lessons.get(signal);
        return lesson?.failures ? [{ signal, ...lesson, difficulty: +lesson.difficulty.toFixed(2) }] : [];
      });
    },
  };
}
