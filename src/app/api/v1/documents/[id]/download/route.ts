import { z } from "zod";
import { downloadVersion } from "@services/documents";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = z.object({ version: S.id.optional() });

export const GET = secured({ permission: "documents.read", query }, async ({ user, query, params }) => {
  const file = await downloadVersion(db, user, S.id.parse(params.id), query.version);
  return new Response(new Uint8Array(file.content), {
    headers: {
      "Content-Type": file.mimeType,
      // Always a download. The sandbox policy for this path is set in next.config.ts.
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
});
