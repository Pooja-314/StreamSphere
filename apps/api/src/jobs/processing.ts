import { createHash } from "node:crypto";
import { config } from "../config";
import { prisma, json } from "../db";
import { logger } from "../logger";
import { AppError, conflict, notFound } from "../http/errors";
import { callMediaService } from "../integrations/mediaService";
import { cdn } from "../integrations/signer";
import { storage } from "../integrations/storage";
import { faults } from "../integrations/faults";
import { email } from "../integrations/email";
import { dispatch } from "./queue";

interface MediaResult {
  valid: boolean;
  errors: string[];
  metadata: { duration_sec?: number; width?: number; height?: number; codec?: string; format?: string; size_bytes?: number };
  thumbnail_b64?: string | null;
  renditions: { label: string; width: number; height: number; bitrate_kbps: number; download_path?: string | null }[];
  engine: string;
}

export async function enqueueProcessing(assetId: string, opts: { idempotencyKey?: string; transcode?: boolean; simulateFailure?: boolean } = {}) {
  const asset = await prisma.mediaAsset.findUnique({ where: { id: assetId } });
  if (!asset) throw notFound("Media asset");
  // Same asset + same bytes => same key, so re-submitting cannot create duplicate work.
  const idempotencyKey = opts.idempotencyKey ?? `pipeline:${assetId}:${asset.checksum ?? asset.sourceUrl ?? ""}`;
  const existing = await prisma.processingJob.findUnique({ where: { idempotencyKey } });
  if (existing) return { job: existing, duplicate: true };
  try {
    const job = await prisma.processingJob.create({
      data: { assetId, idempotencyKey, options: json.str({ transcode: !!opts.transcode, simulateFailure: !!opts.simulateFailure }) },
    });
    await prisma.mediaAsset.update({ where: { id: assetId }, data: { status: "PROCESSING" } });
    await dispatch(job.id, job.maxAttempts);
    return { job, duplicate: false };
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") {
      return { job: (await prisma.processingJob.findUnique({ where: { idempotencyKey } }))!, duplicate: true }; // concurrent duplicate lost the race
    }
    throw err;
  }
}

function sourceUrlFor(asset: { storageKey: string | null; sourceUrl: string | null }) {
  if (asset.sourceUrl) return asset.sourceUrl;
  const path = `/internal/storage/${asset.storageKey}`;
  const signed = cdn.sign(path, 900);
  return signed.url.replace(config.PUBLIC_API_URL, config.API_INTERNAL_URL ?? config.PUBLIC_API_URL);
}

/** Executes one attempt. Retry-safe: the atomic claim means a duplicate delivery of a job is a no-op. */
export async function processJob(jobId: string): Promise<"done" | "skipped"> {
  const claimed = await prisma.processingJob.updateMany({
    where: { id: jobId, status: { in: ["QUEUED", "FAILED"] } },
    data: { status: "RUNNING", attempts: { increment: 1 }, startedAt: new Date(), lastError: null },
  });
  if (claimed.count === 0) return "skipped";
  const job = await prisma.processingJob.findUniqueOrThrow({ where: { id: jobId }, include: { asset: true } });
  const options = json.parse<{ transcode?: boolean; simulateFailure?: boolean }>(job.options);
  try {
    if (options.simulateFailure || faults.transcodeFailure) throw new AppError(502, "TRANSCODE_FAILED", "Transcoder returned exit code 1 (simulated fault)");
    const r = await callMediaService<MediaResult>("/v1/process", {
      job_id: `${job.id}-a${job.attempts}`, // one media-service job per attempt: duplicates replay, retries re-run
      source_url: sourceUrlFor(job.asset),
      mime_type: job.asset.mimeType,
      transcode: !!options.transcode,
    });
    if (!r.valid) throw new AppError(422, "MEDIA_INVALID", `Media validation failed: ${r.errors.join("; ")}`);

    const thumb = r.thumbnail_b64 ? await storage.put(Buffer.from(r.thumbnail_b64, "base64"), ".jpg", "thumbnails") : null;
    const renditionKeys: Record<string, string | null> = {};
    for (const rd of r.renditions) {
      renditionKeys[rd.label] = null;
      if (rd.download_path) {
        const res = await fetch(`${config.MEDIA_SERVICE_URL}${rd.download_path}`, { headers: { "x-internal-token": config.INTERNAL_SERVICE_TOKEN }, signal: AbortSignal.timeout(30000) });
        if (res.ok) renditionKeys[rd.label] = (await storage.put(Buffer.from(await res.arrayBuffer()), ".mp4", "renditions")).key;
      }
    }
    await prisma.$transaction(async (tx) => {
      await tx.mediaAsset.update({
        where: { id: job.assetId },
        data: {
          status: "READY",
          durationSec: r.metadata.duration_sec ?? null,
          width: r.metadata.width ?? null,
          height: r.metadata.height ?? null,
          codec: r.metadata.codec ?? null,
          ...(thumb ? { thumbnailKey: thumb.key } : {}),
        },
      });
      for (const rd of r.renditions) {
        const data = { width: rd.width, height: rd.height, bitrateKbps: rd.bitrate_kbps, storageKey: renditionKeys[rd.label], status: renditionKeys[rd.label] ? "READY" : "REFERENCE" };
        await tx.rendition.upsert({ where: { assetId_label: { assetId: job.assetId, label: rd.label } }, create: { assetId: job.assetId, label: rd.label, ...data }, update: data });
      }
      await tx.processingJob.update({ where: { id: job.id }, data: { status: "SUCCEEDED", finishedAt: new Date(), result: json.str({ engine: r.engine, metadata: r.metadata, renditions: r.renditions.map((x) => x.label), thumbnailKey: thumb?.key }) } });
    });
    logger.info({ jobId, assetId: job.assetId, engine: r.engine }, "processing job succeeded");
    return "done";
  } catch (err) {
    const message = (err as Error).message.slice(0, 500);
    const dead = job.attempts >= job.maxAttempts;
    await prisma.processingJob.update({ where: { id: job.id }, data: { status: dead ? "DEAD" : "FAILED", lastError: message, finishedAt: new Date() } });
    if (dead) {
      await prisma.mediaAsset.update({ where: { id: job.assetId }, data: { status: "FAILED" } });
      await email.send("media-ops@streamsphere.test", `Processing job ${job.id} moved to dead-letter`, message);
    }
    logger.warn({ jobId, attempt: job.attempts, dead, err: message }, "processing job attempt failed");
    throw err; // lets the queue schedule the next exponential-backoff attempt
  }
}

/** Controlled recovery path for FAILED/DEAD jobs (media ops / admin). */
export async function retryJob(jobId: string) {
  const job = await prisma.processingJob.findUnique({ where: { id: jobId } });
  if (!job) throw notFound("Processing job");
  if (!["FAILED", "DEAD"].includes(job.status)) throw conflict("JOB_NOT_RETRYABLE", `Job is ${job.status}; only FAILED or DEAD jobs can be retried`);
  const updated = await prisma.processingJob.update({
    where: { id: jobId },
    data: { status: "QUEUED", attempts: 0, lastError: null, options: json.str({ ...json.parse<Record<string, unknown>>(job.options), simulateFailure: false }) },
  });
  await prisma.mediaAsset.update({ where: { id: job.assetId }, data: { status: "PROCESSING" } });
  await dispatch(jobId, updated.maxAttempts);
  return updated;
}

export const checksumOf = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");
