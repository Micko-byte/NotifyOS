import { addVersion } from "@services/documents";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { readUpload } from "@/lib/server/uploads";

export const POST = secured({ permission: "documents.read", status: 201, rateLimit: { limit: 60, windowSeconds: 600 } }, async ({ user, req, params }) => {
  const upload = await readUpload(req);
  return addVersion(db, user, S.id.parse(params.id), { filename: upload.filename, bytes: upload.bytes });
});
