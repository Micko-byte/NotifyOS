import { Queue, Worker, type ConnectionOptions } from "bullmq";
import type { PrismaClient } from "@prisma/client";
import { sendNotificationEmails } from "./email";
import { notConfigured } from "./errors";
import { refreshConfig } from "./integration-config";
import { applyRetention } from "./settings";
import { dispatchQueued, emitWeeklyReports, executeRun, recordHeartbeat, runDailyScan } from "./workflows";

export const QUEUE = "notify-workflows";
export const DEAD_QUEUE = "notify-workflows-dead";
const TIMEZONE = "Africa/Nairobi";

/** Parsed by hand so the password never ends up in a log line or an error about the address. */
export function redisConnection(url = process.env.REDIS_URL): ConnectionOptions {
  if (!url) throw notConfigured("REDIS_URL is not set, so workflows cannot run. Queued work stays saved until the worker starts");
  const parsed = new URL(url);
  return {
    host: parsed.hostname, port: Number(parsed.port || 6379), username: parsed.username || undefined, password: decodeURIComponent(parsed.password) || undefined,
    db: parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : undefined, tls: parsed.protocol === "rediss:" ? {} : undefined, maxRetriesPerRequest: null,
  };
}

export function queueEnqueue(queue: Queue) {
  return async (run: { id: string; jobId: string; attempts: number }) => {
    await queue.add("run", { runId: run.id }, { jobId: run.jobId, attempts: run.attempts, backoff: { type: "exponential", delay: 30000 }, removeOnComplete: { age: 7 * 86400 }, removeOnFail: { age: 30 * 86400 } });
  };
}

/** Processes jobs and passes finished failures to the dead-letter queue. The database stays the record of what happened. */
export async function startWorker(db: PrismaClient, options: { connection?: ConnectionOptions; dispatchIntervalMs?: number; log?: (message: string) => void } = {}) {
  const connection = options.connection ?? redisConnection();
  const log = options.log ?? ((message: string) => console.log(`[worker] ${message}`));
  const queue = new Queue(QUEUE, { connection });
  const deadQueue = new Queue(DEAD_QUEUE, { connection });
  // Without listeners, a connection error would end the process.
  queue.on("error", () => undefined);
  deadQueue.on("error", () => undefined);
  // Waits here until Redis answers, and says so rather than sitting silent.
  const waiting = setTimeout(() => log("Still waiting for Redis. Check REDIS_URL and that the server is running"), 10000);
  await queue.waitUntilReady();
  clearTimeout(waiting);

  const opts = { attempts: 3, backoff: { type: "exponential", delay: 60000 } };
  await queue.upsertJobScheduler("daily-scan", { pattern: "0 6 * * *", tz: TIMEZONE }, { name: "daily-scan", opts });
  await queue.upsertJobScheduler("weekly-report", { pattern: "0 7 * * 1", tz: TIMEZONE }, { name: "weekly-report", opts });
  // Quiet hours, and it does nothing until someone sets a retention period in System Settings.
  await queue.upsertJobScheduler("retention", { pattern: "30 2 * * *", tz: TIMEZONE }, { name: "retention", opts });

  const worker = new Worker(QUEUE, async (job) => {
    if (job.name === "daily-scan") return runDailyScan(db);
    if (job.name === "weekly-report") return emitWeeklyReports(db);
    if (job.name === "retention") return applyRetention(db);
    const outcome = await executeRun(db, job.data.runId);
    // Throwing is what makes BullMQ wait and try again.
    if (outcome.status === "RETRYING" || outcome.status === "DEAD") throw new Error(outcome.error ?? "Workflow failed");
    return outcome;
  }, { connection, concurrency: 3 });

  worker.on("failed", (job, error) => {
    if (!job) return;
    log(`Job ${job.name} failed on attempt ${job.attemptsMade}: ${error.message.slice(0, 200)}`);
    if (job.attemptsMade >= (job.opts.attempts ?? 1)) deadQueue.add("dead", { jobName: job.name, data: job.data, error: error.message.slice(0, 500) }, { removeOnComplete: true }).catch(() => log("Could not add to the dead-letter queue"));
  });
  worker.on("error", (error) => log(`Queue error: ${error.name}. Check REDIS_URL and that the server is running`));

  let lastEmailRun = 0;
  const tick = async () => {
    try {
      await refreshConfig(db);
      await recordHeartbeat(db);
      const { dispatched, recovered } = await dispatchQueued(db, queueEnqueue(queue));
      if (dispatched || recovered) log(`Dispatched ${dispatched}, recovered ${recovered}`);
      // Once a minute, so several notifications close together arrive as one email.
      if (Date.now() - lastEmailRun >= 60000) {
        lastEmailRun = Date.now();
        const { sent } = await sendNotificationEmails(db);
        if (sent) log(`Emailed notifications to ${sent} people`);
      }
    } catch (error) {
      log(`Dispatch failed, and will try again: ${error instanceof Error ? error.name : "unknown"}`);
    }
  };
  await tick();
  const timer = setInterval(tick, options.dispatchIntervalMs ?? 5000);
  log("Running");
  return {
    queue, deadQueue,
    async stop() {
      clearInterval(timer);
      await worker.close();
      await queue.close();
      await deadQueue.close();
    },
  };
}
