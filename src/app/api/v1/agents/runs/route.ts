import { z } from "zod";
import { agentUsage, listRuns } from "@services/agent-runner";
import { hasPermission } from "@services/rbac";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ all: z.enum(["true", "false"]).optional(), agent: z.string().max(40).optional() });

// listRuns refuses all=true without agents.manage, and leaves out the words of anyone else's run.
export const GET = secured({ permission: "agents.use", query }, async ({ user, query }) => ({
  runs: await listRuns(db, user, { all: query.all === "true", agentKey: query.agent }),
  usage: hasPermission(user, "agents.manage") ? await agentUsage(db) : null,
}));
