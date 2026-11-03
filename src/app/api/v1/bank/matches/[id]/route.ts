import { unmatchStatementLine } from "@services/bank";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const DELETE = secured({ permission: "finance.write", status: 204 }, async ({ user, params }) => {
  await unmatchStatementLine(db, user, S.id.parse(params.id));
});
