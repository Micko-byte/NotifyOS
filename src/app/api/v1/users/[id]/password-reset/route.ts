import { z } from "zod";
import { createPasswordReset } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { inviteLink } from "@/lib/server/links";

export const POST = secured({ permission: "users.manage", status: 201 }, async ({ user, params }) => {
  const issued = await createPasswordReset(db, user, z.string().uuid().parse(params.id));
  return { id: issued.id, expiresAt: issued.expiresAt, link: inviteLink(issued.token) };
});
