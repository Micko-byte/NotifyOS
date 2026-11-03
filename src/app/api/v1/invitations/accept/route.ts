import { z } from "zod";
import { acceptInvitation } from "@services/identity";
import { publicRoute } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({
  token: z.string().min(20).max(200),
  password: z.string().max(1024),
  name: z.string().trim().min(1).max(120).optional(),
});

export const POST = publicRoute({ bucket: "invite-accept", rateLimit: { limit: 20, windowSeconds: 900 }, body }, async ({ body }) => {
  return acceptInvitation(db, body);
});
