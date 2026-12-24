import { execFile } from "node:child_process";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { check, HostError } from "./live.js";
import type { History } from "./history.js";
import type { Evidence } from "./outcomes.js";

export type Verifier = (output: string) => Promise<Evidence>;
const count = z.int().min(0).max(1_000_000_000);
const checks = z.strictObject({ passed: count, failed: count });

// Only the host supplies the reference. The response is data, never a report.
export function referenceCheck(reference: string): Verifier {
  check(reference.trim().length, "Expected answer cannot be empty.");
  const text = reference.startsWith("text:");
  const expected = text ? reference.slice(5).trim() : JSON.parse(reference);
  check(!text || expected.length, "Expected text cannot be empty.");
  return async (output) => {
    if (!output.trim()) return { status: "unverified" };
    let pass = false;
    try {
      pass = text ? output.trim() === expected : isDeepStrictEqual(JSON.parse(output), expected);
    } catch {
      /* Invalid JSON fails a JSON contract. */
    }
    return { status: "completed", checks: { passed: Number(pass), failed: Number(!pass) } };
  };
}

// Only a user-configured checker may run, never a command from the task,
// the model, project discovery or the JSON protocol. No shell interpolation.
export async function prepareCheck(
  task: string,
  ask: (title: string) => Promise<string | undefined>,
): Promise<Verifier | undefined> {
  const path = process.env.SMR_VERIFIER;
  if (path === undefined) {
    const reference = (await ask("Expected JSON or text:exact answer (kept local, Enter cancels)"))?.trim();
    if (!reference) return;
    try {
      return referenceCheck(reference);
    } catch {
      throw new HostError("Enter valid JSON or prefix an exact answer with text:. Nothing sent.");
    }
  }
  check(isAbsolute(path), "SMR_VERIFIER must be an absolute executable path.");
  const file = realpathSync(path);
  accessSync(file, constants.X_OK);
  const approved = statSync(file, { bigint: true });
  check(approved.isFile(), "Checker must be an executable file.");
  if (
    (
      await ask("Local checker " + file + " will receive the task and answer. Type verify to allow")
    )?.trim() !== "verify"
  )
    return;
  return (output) =>
    new Promise((resolve) => {
      const skip = () => resolve({ status: "unverified" });
      const current = statSync(file, { bigint: true });
      if (
        current.ino !== approved.ino ||
        current.dev !== approved.dev ||
        current.ctimeNs !== approved.ctimeNs
      ) {
        return skip();
      }
      const child = execFile(
        file,
        [],
        {
          timeout: 30_000,
          killSignal: "SIGKILL",
          maxBuffer: 16_384,
          encoding: "utf8",
          env: { PATH: process.env.PATH },
        },
        (error, stdout) => {
          if (error) return skip();
          try {
            resolve({ status: "completed", checks: checks.parse(JSON.parse(stdout)) });
          } catch {
            skip();
          }
        },
      );
      child.stdin?.on("error", skip);
      child.stdin?.end(JSON.stringify({ task, output }) + "\n");
    });
}

export type Run = {
  harness: string;
  model: string;
  bucket: string;
  task: string;
  steps?: Record<string, number>;
  verify: Verifier;
};
export async function finishCheck(
  history: History,
  run: Run,
  output: string | undefined,
  usage: { totalTokens?: number; toolCalls?: number } = {},
) {
  try {
    if (!output?.trim() || Buffer.byteLength(output) > 1_048_576) return "ignored";
    const evidence = await run.verify(output);
    if (evidence.status !== "completed") return "ignored";
    const { harness, model, bucket, task, steps } = run;
    const ticket = history.outcomes.issue({ bucket, text: task, steps }, [model]);
    return history.outcomes.record({ ticket, harness, model, ...usage, ...evidence }).outcome;
  } catch {
    return "ignored";
  } // Never replay submitted work on checker/storage failure.
}
