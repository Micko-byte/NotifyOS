import { cache } from "react";
import { redirect } from "next/navigation";
import { loadSessionUser, type SessionUser } from "@services/identity";
import { hasPermission } from "@services/rbac";
import type { Permission } from "@services/permissions";
import { auth } from "@/auth";
import { db } from "./db";

/** The session cookie only proves identity. Status and roles always come from the database. */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth();
  if (!session?.user?.id) return null;
  return loadSessionUser(db, session.user.id, session.sessionVersion);
});

/** Page guard. Call this in every protected page; layouts are not re-run on client navigation. */
export async function requireUser(permission?: Permission): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (permission && !hasPermission(user, permission)) redirect("/forbidden");
  return user;
}
