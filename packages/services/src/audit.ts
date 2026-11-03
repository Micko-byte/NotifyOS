import type { Prisma, PrismaClient } from "@prisma/client";

export type Db = PrismaClient | Prisma.TransactionClient;

/** Pass the transaction client so the audit row commits or rolls back with the change. Never put secrets in meta. */
export async function audit(db: Db, entry: {
  actorId?: string | null; action: string; entity: string; entityId?: string | null; meta?: Prisma.InputJsonValue;
}) {
  await db.auditLog.create({
    data: { actorId: entry.actorId ?? null, action: entry.action, entity: entry.entity, entityId: entry.entityId ?? null, meta: entry.meta },
  });
}
