import { createHash } from "node:crypto";
import { accessSync, constants, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
import { openExecutionAudit } from "./audit.js";
import { identifier } from "./contract.js";
import { createExecutionService, type ExecutionHost, type Principal } from "./execution.js";
import { fingerprint256, readJson } from "./managed.js";

export const absolute = z.string().min(1).refine(isAbsolute);
const file = z.string().min(1);
export const workerFiles = {
  serverFile: file,
  accountsFile: file,
  auditFile: file,
  retentionDays: z.int().min(1).max(365),
};
export const employee = {
  fingerprint256,
  home: absolute,
  identity: z.string().regex(/^[a-f0-9]{64}$/),
  generation: z.int().positive(),
};

export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export type WorkerContext = { executable: string; cwd: string; env: NodeJS.ProcessEnv };

// Never inherit credentials, routing overrides, a checkout or the operator's PATH.
export async function isolated<T>(
  executable: string,
  home: string,
  provider: "claude" | "codex" | "pi",
  run: (context: WorkerContext) => Promise<T>,
) {
  absolute.parse(executable);
  const config = join(home, "." + provider);
  if (realpathSync(home) !== home || realpathSync(config) !== config)
    throw new Error("Expected a dedicated home");
  const cwd = mkdtempSync(join(tmpdir(), "smr-" + provider + "-"));
  try {
    return await run({ executable, cwd, env: { HOME: home, PATH: "/usr/bin:/bin" } });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function createWorker<T extends { fingerprint256: string; home: string; identity: string }>(
  path: string,
  settings: z.infer<z.ZodObject<typeof workerFiles>>,
  executablePath: string,
  account: z.ZodType<T>,
  host: (executable: string, binding: (principal: Principal) => T) => ExecutionHost,
) {
  const relative = (file: string) => resolve(dirname(path), file);
  const executable = realpathSync(executablePath);
  accessSync(executable, constants.X_OK);
  const keys = ["fingerprint256", "home", "identity"] as const;
  const directory = z
    .strictObject({ organization: identifier, accounts: z.array(account) })
    .refine((d) => keys.every((k) => new Set(d.accounts.map((a) => a[k])).size === d.accounts.length));
  const read = () => directory.parse(readJson(relative(settings.accountsFile)));
  const { organization } = read();
  function binding(principal: Principal) {
    const current = read();
    const entry = current.accounts.find((a) => a.fingerprint256 === principal.fingerprint256);
    if (!entry || principal.organization !== organization || current.organization !== organization)
      throw new Error("No employee binding");
    return entry;
  }
  const audit = openExecutionAudit(relative(settings.auditFile), organization, settings.retentionDays);
  try {
    return createExecutionService(relative(settings.serverFile), host(executable, binding), audit);
  } catch (error) {
    audit.close();
    throw error;
  }
}
