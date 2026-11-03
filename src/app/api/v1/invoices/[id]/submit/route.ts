import { z } from "zod";
import { resubmitInvoice } from "@services/approvals";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "finance.write", status: 204 }, async ({ user, params }) => {
  await resubmitInvoice(db, user, S.id.parse(params.id));
});
