import { openPickerTeam } from "./live-team.js";
import type { History } from "./history.js";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { check, message } from "./live.js";
import { CodexServer } from "./rpc.js";
import { runCodex } from "./codex.js";
import { runClaude } from "./claude.js";

export async function terminal(host: "codex" | "claude", flags: string[]) {
  let history: History | undefined;
  let server: CodexServer | undefined;
  const controller = new AbortController();
  const stop = () => {
    controller.abort();
    server?.close();
  };
  const inspectOnly = flags.includes("--check");
  const learn = flags.includes("--learn");
  const feedback = flags.includes("--feedback");
  const verify = flags.includes("--verify");
  const outcomes = verify || flags.includes("--outcomes");
  const rl = !inspectOnly && stdin.isTTY && stdout.isTTY ? createInterface({ input: stdin, output: stdout }) : undefined;
  rl?.once("SIGINT", stop);
  rl?.once("close", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const ask = async (title: string) => {
    check(rl && !controller.signal.aborted, "A terminal is required for live selection.");
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
    return rl.question(title + "\n> ", { signal });
  };
  try {
    check(flags.every(f => f === "--verify" || f === "--outcomes" || f === "--feedback" || f === "--check" || (host === "codex" && (f === "--search" || f === "--learn"))), "Unsupported live option.");
    check(!verify || !flags.includes("--outcomes"), "Use --verify alone for automatic verification.");
    check(!outcomes || !(feedback || learn), "Use --outcomes separately from ratings and preferences.");
    const team = await openPickerTeam(process.env.SMR_TEAM_CONFIG, process.env.SMR_MANAGED_CONFIG);
    check(!team || !(feedback || learn || outcomes), "Personal feedback is unavailable in team mode.");
    if (team) console.log("Team mode · " + team.label);
    check(rl || inspectOnly, "Live selection requires an interactive terminal. Use --check for discovery only.");
    if (!inspectOnly && (feedback || learn || outcomes)) {
      try {
        history = (await import("./history.js")).openHistory();
        if (verify) console.log("Automatic checks enabled. Only verified results affect future suggestions.");
        else if (outcomes) console.log("Outcome learning enabled. Connect a trusted check to smr outcome.");
        if (learn) console.log("Learning enabled. Repeated choices on completed tasks stay on this device.");
        if (feedback) console.log("Local feedback enabled. Only rate completed work.");
      } catch {
        if (outcomes) check(false, "Outcome storage unavailable.");
        console.error("Local feedback unavailable. Using the default rules.");
      }
    }
    if (host === "claude") return await runClaude(ask, console.log, inspectOnly, history, team, outcomes, verify, controller.signal);
    server = new CodexServer(flags.includes("--search"));
    await server.initialize();
    await runCodex(server, ask, console.log, inspectOnly, history, team, { learn, feedback, outcomes, verify });
  } catch (error) {
    console.error(controller.signal.aborted || (error instanceof Error && error.name === "AbortError")
      ? "Cancelled or timed out. No automatic retry." : message(error));
    process.exitCode = 1;
  } finally {
    history?.close();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    rl?.close();
    server?.close();
  }
}
