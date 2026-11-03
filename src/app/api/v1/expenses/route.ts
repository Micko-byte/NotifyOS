import { z } from "zod";
import { createExpense, listExpenses } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  vendorId: S.optionalId,
  accountId: S.id,
  date: S.date,
  description: S.requiredText(300),
  amount: S.money,
  currency: S.currency.optional(),
  taxCode: z.string().trim().min(1).max(20),
  paidFromAccountId: S.optionalId,
  projectId: S.optionalId,
  campaignId: S.optionalId,
});

export const GET = secured({ permission: "finance.read" }, () => listExpenses(db));

export const POST = secured({ permission: "finance.write", body, status: 201 }, ({ user, body }) => createExpense(db, user, body));
