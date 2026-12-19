import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexServer } from "../dist/rpc.js";
import { message } from "../dist/live.js";
import { runQuality } from "./quality.mjs";

const args = process.argv.slice(2);
const practical = args.length === 2 && args[1] === "--practical";
if (args[0] !== "--confirm-included" || (args.length !== 1 && !practical)) {
  console.error("Stopped before opening Codex. Confirm all three models are included in your plan before requesting nine turns with --confirm-included.");
  process.exitCode = 1;
} else {
  const root = process.cwd();
  mkdirSync("results", { recursive: true });
  const directory = mkdtempSync(join(tmpdir(), "smr-quality-"));
  const report = { generated: new Date().toISOString(), complete: false, rows: [] };
  let server;
  try {
    process.chdir(directory);
    server = new CodexServer();
    await server.initialize();
    await runQuality(server, report, practical ? "practical" : "basic");
    report.complete = true;
    console.table(report.comparison);
  } catch (error) {
    console.error(message(error), "Benchmark stopped. Check the partial report before attempting another run.");
    process.exitCode = 1;
  } finally {
    server?.close();
    process.chdir(root);
    const file = "results/quality-" + Date.now() + ".json";
    writeFileSync(file, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    console.log(file);
    rmSync(directory, { recursive: true, force: true });
  }
}
