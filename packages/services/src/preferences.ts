import type { PrismaClient } from "@prisma/client";

/** Each person's own settings. Every query is scoped to the caller. */
export async function getPreferences(db: PrismaClient, userId: string) {
  return db.user.findUniqueOrThrow({ where: { id: userId }, select: { emailNotifications: true } });
}

export async function setPreferences(db: PrismaClient, userId: string, input: { emailNotifications: boolean }) {
  return db.user.update({ where: { id: userId }, data: { emailNotifications: input.emailNotifications }, select: { emailNotifications: true } });
}
