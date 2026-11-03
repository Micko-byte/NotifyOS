import type { PrismaClient } from "@prisma/client";
import type { Db } from "./audit";

export async function notify(db: Db, input: { userId: string; title: string; body?: string; href?: string }) {
  await db.notification.create({ data: input });
}

/** Every query is scoped to the caller, so one user can never read or change another user's notifications. */
export async function listNotifications(db: PrismaClient, userId: string) {
  const [items, unread] = await Promise.all([
    db.notification.findMany({
      where: { userId }, orderBy: { createdAt: "desc" }, take: 30,
      select: { id: true, title: true, body: true, href: true, readAt: true, createdAt: true },
    }),
    db.notification.count({ where: { userId, readAt: null } }),
  ]);
  return { items, unread };
}

/** Marks the given notifications as read, or all of them when no ids are given. */
export async function markNotificationsRead(db: PrismaClient, userId: string, ids?: string[]) {
  await db.notification.updateMany({
    where: { userId, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
}
