import { z } from "zod";
import { changeOwnPassword } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ currentPassword: z.string().max(1024).optional(), newPassword: z.string().max(1024) });

export const POST = secured({ permission: "authenticated", body, status: 204, rateLimit: { limit: 10, windowSeconds: 900 } }, async ({ user, body }) => {
  await changeOwnPassword(db, user.id, body);
});
