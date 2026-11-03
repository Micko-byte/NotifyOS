import { z } from "zod";
import { createTarget, listTargets } from "@services/sales";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  name: S.requiredText(120),
  ownerId: S.optionalId,
  periodStart: z.coerce.date(),
  periodEnd: z.coerce.date(),
  amount: S.money,
  currency: S.currency.optional(),
});

export const GET = secured({ permission: "sales.read" }, () => listTargets(db));

export const POST = secured({ permission: "sales.write", body, status: 201 }, ({ user, body }) => createTarget(db, user, body));
