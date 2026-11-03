import { z } from "zod";
import { createQuotation, listQuotations } from "@services/sales";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  opportunityId: S.id,
  currency: S.currency.optional(),
  validUntil: S.optionalDate,
  items: z.array(z.object({
    description: S.requiredText(500),
    quantity: S.quantity,
    unitPrice: S.money,
    discount: S.money.optional(),
    taxCode: z.string().trim().min(1).max(20),
  })).min(1).max(100),
});

export const GET = secured({ permission: "sales.read" }, () => listQuotations(db));

export const POST = secured({ permission: "sales.write", body, status: 201 }, ({ user, body }) => createQuotation(db, user, body));
