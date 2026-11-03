import { z } from "zod";
import { decideApproval } from "@services/approvals";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ approved: z.boolean(), note: S.optionalText(1000) });

export const POST = secured({ permission: "approvals.decide", body, status: 204 }, async ({ user, body, params }) => {
  await decideApproval(db, user, S.id.parse(params.id), body);
});
