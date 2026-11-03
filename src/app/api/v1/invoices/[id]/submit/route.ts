import { submitInvoice } from "@services/finance";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "finance.write", status: 204 }, async ({ user, params }) => {
  await submitInvoice(db, user, S.id.parse(params.id));
});
