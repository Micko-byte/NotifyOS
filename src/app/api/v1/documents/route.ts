import { z } from "zod";
import { listDocuments, uploadDocument } from "@services/documents";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { readUpload } from "@/lib/server/uploads";

const fields = z.object({
  title: S.optionalText(200),
  description: S.optionalText(2000),
  category: S.optionalText(80),
  visibility: z.enum(["INTERNAL", "ROLES"]).optional(),
  roleIds: z.array(S.id).max(20).optional(),
  employeeId: S.optionalId,
  isHr: z.boolean().optional(),
});

export const GET = secured({ permission: "documents.read" }, ({ user }) => listDocuments(db, user));

// documents.read lets the route run; uploadDocument then needs documents.write, or hr.write for an HR document.
export const POST = secured({ permission: "documents.read", status: 201, rateLimit: { limit: 60, windowSeconds: 600 } }, async ({ user, req }) => {
  const upload = await readUpload(req);
  const input = fields.parse({
    title: upload.text("title"), description: upload.text("description"), category: upload.text("category"), visibility: upload.text("visibility"),
    roleIds: upload.all("roleIds"), employeeId: upload.text("employeeId"), isHr: upload.text("isHr") === "true",
  });
  return uploadDocument(db, user, { ...input, filename: upload.filename, bytes: upload.bytes });
});
