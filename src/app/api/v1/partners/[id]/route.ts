import { z } from "zod";
import { archivePartner, getPartner, updatePartner } from "@services/partnerships";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "partnerships.read" }, ({ params }) => getPartner(db, S.id.parse(params.id)));

export const PATCH = secured({ permission: "partnerships.write", body: z.object(S.partnerFields).partial() }, ({ user, body, params }) => updatePartner(db, user, S.id.parse(params.id), body));

export const DELETE = secured({ permission: "partnerships.write", status: 204 }, async ({ user, params }) => {
  await archivePartner(db, user, S.id.parse(params.id));
});
