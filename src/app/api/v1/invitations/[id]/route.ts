import { z } from "zod";
import { revokeInvitation } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const DELETE = secured({ permission: "users.manage", status: 204 }, async ({ user, params }) => {
  await revokeInvitation(db, user, z.string().uuid().parse(params.id));
});
