import { z } from "zod";
import { createAccount, listAccounts } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  code: z.string().trim().regex(/^[0-9A-Za-z-]{1,12}$/, "Use up to 12 letters, digits or dashes"),
  name: S.requiredText(120),
  type: z.enum(["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"]),
  isCash: z.boolean().optional(),
  cashFlowCategory: z.enum(["OPERATING", "INVESTING", "FINANCING"]).optional(),
});

export const GET = secured({ permission: "finance.read" }, () => listAccounts(db));

export const POST = secured({ permission: "finance.write", body, status: 201 }, ({ user, body }) => createAccount(db, user, body));
