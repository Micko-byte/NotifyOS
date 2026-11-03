import QRCode from "qrcode";
import { z } from "zod";
import { beginMfaEnrollment, disableOwnMfa } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const POST = secured({ permission: "authenticated", rateLimit: { limit: 10, windowSeconds: 900 } }, async ({ user }) => {
  const { secret, uri } = await beginMfaEnrollment(db, user.id);
  return { secret, uri, qrDataUrl: await QRCode.toDataURL(uri) };
});

export const DELETE = secured({ permission: "authenticated", body: z.object({ code: z.string().max(10) }), status: 204, rateLimit: { limit: 10, windowSeconds: 900 } }, async ({ user, body }) => {
  await disableOwnMfa(db, user.id, body.code);
});
