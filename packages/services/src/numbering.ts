import type { Prisma } from "@prisma/client";

/**
 * Gap-free document numbers such as INV-2026-00001. Call inside the transaction that creates the document: the row
 * lock serialises concurrent callers, and a rollback gives the number back.
 */
export async function nextDocumentNumber(tx: Prisma.TransactionClient, prefix: string, date = new Date()) {
  const year = date.getUTCFullYear();
  const key = `${prefix}-${year}`;
  const rows = await tx.$queryRaw<{ next: number }[]>`
    INSERT INTO "DocumentCounter" ("key", "next") VALUES (${key}, 1)
    ON CONFLICT ("key") DO UPDATE SET "next" = "DocumentCounter"."next" + 1
    RETURNING "next"`;
  return `${key}-${String(rows[0].next).padStart(5, "0")}`;
}
