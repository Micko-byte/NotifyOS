import { z } from "zod";
import { archiveDocument, getDocument, updateDocument } from "@services/documents";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  title: S.requiredText(200).optional(),
  description: S.optionalText(2000),
  category: S.optionalText(80),
  visibility: z.enum(["INTERNAL", "ROLES"]).optional(),
  roleIds: z.array(S.id).max(20).optional(),
});

export const GET = secured({ permission: "documents.read" }, ({ user, params }) => getDocument(db, user, S.id.parse(params.id)));

export const PATCH = secured({ permission: "documents.read", body, status: 204 }, async ({ user, body, params }) => {
  await updateDocument(db, user, S.id.parse(params.id), body);
});

export const DELETE = secured({ permission: "documents.read", status: 204 }, async ({ user, params }) => {
  await archiveDocument(db, user, S.id.parse(params.id));
});
