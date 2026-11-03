import { z } from "zod";
import { archiveContact, updateContact } from "@services/crm";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const PATCH = secured({ permission: "crm.write", body: z.object(S.contactFields).partial() }, ({ user, body, params }) => updateContact(db, user, S.id.parse(params.id), body));

export const DELETE = secured({ permission: "crm.write", status: 204 }, async ({ user, params }) => {
  await archiveContact(db, user, S.id.parse(params.id));
});
