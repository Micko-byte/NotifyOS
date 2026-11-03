import { z } from "zod";
import { confirmMfaEnrollment } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "authenticated", body: z.object({ code: z.string().max(10) }), status: 204, rateLimit: { limit: 10, windowSeconds: 900 } }, async ({ user, body }) => {
  await confirmMfaEnrollment(db, user.id, body.code);
});
