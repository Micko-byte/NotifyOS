import { z } from "zod";
import { getPreferences, setPreferences } from "@services/preferences";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const body = z.object({ emailNotifications: z.boolean() }).strict();

export const GET = secured({ permission: "authenticated" }, async ({ user }) => getPreferences(db, user.id));

export const PUT = secured({ permission: "authenticated", body }, async ({ user, body }) => setPreferences(db, user.id, body));
