import { PrismaClient } from "@prisma/client";
import { createBootstrapInvitation } from "../../packages/services/src/identity";
import { makeUser, resetDatabase } from "../support/db";

/** Fresh database, one seeded Super Admin with a one-time link the first test uses to set a password. */
export default async function globalSetup() {
  const prisma = new PrismaClient();
  try {
    await resetDatabase(prisma);
    await makeUser(prisma, "root@notify.test", ["SUPER_ADMIN"], { status: "INVITED" });
    const { token } = await createBootstrapInvitation(prisma, "root@notify.test");
    process.env.E2E_BOOTSTRAP_TOKEN = token;
  } finally {
    await prisma.$disconnect();
  }
}
