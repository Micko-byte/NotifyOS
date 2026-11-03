// Seeds roles and invites the three Super Admins. Admins sign in via Google OAuth or set a password
// through an invitation; authority comes from the SUPER_ADMIN role in the DB, enforced server-side.
import { PrismaClient } from "@prisma/client";
const prisma = new PrismaClient();
const ADMINS = ["leemwangi250@gmail.com", "wanyagagloria43@gmail.com", "maobenigel@gmail.com"];
const ROLES = ["SUPER_ADMIN","FOUNDER_DIRECTOR","BUSINESS_DEVELOPMENT","FINANCE","PROJECT_MANAGER","MARKETING","HR","TEAM_MEMBER","AI_SERVICE"];
async function main() {
  const perm = await prisma.permission.upsert({ where: { key: "*" }, update: {}, create: { key: "*" } });
  const roles: Record<string, string> = {};
  for (const name of ROLES) roles[name] = (await prisma.role.upsert({ where: { name }, update: {}, create: { name } })).id;
  await prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId: roles.SUPER_ADMIN, permissionId: perm.id } }, update: {}, create: { roleId: roles.SUPER_ADMIN, permissionId: perm.id } });
  for (const email of ADMINS) {
    const u = await prisma.user.upsert({ where: { email }, update: {}, create: { email } });
    await prisma.userRole.upsert({ where: { userId_roleId: { userId: u.id, roleId: roles.SUPER_ADMIN } }, update: {}, create: { userId: u.id, roleId: roles.SUPER_ADMIN } });
    await prisma.auditLog.create({ data: { action: "seed.super_admin", entity: "User", entityId: u.id } });
  }
}
main().finally(() => prisma.$disconnect());
