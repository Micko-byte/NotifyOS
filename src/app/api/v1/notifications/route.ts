import { listNotifications } from "@services/notifications";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

export const GET = secured({ permission: "authenticated" }, ({ user }) => listNotifications(db, user.id));
