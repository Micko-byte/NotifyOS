// Prints a one-time password-setup link for a seeded Super Admin. Run from a trusted shell:
//   npm run admin:invite -- someone@example.com
import { PrismaClient } from "@prisma/client";
import { createBootstrapInvitation } from "../packages/services/src/identity";

async function main() {
  const email = process.argv[2];
  if (!email) throw new Error("Usage: npm run admin:invite -- <email>");
  const base = process.env.AUTH_URL ?? "http://localhost:3000";
  const prisma = new PrismaClient();
  try {
    const { token, expiresAt } = await createBootstrapInvitation(prisma, email);
    console.log(`One-time link for ${email}, valid until ${expiresAt.toISOString()}:`);
    console.log(`${base}/invite#token=${token}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
