import { deleteBudget } from "@services/finance";
import { budgetVsActual } from "@services/reports";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "finance.read" }, ({ params }) => budgetVsActual(db, S.id.parse(params.id)));

export const DELETE = secured({ permission: "finance.write", status: 204 }, async ({ user, params }) => {
  await deleteBudget(db, user, S.id.parse(params.id));
});
