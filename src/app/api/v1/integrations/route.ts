import { z } from "zod";
import { EDITABLE_VARIABLES, saveIntegrationValues, type EditableVariable } from "@services/integration-config";
import { integrationStatuses } from "@services/integrations";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

// Each value is a string to save, or null or an empty string to clear the saved one. Unknown names are refused.
const body = z.partialRecord(z.enum(EDITABLE_VARIABLES), z.string().max(4000).nullable())
  .refine((values) => Object.keys(values).length > 0, "Send at least one value");

/** Statuses only. Secret values are never returned. */
export const GET = secured({ permission: "integrations.manage" }, async () => integrationStatuses());

export const PUT = secured({ permission: "integrations.manage", body }, async ({ user, body }) => {
  await saveIntegrationValues(db, user, body as Partial<Record<EditableVariable, string | null>>);
  return integrationStatuses();
});
