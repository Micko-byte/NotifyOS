import { z } from "zod";
import { setApprovedForAi } from "@services/documents";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "documents.approve", body: z.object({ approved: z.boolean() }), status: 204 }, async ({ user, body, params }) => {
  await setApprovedForAi(db, user, S.id.parse(params.id), body.approved);
});
