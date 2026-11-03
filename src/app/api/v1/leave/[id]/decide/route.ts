import { z } from "zod";
import { decideLeave } from "@services/people";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ approved: z.boolean(), note: S.optionalText(1000) });

export const POST = secured({ permission: "hr.write", body, status: 204 }, async ({ user, body, params }) => {
  await decideLeave(db, user, S.id.parse(params.id), body);
});
