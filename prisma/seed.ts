// Seeds the permission catalogue, roles and the three invited Super Admins. Admins sign in via Google OAuth or
// set a password through an invitation; authority comes from the SUPER_ADMIN role in the DB, enforced server-side.
import { PrismaClient } from "@prisma/client";
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS } from "../packages/services/src/permissions";
import { seedReferenceData } from "../packages/services/src/reference-data";

const prisma = new PrismaClient();
const ADMINS = ["leemwangi250@gmail.com", "wanyagagloria43@gmail.com", "maobenigel@gmail.com"];

async function main() {
  await seedReferenceData(prisma);
  const permissionIds: Record<string, string> = {};
  for (const key of ["*", ...PERMISSIONS]) {
    permissionIds[key] = (await prisma.permission.upsert({ where: { key }, update: {}, create: { key } })).id;
  }
  const roles: Record<string, string> = {};
  for (const name of ROLES) {
    const roleId = (await prisma.role.upsert({ where: { name }, update: {}, create: { name } })).id;
    roles[name] = roleId;
    for (const key of ROLE_PERMISSIONS[name]) {
      const permissionId = permissionIds[key];
      await prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId, permissionId } }, update: {}, create: { roleId, permissionId } });
    }
  }
  for (const email of ADMINS) {
    const existing = await prisma.user.findUnique({ where: { email } });
    const u = existing ?? await prisma.user.create({ data: { email } });
    await prisma.userRole.upsert({ where: { userId_roleId: { userId: u.id, roleId: roles.SUPER_ADMIN } }, update: {}, create: { userId: u.id, roleId: roles.SUPER_ADMIN } });
    if (!existing) await prisma.auditLog.create({ data: { action: "seed.super_admin", entity: "User", entityId: u.id } });
  }
}

main().finally(() => prisma.$disconnect());
