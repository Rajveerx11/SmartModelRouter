import { z } from "zod";

export const levels = ["routine", "standard", "complex", "extended"] as const;
export const risks = ["low", "review", "critical"] as const;
const level = z.enum(levels);
const risk = z.enum(risks);
const tokenCount = z.int().positive();
export const identifier = z.string().max(128).regex(/^[a-zA-Z0-9_.:-]+$/);
export const modelKey = z.string().max(256).regex(/^[a-zA-Z0-9_.:-]+\/[a-zA-Z0-9_./:\[\]-]+$/);

const toolRequirements = {
  webSearch: z.boolean().default(false),
  fileWrite: z.boolean().default(false),
};

const state = z.strictObject({
  ...toolRequirements,
  level, risk,
  image: z.boolean(),
  tools: z.boolean(),
  sensitive: z.boolean(),
});

const model = z.strictObject({
  key: modelKey,
  connection: z.enum(["subscription", "api-key", "unknown"]),
  billing: z.enum(["included", "credits", "unknown"]).default("unknown"),
  access: z.enum(["available", "denied", "unknown"]),
  allowed: z.boolean(),
  contextTokens: tokenCount.optional(),
  image: z.boolean().optional(),
  tools: z.boolean().optional(),
  // Tools the harness actually exposes to this model in this session.
  webSearch: z.boolean().optional(),
  fileWrite: z.boolean().optional(),
  // Assigned by a trusted profile, never inferred from a model name.
  level: level.optional(),
});

export const request = z.strictObject({
  version: z.literal(1),
  requestId: identifier,
  harness: identifier,
  active: modelKey.optional(),
  allowedProviders: z.array(identifier),
  sensitiveProviders: z.array(identifier).default([]),
  models: z.array(model).max(512).refine(
    ms => new Set(ms.map(m => m.key)).size === ms.length,
  ),
  task: z.strictObject({
    ...toolRequirements,
    text: z.string().trim().min(1).max(100_000),
    contextTokens: tokenCount, // Total including history, tools and output reserve.
    image: z.boolean().default(false),
    tools: z.boolean().default(false),
    sensitive: z.boolean().default(false),
    minLevel: level.optional(),
    minRisk: risk.optional(),
    previous: state.optional(),
  }),
});

export type Request = z.input<typeof request>;
export type Task = z.output<typeof request>["task"];
export type State = z.infer<typeof state>;
