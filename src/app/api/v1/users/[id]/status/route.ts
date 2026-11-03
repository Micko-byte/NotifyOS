import { z } from "zod";
import { setUserStatus } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ status: z.enum(["ACTIVE", "SUSPENDED"]) });

export const PUT = secured({ permission: "users.manage", body, status: 204 }, async ({ user, body, params }) => {
  await setUserStatus(db, user, z.string().uuid().parse(params.id), body.status);
});
