// Posts ledger journals for invoices issued before posting existed. Safe to re-run: it skips invoices that have one.
//   npm run finance:backfill
import { PrismaClient } from "@prisma/client";
import { backfillInvoiceJournals } from "../packages/services/src/ledger";

async function main() {
  const prisma = new PrismaClient();
  try {
    const results = await backfillInvoiceJournals(prisma);
    if (results.length === 0) console.log("No invoices needed a journal.");
    for (const result of results) console.log(`${result.number}: ${result.ok ? "posted" : `FAILED - ${result.error}`}`);
    if (results.some((result) => !result.ok)) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
