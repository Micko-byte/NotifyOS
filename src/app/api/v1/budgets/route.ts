import { z } from "zod";
import { createBudget, listBudgets } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  name: S.requiredText(120),
  periodStart: S.date,
  periodEnd: S.date,
  lines: z.array(z.object({ accountId: S.id, amount: S.money })).min(1).max(500),
});

export const GET = secured({ permission: "finance.read" }, () => listBudgets(db));

export const POST = secured({ permission: "finance.write", body, status: 201 }, ({ user, body }) => createBudget(db, user, body));
