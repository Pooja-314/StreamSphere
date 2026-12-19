import { Worker } from "bullmq";
import { logger } from "./logger";
import { prisma } from "./db";
import { processJob } from "./jobs/processing";
import { QUEUE_NAME, redisConnection } from "./jobs/queue";

/** Dedicated BullMQ worker process (used when REDIS_URL is configured). */
const worker = new Worker(QUEUE_NAME, async (job) => processJob(job.data.jobId), { connection: redisConnection(), concurrency: Number(process.env.WORKER_CONCURRENCY ?? 2) });
worker.on("failed", (job, err) => logger.warn({ bullJobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message }, "bull job attempt failed"));
worker.on("completed", (job, r) => logger.info({ bullJobId: job.id, result: r }, "bull job completed"));
logger.info({ queue: QUEUE_NAME }, "media worker started");

async function shutdown(signal: string) {
  logger.info({ signal }, "worker shutting down: finishing in-flight jobs");
  await worker.close(); // waits for active jobs, stops taking new ones
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
