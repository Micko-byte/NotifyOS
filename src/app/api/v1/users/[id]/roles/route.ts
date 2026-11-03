import { z } from "zod";
import { setUserRoles } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ roles: z.array(z.string().max(64)).max(20) });

export const PUT = secured({ permission: "users.manage", body, status: 204 }, async ({ user, body, params }) => {
  await setUserRoles(db, user, z.string().uuid().parse(params.id), body.roles);
});
