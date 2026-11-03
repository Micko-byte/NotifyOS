import { z } from "zod";
import { archiveOrganisation, getOrganisation, updateOrganisation } from "@services/crm";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "crm.read" }, ({ params }) => getOrganisation(db, S.id.parse(params.id)));

export const PATCH = secured({ permission: "crm.write", body: z.object(S.organisationFields).partial() }, ({ user, body, params }) => updateOrganisation(db, user, S.id.parse(params.id), body));

export const DELETE = secured({ permission: "crm.write", status: 204 }, async ({ user, params }) => {
  await archiveOrganisation(db, user, S.id.parse(params.id));
});
