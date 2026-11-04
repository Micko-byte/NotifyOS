import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * Records that a workflow must run, in the caller's transaction, so an event and its data are saved together. The worker
 * passes it on to BullMQ, so saving a lead never depends on Redis. A repeated key does nothing, which is the deduplication.
 */
export async function emitWorkflow(db: PrismaClient | Prisma.TransactionClient, input: { type: string; key: string; payload: Prisma.InputJsonValue }) {
  await db.workflowRun.createMany({ data: [{ type: input.type, dedupeKey: input.key, payload: input.payload }], skipDuplicates: true });
}
