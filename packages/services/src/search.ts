import type { PrismaClient } from "@prisma/client";
import { hasPermission, type AuthUser } from "./rbac";

export type SearchResult = { type: string; id: string; title: string; subtitle?: string; href: string };

type Source = {
  permission: string;
  search: (db: PrismaClient, query: string) => Promise<SearchResult[]>;
};

/** Prisma passes % and _ to LIKE as wildcards, so they must be escaped to mean themselves. */
export const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

/** Each module adds a source here. A source only runs if the caller holds its permission. */
const SOURCES: Source[] = [
  {
    permission: "users.manage",
    async search(db, query) {
      const contains = escapeLike(query);
      const users = await db.user.findMany({
        where: { OR: [{ email: { contains, mode: "insensitive" } }, { name: { contains, mode: "insensitive" } }] },
        take: 8, orderBy: { email: "asc" }, select: { id: true, email: true, name: true },
      });
      return users.map((u) => ({ type: "User", id: u.id, title: u.name ?? u.email, subtitle: u.email, href: "/admin/users" }));
    },
  },
];

export async function globalSearch(db: PrismaClient, user: AuthUser, query: string): Promise<SearchResult[]> {
  const allowed = SOURCES.filter((source) => hasPermission(user, source.permission));
  return (await Promise.all(allowed.map((source) => source.search(db, query)))).flat();
}
