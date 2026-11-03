import { z } from "zod";
import { createTaxRate, listTaxRates } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  code: z.string().trim().regex(/^[A-Z0-9_]{1,20}$/, "Use up to 20 capital letters, digits or underscores"),
  name: S.requiredText(80),
  rate: S.taxRate,
  isDefault: z.boolean().optional(),
});

export const GET = secured({ permission: "finance.read" }, () => listTaxRates(db));

export const POST = secured({ permission: "finance.approve", body, status: 201 }, ({ user, body }) => createTaxRate(db, user, body));
