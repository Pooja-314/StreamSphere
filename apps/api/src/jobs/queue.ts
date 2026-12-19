import { config } from "../config";
import { logger } from "../logger";

export const QUEUE_NAME = "media-processing";
export const backoffMs = (attempt: number) => 1000 * 2 ** (attempt - 1); // 1s, 2s, 4s ...

type Runner = (jobId: string) => Promise<unknown>;
let inlineRunner: Runner | null = null;
let bullQueue: import("bullmq").Queue | null = null;

/** Registered by the in-process worker (demo mode / no Redis). */
export function setInlineRunner(r: Runner | null) { inlineRunner = r; }
export const queueMode = () => (config.REDIS_URL ? "bullmq" : "in-process");

export function redisConnection() {
  const url = new URL(config.REDIS_URL!);
  return { host: url.hostname, port: Number(url.port || 6379), password: url.password || undefined, maxRetriesPerRequest: null };
}

/** BullMQ with exponential backoff when Redis exists; otherwise an in-process runner with the same retry semantics. */
export async function dispatch(jobId: string, attempts: number) {
  if (config.REDIS_URL) {
    if (!bullQueue) {
      const { Queue } = await import("bullmq");
      bullQueue = new Queue(QUEUE_NAME, { connection: redisConnection() });
    }
    // jobId de-duplicates in Redis; a unique suffix allows controlled manual retries of the same DB job.
    await bullQueue.add("process", { jobId }, { jobId: `${jobId}-${Date.now()}`, attempts, backoff: { type: "exponential", delay: 1000 }, removeOnComplete: 1000, removeOnFail: 5000 });
    return;
  }
  if (!inlineRunner) return logger.warn({ jobId }, "no worker registered; job stays QUEUED");
  const run = inlineRunner;
  const attempt = async (n: number): Promise<void> => {
    try { await run(jobId); } catch {
      if (n < attempts) setTimeout(() => void attempt(n + 1), backoffMs(n)).unref();
    }
  };
  setImmediate(() => void attempt(1));
}

export async function closeQueue() { await bullQueue?.close(); }
