import { z } from "zod";
import { listWorkflowRuns, workflowOverview } from "@services/workflows";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ status: z.enum(["QUEUED", "DISPATCHED", "RUNNING", "RETRYING", "SUCCEEDED", "DEAD"]).optional(), type: z.string().max(60).optional() });

export const GET = secured({ permission: "workflows.manage", query }, async ({ query }) => ({ overview: await workflowOverview(db), runs: await listWorkflowRuns(db, query) }));
