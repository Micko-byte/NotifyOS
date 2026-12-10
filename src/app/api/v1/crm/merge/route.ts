import { z } from "zod";
import { mergeContacts, mergeOrganisations } from "@services/crm-merge";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ type: z.enum(["organisation", "contact"]), keepId: z.string().uuid(), mergeId: z.string().uuid() });

// The service also checks finance.write when the duplicate organisation has invoices.
export const POST = secured({ permission: "crm.write", body }, async ({ user, body }) =>
  body.type === "organisation"
    ? mergeOrganisations(db, user, { keepId: body.keepId, mergeId: body.mergeId })
    : mergeContacts(db, user, { keepId: body.keepId, mergeId: body.mergeId }));
