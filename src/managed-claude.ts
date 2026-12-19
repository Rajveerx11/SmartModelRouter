import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { openExecutionAudit } from "./audit.js";
import { claudeLevel, claudeLogin, submitClaude } from "./claude.js";
import { identifier } from "./contract.js";
import { createExecutionService, type ExecutionHost, type Principal } from "./execution.js";
import { fingerprint256, readJson } from "./managed.js";

const file = z.string().min(1);
const absolute = file.refine(isAbsolute);
const config = z.strictObject({
  serverFile: file,
  accountsFile: file,
  claudePath: absolute,
  auditFile: file,
  retentionDays: z.int().min(1).max(365),
});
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
  fingerprint256,
  home: absolute,
  identity: z.string().regex(/^[a-f0-9]{64}$/),
  subscriptionType: claudeLogin.shape.subscriptionType,
  generation: z.int().positive(),
  includedModels: z
    .array(model)
    .min(1)
    .max(3)
    .refine((ms) => new Set(ms.map((m) => m.alias)).size === ms.length),
});
const uniqueKeys = ["fingerprint256", "home", "identity"] as const;
const directory = z
  .strictObject({
    organization: identifier,
    accounts: z.array(account),
  })
  .refine((d) => uniqueKeys.every((k) => new Set(d.accounts.map((a) => a[k])).size === d.accounts.length));

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Never inherit credentials, routing overrides, a checkout or the operator's PATH.
function isolated<T>(
  executable: string,
  home: string,
  run: (context: { executable: string; cwd: string; env: NodeJS.ProcessEnv }) => Promise<T>,
) {
  if (realpathSync(home) !== home || realpathSync(join(home, ".claude")) !== join(home, ".claude"))
    throw new Error("Expected a dedicated home");
  const cwd = mkdtempSync(join(tmpdir(), "smr-claude-"));
  return run({ executable, cwd, env: { HOME: home, PATH: "/usr/bin:/bin" } }).finally(() =>
    rmSync(cwd, { recursive: true, force: true }),
  );
}

export async function claudeIdentity(executable: string, home: string, signal?: AbortSignal) {
  absolute.parse(executable);
  return isolated(executable, home, async ({ cwd, env }) => {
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

function claudeHost(executable: string, path: string, organization: string): ExecutionHost {
  function binding(principal: Principal) {
    const current = directory.parse(readJson(path));
    const entry = current.accounts.find((a) => a.fingerprint256 === principal.fingerprint256);
    if (!entry || principal.organization !== organization || current.organization !== organization)
      throw new Error("No employee binding");
    return entry;
  }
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
      const result = await isolated(executable, entry.home, (context) =>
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
  const relative = (file: string) => resolve(dirname(path), file);
  const executable = realpathSync(settings.claudePath);
  accessSync(executable, constants.X_OK);
  const accounts = relative(settings.accountsFile);
  const { organization } = directory.parse(readJson(accounts));
  const audit = openExecutionAudit(relative(settings.auditFile), organization, settings.retentionDays);
  try {
    return createExecutionService(
      relative(settings.serverFile),
      claudeHost(executable, accounts, organization),
      audit,
    );
  } catch (error) {
    audit.close();
    throw error;
  }
}
