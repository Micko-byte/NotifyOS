import { z } from "zod";
import { createInvoice, listInvoices } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = S.pageQuery.extend({ status: z.enum(["DRAFT", "PENDING_APPROVAL", "ISSUED", "PARTIALLY_PAID", "PAID", "VOID"]).optional() });

const body = z.object({
  organisationId: S.id,
  projectId: S.optionalId,
  currency: S.currency.optional(),
  dueAt: S.optionalDate,
  items: z.array(S.documentLine).min(1).max(100),
});

export const GET = secured({ permission: "finance.read", query }, ({ query }) => listInvoices(db, query));

export const POST = secured({ permission: "finance.write", body, status: 201 }, ({ user, body }) => createInvoice(db, user, body));
