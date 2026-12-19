import { readJson, readManaged } from "./managed.js";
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

function load(path: string) {
  try {
    const { policyFile, sensitive, ...scope } = config.parse(readJson(path));
    const file = resolve(dirname(path), policyFile);
    return { source: [file], sensitive, ...resolveTeam(readJson(file), scope) };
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
  return bind(load(path), () => load(path));
}

export async function openPickerTeam(local: string | undefined, managed: string | undefined) {
  if (managed === undefined) return openTeam(local);
  check(local === undefined, "Choose either SMR_MANAGED_CONFIG or SMR_TEAM_CONFIG, never both.");
  const path = resolve(managed);
  return bind(await readManaged(path), () => readManaged(path), true);
}

type Binding = ReturnType<typeof load>;
function bind(initial: Binding, reload: () => Binding | Promise<Binding>, managed = false) {
  const expected = JSON.stringify(initial);
  const { context, document, layers, sensitive } = initial;
  // Existing conversations and active tools can contain capabilities
  // the adapter cannot revoke. Keep restricted sessions advisory.
  const previewOnly = layers.some(([, rule]) => !!rule.denyCapabilities?.length);
  const label = (managed ? "managed · " : "") + [context.organization, context.team, context.project].join("/") +
    " · revision " + document.revision + (sensitive ? " · sensitive" : "");
  async function assertCurrent() {
    check(JSON.stringify(await reload()) === expected,
      "Team configuration or policy changed. Start a new selection.");
  }
  return {
    label, previewOnly, assertCurrent,
    allows(key: string) {
      return layers.every(([, rule]) => !rule.allowedModels || rule.allowedModels.includes(key));
    },
    async prepare(request: Request, session: string) {
      await assertCurrent();
      const choice = prepareTeamSelection(() => ({
        request: { ...request, task: { ...request.task, sensitive: sensitive || request.task.sensitive } },
        policy: document, scope: context, session,
      }));
      let attempted = false;
      return {
        result: choice.result,
        async confirm(key: string) {
          check(!attempted, "Selection already used. Start a new selection.");
          attempted = true;
          await assertCurrent();
          return choice.confirm(key);
        },
      };
    },
  };
}

export type LiveTeam = ReturnType<typeof openTeam>;
