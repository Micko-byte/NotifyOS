import { listInvitations, listRoles, listUsers } from "@services/identity";
import { db } from "@/lib/server/db";
import { requireUser } from "@/lib/server/session";
import { UsersAdmin } from "./users-admin";

export default async function UsersPage() {
  const user = await requireUser("users.manage");
  const [users, roles, invitations] = await Promise.all([listUsers(db), listRoles(db), listInvitations(db)]);
  const pending = invitations
    .filter((i) => !i.acceptedAt && !i.revokedAt && i.expiresAt > new Date())
    .map((i) => ({ id: i.id, email: i.user.email, purpose: i.purpose, expiresAt: i.expiresAt.toISOString() }));
  return (
    <UsersAdmin
      currentUserId={user.id}
      users={users.map((u) => ({ ...u, lastLoginAt: u.lastLoginAt?.toISOString() ?? null }))}
      roles={roles.map((r) => r.name)}
      pending={pending}
    />
  );
}
