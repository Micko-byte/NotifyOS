import { z } from "zod";
import { readSensitive, writeSensitive } from "@services/people";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "hr.sensitive" }, ({ user, params }) => readSensitive(db, user, S.id.parse(params.id)));

export const PUT = secured({ permission: "hr.sensitive", body: z.object(S.sensitiveFields), status: 204 }, async ({ user, body, params }) => {
  await writeSensitive(db, user, S.id.parse(params.id), body);
});
