import { listAgents } from "@services/agent-runner";
import { openAiConfigured } from "@services/openai";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "agents.use" }, async ({ user }) => ({ agents: await listAgents(db, user), openAiConfigured: openAiConfigured() }));
