import { accessSync, constants, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";

export const usage = `Smart Model Router suggests a model from your subscription. You confirm every choice.

Usage: smr <command>

Pick a model
  codex [--check] [--search] [--feedback] [--learn] [--outcomes|--verify]
  claude [--check] [--feedback] [--outcomes|--verify]
  pi                                Start Pi with the /smart command
  demo [claude|gpt|outcomes|execution]

Connect a harness (JSON on stdin, JSON on stdout)
  recommend < request.json          Suggest a model without using history
  route < request.json              Suggest a model and issue a one-use ticket
  outcome < result.json             Record checks for a ticket
  verify < completed.json           Compare an answer with a reference and record it

Local history
  outcomes                          Show verified results
  lessons HARNESS                   Show what failed checks have taught the router
  feedback stats | rate ID pass|fail [MODEL] | reset --confirm
  doctor                            Check this installation. Contacts no service

Teams
  policy FILE ORG TEAM PROJECT < request.json
  policy-serve CONFIG
  rollout init|status|stage|expand|promote|rollback STORE ...
  execution CONFIG < action.json
  execution-serve WORKER
  claude-identity|codex-identity|pi-identity EXECUTABLE HOME

  --help, --version

Guides: https://github.com/Rajveerx11/SmartModelRouter#readme`;

export const version = (): string =>
  JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

function installed(name: string) {
  return (process.env.PATH ?? "").split(delimiter).some((directory) => {
    try {
      accessSync(join(directory, name), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

// Report local facts only. Never open a login, run a harness or use the network.
export async function doctor() {
  const { openHistory, HistoryError } = await import("./history.js");
  let history = "ready";
  try {
    openHistory().close();
  } catch (error) {
    history = error instanceof HistoryError ? error.message : "Local history cannot be opened.";
  }
  const team = process.env.SMR_MANAGED_CONFIG !== undefined || process.env.SMR_TEAM_CONFIG !== undefined;
  console.log(`smr ${version()} · Node ${process.version}`);
  console.log("Mode      ", team ? "team, personal learning is off" : "personal");
  console.log("History   ", history);
  for (const name of ["codex", "claude", "pi"])
    console.log(name.padEnd(10), installed(name) ? "found" : "not on PATH");
  if (history !== "ready") process.exitCode = 1;
}
