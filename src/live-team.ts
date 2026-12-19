import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { identifier, type Request } from "./contract.js";
import { check, HostError } from "./live.js";
import { prepareTeamSelection, resolveTeam, TeamError } from "./team.js";

const config = z.strictObject({
  policyFile: z.string().trim().min(1),
  organization: identifier, team: identifier, project: identifier,
  sensitive: z.boolean().default(false),
});

function readJson(file: string): unknown {
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > 1_048_576) throw new TeamError("INVALID_POLICY");
  return JSON.parse(readFileSync(file, "utf8"));
}

function load(path: string) {
  try {
    const { policyFile, sensitive, ...scope } = config.parse(readJson(path));
    const file = resolve(dirname(path), policyFile);
    return { file, sensitive, ...resolveTeam(readJson(file), scope) };
  } catch (error) {
    if (error instanceof TeamError && error.code === "UNKNOWN_SCOPE")
      throw new HostError("Team or project membership could not be verified. Check SMR_TEAM_CONFIG.");
    throw new HostError("Invalid or unreadable team configuration or policy. Check SMR_TEAM_CONFIG.");
  }
}

// Only an absent setting means personal mode. Pin the binding for the whole
// interaction, including clarification, host refresh and asynchronous switches.
export function openTeam(setting = process.env.SMR_TEAM_CONFIG) {
  if (setting === undefined) return undefined;
  const path = resolve(setting);
  const initial = load(path);
  const expected = JSON.stringify(initial);
  const { context, document, layers, sensitive } = initial;
  // Existing conversations and active tools can contain capabilities
  // the adapter cannot revoke. Keep restricted sessions advisory.
  const previewOnly = layers.some(([, rule]) => !!rule.denyCapabilities?.length);
  const label = [context.organization, context.team, context.project].join("/") +
    " · revision " + document.revision + (sensitive ? " · sensitive" : "");
  function assertCurrent() {
    check(JSON.stringify(load(path)) === expected,
      "Team configuration or policy changed. Start a new selection.");
  }
  return {
    label, previewOnly, assertCurrent,
    allows(key: string) {
      return layers.every(([, rule]) => !rule.allowedModels || rule.allowedModels.includes(key));
    },
    prepare(request: Request, session: string) {
      return prepareTeamSelection(() => {
        assertCurrent();
        return { request: { ...request, task: { ...request.task, sensitive: sensitive || request.task.sensitive } },
          policy: document, scope: context, session };
      });
    },
  };
}

export type LiveTeam = ReturnType<typeof openTeam>;
