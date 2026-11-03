import type { PrismaClient } from "@prisma/client";
import { rateLimited } from "./errors";

/** Fixed-window counter in Postgres, so limits hold across instances and do not depend on Redis being up. */
export async function hitRateLimit(db: PrismaClient, key: string, limit: number, windowSeconds: number) {
  const rows = await db.$queryRaw<{ count: number; resetAt: Date }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
    VALUES (${key}, 1, now() + make_interval(secs => ${windowSeconds}::double precision))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."resetAt" < now() THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" < now()
        THEN now() + make_interval(secs => ${windowSeconds}::double precision) ELSE "RateLimitBucket"."resetAt" END
    RETURNING "count", "resetAt"`;
  const { count, resetAt } = rows[0];
  if (count > limit) throw rateLimited(Math.max(1, Math.ceil((resetAt.getTime() - Date.now()) / 1000)));
}

export async function clearRateLimit(db: PrismaClient, key: string) {
  await db.rateLimitBucket.deleteMany({ where: { key } });
}
