import { z } from "zod";
import { markNotificationsRead } from "@services/notifications";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ ids: z.array(z.string().uuid()).max(100).optional() });

export const POST = secured({ permission: "authenticated", body, status: 204 }, async ({ user, body }) => {
  await markNotificationsRead(db, user.id, body.ids);
});
