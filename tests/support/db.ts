import { PrismaClient } from "@prisma/client";
import { PERMISSIONS, ROLES, ROLE_PERMISSIONS } from "../../packages/services/src/permissions";
import { seedReferenceData } from "../../packages/services/src/reference-data";

/** Hard stop: these helpers truncate tables, so they refuse anything but the disposable test database. */
export function assertTestDatabase() {
  const url = process.env.DATABASE_URL;
  if (!url || process.env.NOTIFY_TEST_DB !== "1") throw new Error("Run through scripts/with-test-db.ts (npm test or npm run test:e2e)");
  const host = new URL(url).hostname;
  if (host !== "localhost" && host !== "127.0.0.1") throw new Error("Refusing to touch a non-local database");
}

export async function resetDatabase(prisma: PrismaClient) {
  assertTestDatabase();
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
  await seedReferenceData(prisma);
  const ids: Record<string, string> = {};
  for (const key of ["*", ...PERMISSIONS]) ids[key] = (await prisma.permission.create({ data: { key } })).id;
  for (const name of ROLES) {
    const role = await prisma.role.create({ data: { name } });
    await prisma.rolePermission.createMany({ data: ROLE_PERMISSIONS[name].map((key) => ({ roleId: role.id, permissionId: ids[key] })) });
  }
}

export async function makeUser(prisma: PrismaClient, email: string, roleNames: string[], data: { passwordHash?: string; status?: "ACTIVE" | "INVITED" | "SUSPENDED" } = {}) {
  const roles = await prisma.role.findMany({ where: { name: { in: roleNames } } });
  return prisma.user.create({
    data: { email, status: data.status ?? "ACTIVE", passwordHash: data.passwordHash, roles: { create: roles.map((r) => ({ roleId: r.id })) } },
  });
}
