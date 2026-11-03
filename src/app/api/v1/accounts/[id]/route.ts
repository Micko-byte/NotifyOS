import { z } from "zod";
import { updateAccount } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  name: S.requiredText(120).optional(),
  active: z.boolean().optional(),
  cashFlowCategory: z.enum(["OPERATING", "INVESTING", "FINANCING"]).optional(),
});

export const PATCH = secured({ permission: "finance.write", body }, ({ user, body, params }) => updateAccount(db, user, S.id.parse(params.id), body));
