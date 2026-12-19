import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { absolute, createWorker, digest, employee, isolated, workerFiles } from "./worker.js";
import { claudeLevel, claudeLogin, submitClaude } from "./claude.js";
import type { ExecutionHost, Principal } from "./execution.js";
import { readJson } from "./managed.js";

const file = z.string().min(1);
const config = z.strictObject({ ...workerFiles, claudePath: absolute });
const model = z
  .strictObject({
    alias: z.enum(["haiku", "sonnet", "opus"]),
    id: z
      .string()
      .max(128)
      .regex(/^claude-(haiku|sonnet|opus)-[0-9]+(-[0-9]+)*$/),
  })
  .refine((m) => m.id.startsWith("claude-" + m.alias + "-"));
const account = z.strictObject({
  ...employee,
  subscriptionType: claudeLogin.shape.subscriptionType,
  includedModels: z
    .array(model)
    .min(1)
    .max(3)
    .refine((ms) => new Set(ms.map((m) => m.alias)).size === ms.length),
});

export async function claudeIdentity(executable: string, home: string, signal?: AbortSignal) {
  return isolated(executable, home, "claude", async ({ cwd, env }) => {
    const { stdout } = await promisify(execFile)(executable, ["auth", "status", "--json"], {
      cwd,
      env,
      timeout: 10000,
      signal,
      encoding: "utf8",
    });
    const login = claudeLogin
      .extend({
        email: z.string().trim().min(1),
        orgId: file,
        storedClaudeAiLogin: z.literal(true),
        storedLoginOrganizationUuid: file,
        configDirectory: z.literal(join(home, ".claude")),
      })
      .parse(JSON.parse(stdout));
    if (login.orgId !== login.storedLoginOrganizationUuid) throw new Error("Unexpected login");
    return {
      identity: digest([login.email.toLowerCase(), login.orgId]),
      subscriptionType: login.subscriptionType,
    };
  });
}

function claudeHost(
  executable: string,
  binding: (principal: Principal) => z.infer<typeof account>,
): ExecutionHost {
  async function inspect(principal: Principal, signal: AbortSignal) {
    const entry = binding(principal);
    const login = await claudeIdentity(executable, entry.home, signal);
    const session = digest(entry);
    if (
      login.identity !== entry.identity ||
      login.subscriptionType !== entry.subscriptionType ||
      digest(binding(principal)) !== session
    )
      throw new Error("Account changed");
    return { entry, session };
  }
  return {
    async inspect(principal, signal) {
      const { entry, session } = await inspect(principal, signal);
      return {
        session,
        harness: "claude-code",
        allowedProviders: ["anthropic"],
        models: entry.includedModels.map(({ alias }) => ({
          key: "anthropic/" + alias,
          level: claudeLevel(alias),
          contextTokens: 64000,
          allowed: true,
          connection: "subscription" as const,
          billing: "included" as const,
          access: "available" as const,
        })),
      };
    },
    async execute({ principal, model, text, session, signal }) {
      // Re-read the grant synchronously between the service's final checks and spawn.
      const entry = binding(principal);
      const selected = entry.includedModels.find((m) => "anthropic/" + m.alias === model);
      if (!selected || digest(entry) !== session) throw new Error("Stale binding");
      signal.throwIfAborted();
      const result = await isolated(executable, entry.home, "claude", (context) =>
        submitClaude(selected.alias, text, signal, { ...context, modelId: selected.id }),
      );
      if (!result.verified || (await inspect(principal, signal)).session !== session)
        throw new Error("Unconfirmed completion");
      return { model, output: result.answer };
    },
  };
}

export function createClaudeService(path: string) {
  const settings = config.parse(readJson(path));
  return createWorker(path, settings, settings.claudePath, account, claudeHost);
}
