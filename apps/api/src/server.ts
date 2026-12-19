import { config } from "./config";
import { logger } from "./logger";
import { prisma } from "./db";
import { createApp } from "./app";
import { ensureSeeded } from "../prisma/seed";
import { processJob } from "./jobs/processing";
import { closeQueue, setInlineRunner } from "./jobs/queue";

async function main() {
  if (config.SEED_ON_START === "true") {
    await ensureSeeded();
  }
  const inProcess = config.RUN_WORKER_IN_PROCESS === "true" || (config.RUN_WORKER_IN_PROCESS === "auto" && !config.REDIS_URL);
  if (inProcess) {
    setInlineRunner(processJob);
    // Recover jobs interrupted by a restart (e.g. free-tier instance sleep).
    const stuck = await prisma.processingJob.updateMany({ where: { status: "RUNNING", updatedAt: { lt: new Date(Date.now() - 5 * 60_000) } }, data: { status: "FAILED", lastError: "Interrupted by restart" } });
    if (stuck.count) logger.warn({ count: stuck.count }, "recovered interrupted jobs; retry them from Media Ops");
  }
  const server = createApp().listen(config.PORT, () => logger.info({ port: config.PORT, worker: inProcess ? "in-process" : "external" }, "StreamSphere API listening"));
  const shutdown = (signal: string) => {
    logger.info({ signal }, "graceful shutdown started");
    server.close(async () => {
      await closeQueue();
      await prisma.$disconnect();
      logger.info("shutdown complete");
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref(); // hard stop if connections hang
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  logger.fatal({ err }, "failed to start");
  process.exit(1);
});
