import { PrismaClient } from "@prisma/client";
import { createBootstrapInvitation, hashPassword } from "../../packages/services/src/identity";
import { makeUser, resetDatabase } from "../support/db";

export const E2E_PASSWORD = "shell-e2e-password-123";

/** Fresh database, one seeded Super Admin with a one-time link the first test uses to set a password. */
export default async function globalSetup() {
  const prisma = new PrismaClient();
  try {
    await resetDatabase(prisma);
    await makeUser(prisma, "root@notify.test", ["SUPER_ADMIN"], { status: "INVITED" });
    const { token } = await createBootstrapInvitation(prisma, "root@notify.test");
    process.env.E2E_BOOTSTRAP_TOKEN = token;
    const passwordHash = await hashPassword(E2E_PASSWORD);
    await makeUser(prisma, "shell-admin@notify.test", ["SUPER_ADMIN"], { passwordHash });
    await makeUser(prisma, "shell-hr@notify.test", ["HR"], { passwordHash });
    await makeUser(prisma, "shell-member@notify.test", ["TEAM_MEMBER"], { passwordHash });
    await makeUser(prisma, "shell-sales@notify.test", ["BUSINESS_DEVELOPMENT"], { passwordHash });
    await makeUser(prisma, "shell-finance@notify.test", ["FINANCE"], { passwordHash });
    await makeUser(prisma, "shell-pm@notify.test", ["PROJECT_MANAGER"], { passwordHash });
    await makeUser(prisma, "shell-marketing@notify.test", ["MARKETING"], { passwordHash });
  } finally {
    await prisma.$disconnect();
  }
}
