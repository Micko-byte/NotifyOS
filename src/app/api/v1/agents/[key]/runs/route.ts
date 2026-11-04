import { z } from "zod";
import { runAgent } from "@services/agent-runner";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  message: z.string().trim().min(1, "Say what you need").max(4000),
  conversationId: z.string().uuid().optional(),
  source: z.enum(["CHAT", "VOICE"]).optional(),
}).strict();

// Each request can cost money, so this limit is deliberately low enough to catch a runaway script.
export const POST = secured({ permission: "agents.use", body, status: 201, rateLimit: { limit: 60, windowSeconds: 60 } }, ({ user, body, params }) =>
  runAgent(db, user, { agentKey: params.key, message: body.message, conversationId: body.conversationId, source: body.source }));
