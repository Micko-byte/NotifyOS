import { voidExpense } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "finance.write", body: S.reasonBody, status: 204 }, async ({ user, body, params }) => {
  await voidExpense(db, user, S.id.parse(params.id), body);
});
