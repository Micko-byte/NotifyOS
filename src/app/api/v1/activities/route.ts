import { z } from "zod";
import { createActivity, listActivities } from "@services/crm";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({
  open: z.enum(["true", "false"]).optional(),
  page: S.pageQuery.shape.page,
  organisationId: S.id.optional(),
  leadId: S.id.optional(),
  opportunityId: S.id.optional(),
});

const body = z.object({
  type: z.enum(["CALL", "EMAIL", "MEETING", "NOTE", "TASK"]),
  subject: S.requiredText(200),
  body: S.optionalText(5000),
  dueAt: S.optionalDate,
  organisationId: S.optionalId,
  contactId: S.optionalId,
  leadId: S.optionalId,
  opportunityId: S.optionalId,
});

export const GET = secured({ permission: "crm.read", query }, ({ query }) => listActivities(db, { ...query, open: query.open === "true" }));

export const POST = secured({ permission: "crm.write", body, status: 201 }, ({ user, body }) => createActivity(db, user, body));
