import { z } from "zod";
import { getRetentionPolicy, RETENTION_MAXIMUM_DAYS, RETENTION_MINIMUM_DAYS, updateRetentionPolicy } from "@services/settings";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

// Null or an empty value keeps records forever.
const days = (min: number) => z.preprocess((value) => (value === "" ? null : value), z.coerce.number().int().min(min).max(RETENTION_MAXIMUM_DAYS).nullable()).optional();

const body = z.object({
  readNotificationsDays: days(RETENTION_MINIMUM_DAYS.readNotificationsDays),
  agentConversationDays: days(RETENTION_MINIMUM_DAYS.agentConversationDays),
  finishedWorkflowRunsDays: days(RETENTION_MINIMUM_DAYS.finishedWorkflowRunsDays),
}).strict();

export const GET = secured({ permission: "settings.manage" }, async () => getRetentionPolicy(db));

export const PUT = secured({ permission: "settings.manage", body }, async ({ user, body }) => updateRetentionPolicy(db, user, body));
