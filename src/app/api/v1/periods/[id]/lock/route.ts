import { z } from "zod";
import { setPeriodLocked } from "@services/ledger";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ locked: z.boolean(), reason: S.optionalText(500) });

export const POST = secured({ permission: "finance.approve", body, status: 204 }, async ({ user, body, params }) => {
  await setPeriodLocked(db, user, S.id.parse(params.id), body.locked, body.reason);
});
