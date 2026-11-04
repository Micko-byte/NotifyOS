import { z } from "zod";
import { updateAgent } from "@services/agent-runner";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  instructions: z.string().trim().min(1).max(4000).optional(),
  model: z.string().trim().regex(/^[a-zA-Z0-9._:-]{1,80}$/, "Enter a model name such as gpt-5.4-mini").optional(),
  maxLevel: z.number().int().min(1).max(3).optional(),
  enabled: z.boolean().optional(),
  maxToolCalls: z.number().int().min(1).max(25).optional(),
  monthlyBudgetUsd: z.string().trim().regex(/^\d{1,8}(\.\d{1,4})?$/, "Enter an amount such as 50 or 12.50").nullable().optional(),
}).strict();

export const PATCH = secured({ permission: "agents.manage", body }, async ({ user, body, params }) => {
  const { key, enabled, maxLevel } = await updateAgent(db, user, params.key, body);
  return { key, enabled, maxLevel };
});
