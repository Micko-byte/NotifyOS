// The background worker: `npm run worker`. Needs REDIS_URL and DATABASE_URL. Run one or more alongside the web app.
import { PrismaClient } from "@prisma/client";
import { startWorker } from "../packages/services/src/workflow-worker";

const db = new PrismaClient();

async function main() {
  const worker = await startWorker(db);
  const stop = async () => { await worker.stop(); await db.$disconnect(); process.exit(0); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : "The worker could not start"); process.exit(1); });
