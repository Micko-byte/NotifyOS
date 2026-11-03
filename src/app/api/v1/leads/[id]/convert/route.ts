import { z } from "zod";
import { convertLead } from "@services/crm";
import * as S from "@services/schemas";
import { requirePermission, secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  organisationId: S.optionalId,
  organisationName: S.optionalText(200),
  title: S.requiredText(200),
  value: S.money,
  currency: S.currency.optional(),
  allowDuplicate: z.boolean().optional(),
});

// Creates an opportunity as well as CRM records, so it needs both permissions.
export const POST = secured({ permission: "crm.write", body, status: 201 }, async ({ user, body, params }) => {
  requirePermission(user, "sales.write");
  return convertLead(db, user, S.id.parse(params.id), body);
});
