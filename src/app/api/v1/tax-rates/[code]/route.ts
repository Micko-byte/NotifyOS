import { z } from "zod";
import { updateTaxRate } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  name: S.requiredText(80).optional(),
  rate: S.taxRate.optional(),
  isDefault: z.boolean().optional(),
  active: z.boolean().optional(),
});

export const PATCH = secured({ permission: "finance.approve", body }, ({ user, body, params }) => updateTaxRate(db, user, params.code, body));
