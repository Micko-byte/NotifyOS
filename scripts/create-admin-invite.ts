// Creates a one-time password-setup link for a seeded Super Admin. Run from a trusted shell:
//   npm run admin:invite -- someone@example.com          prints the link
//   npm run admin:invite -- someone@example.com --open   also opens it in the default browser, so nothing is copied by hand
import { spawn } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { createBootstrapInvitation } from "../packages/services/src/identity";

function openInBrowser(url: string) {
  const [command, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(command as string, args as string[], { detached: true, stdio: "ignore" }).unref();
}

async function main() {
  const args = process.argv.slice(2);
  const email = args.find((arg) => !arg.startsWith("--"));
  if (!email) throw new Error("Usage: npm run admin:invite -- <email> [--open]");
  const base = process.env.AUTH_URL ?? "http://localhost:3000";
  const prisma = new PrismaClient();
  try {
    const { token, expiresAt } = await createBootstrapInvitation(prisma, email);
    const link = `${base}/invite#token=${token}`;
    console.log(`One-time link for ${email}, valid until ${expiresAt.toISOString()}. Any earlier link for this account no longer works.`);
    console.log(link);
    if (args.includes("--open")) openInBrowser(link);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
