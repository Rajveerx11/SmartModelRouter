import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openLearner } from "./learning.js";
import type { Request } from "./router.js";

export async function demoOutcomes() {
  const root = mkdtempSync(join(tmpdir(), "smr-outcome-demo-"));
  try {
    console.log("Offline sorting demo · simulated agents · no model calls or personal history");
    for (const name of ["gpt", "claude"]) {
      const fixture: Request = JSON.parse(
        readFileSync(new URL("../examples/" + name + ".json", import.meta.url), "utf8"),
      );
      const learner = openLearner(root);
      try {
        for (const ids of [
          [7, 19, 5],
          [2, 11, 3],
          [21, 7, 15],
          [8, 17, 13],
          [31, 6, 2],
          [4, 14, 6],
        ]) {
          const req = {
            ...fixture,
            task: { ...fixture.task, text: "Sort these shipment IDs in ascending order: " + ids.join(", ") },
          };
          const { result, outcome } = await learner.run(req, {
            choose: async (models) => models[0], // Scripted user selection in this demo only.
            async execute(model) {
              // The first simulated agent sorts numbers alphabetically.
              const output =
                model === fixture.models[0]!.key ? [...ids].sort() : [...ids].sort((a, b) => a - b);
              return { model, output };
            },
            async verify(output) {
              const ok = output.every((id, i) => i === 0 || output[i - 1]! <= id);
              return { status: "completed", checks: { passed: Number(ok), failed: Number(!ok) } };
            },
          });
          if (result.decision !== "recommend") throw new Error("Unexpected demo decision");
          console.log(fixture.harness, result.model, ids.join(","), outcome);
        }
      } finally {
        learner.close();
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
