import path from "node:path";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { config } from "../config";
import { prisma } from "../db";
import { audit } from "../audit";
import { AppError, badRequest, notFound } from "../http/errors";
import { authenticate, h, ok, pageMeta, paging, requireRole, validate } from "../http/middleware";
import { storage } from "../integrations/storage";
import { enqueueProcessing, retryJob, checksumOf } from "../jobs/processing";
import { ALLOWED_VIDEO_MIME } from "../domain/constants";

/** Magic-byte sniffing: the declared MIME type from the client is never trusted on its own. */
export function sniffVideo(buf: Buffer): string | null {
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    return buf.subarray(8, 10).toString("ascii") === "qt" ? "video/quicktime" : "video/mp4";
  }
  if (buf.length >= 4 && buf.readUInt32BE(0) === 0x1a45dfa3) return "video/webm";
  return null;
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });
const registerSchema = z.object({
  contentId: z.string().min(1),
  sourceUrl: z.string().url().refine((u) => u.startsWith("https://"), "Only https sources are allowed"),
  mimeType: z.enum(ALLOWED_VIDEO_MIME).default("video/mp4"),
  process: z.boolean().default(true),
});

export const mediaRouter = Router();

mediaRouter.get("/assets/:id/thumbnail", h(async (req, res) => {
  const a = await prisma.mediaAsset.findUnique({ where: { id: req.params.id } });
  if (!a?.thumbnailKey) throw notFound("Thumbnail");
  res.setHeader("content-type", "image/jpeg");
  res.setHeader("cache-control", "public, max-age=3600");
  storage.stream(a.thumbnailKey).pipe(res);
}));

mediaRouter.use(authenticate(), requireRole("MEDIA_OPS", "CONTENT_EDITOR"));

mediaRouter.get("/assets", h(async (req, res) => {
  const { page, pageSize, skip, take } = paging(req.query);
  const where = {
    ...(req.query.status ? { status: String(req.query.status) } : {}),
    ...(req.query.contentId ? { contentId: String(req.query.contentId) } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.mediaAsset.findMany({ where, skip, take, orderBy: { createdAt: "desc" }, include: { content: { select: { title: true, slug: true } }, renditions: true, jobs: { orderBy: { createdAt: "desc" }, take: 1 } } }),
    prisma.mediaAsset.count({ where }),
  ]);
  ok(res, items, pageMeta(page, pageSize, total));
}));

mediaRouter.get("/assets/:id", h(async (req, res) => {
  const a = await prisma.mediaAsset.findUnique({ where: { id: req.params.id }, include: { content: true, renditions: true, jobs: { orderBy: { createdAt: "desc" } } } });
  if (!a) throw notFound("Media asset");
  ok(res, a);
}));

mediaRouter.post("/assets", requireRole("MEDIA_OPS"), h(async (req, res) => {
  const body = validate(registerSchema, req.body);
  if (!(await prisma.content.findUnique({ where: { id: body.contentId } }))) throw notFound("Content");
  const asset = await prisma.mediaAsset.create({ data: { contentId: body.contentId, sourceUrl: body.sourceUrl, mimeType: body.mimeType } });
  await audit(req, "MEDIA_ASSET_REGISTERED", "MediaAsset", asset.id, { sourceUrl: body.sourceUrl });
  const job = body.process ? await enqueueProcessing(asset.id) : null;
  ok(res, { asset, job: job?.job ?? null }, undefined, 201);
}));

mediaRouter.post("/uploads", requireRole("MEDIA_OPS"), upload.single("file"), h(async (req, res) => {
  const contentId = z.string().min(1).parse(req.body.contentId);
  const file = req.file;
  if (!file) throw badRequest("A video file is required in the 'file' field");
  if (!ALLOWED_VIDEO_MIME.includes(file.mimetype as (typeof ALLOWED_VIDEO_MIME)[number])) throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", `Type ${file.mimetype} is not allowed`);
  const sniffed = sniffVideo(file.buffer);
  if (!sniffed) throw new AppError(422, "MEDIA_INVALID", "File content is not a recognised video container");
  if (!(await prisma.content.findUnique({ where: { id: contentId } }))) throw notFound("Content");
  const checksum = checksumOf(file.buffer);
  const dup = await prisma.mediaAsset.findFirst({ where: { contentId, checksum } });
  if (dup) {
    const job = await enqueueProcessing(dup.id);
    return ok(res, { asset: dup, job: job.job, duplicate: true });
  }
  const stored = await storage.put(file.buffer, path.extname(file.originalname).toLowerCase() || ".mp4", "uploads");
  const asset = await prisma.mediaAsset.create({ data: { contentId, storageKey: stored.key, mimeType: sniffed, sizeBytes: stored.size, checksum } });
  await audit(req, "MEDIA_UPLOADED", "MediaAsset", asset.id, { size: stored.size, name: file.originalname });
  const { job } = await enqueueProcessing(asset.id, { transcode: true });
  ok(res, { asset, job, duplicate: false }, undefined, 201);
}));

mediaRouter.post("/assets/:id/process", requireRole("MEDIA_OPS"), h(async (req, res) => {
  const body = validate(z.object({ transcode: z.boolean().default(false), simulateFailure: z.boolean().default(false) }), req.body ?? {});
  const key = req.header("idempotency-key");
  const r = await enqueueProcessing(req.params.id, { ...body, idempotencyKey: key ? `manual:${req.params.id}:${key}` : `manual:${req.params.id}:${Date.now()}` });
  ok(res, r, undefined, r.duplicate ? 200 : 202);
}));

mediaRouter.post("/assets/:id/primary", requireRole("MEDIA_OPS", "CONTENT_EDITOR"), h(async (req, res) => {
  const a = await prisma.mediaAsset.findUnique({ where: { id: req.params.id } });
  if (!a) throw notFound("Media asset");
  await prisma.$transaction([
    prisma.mediaAsset.updateMany({ where: { contentId: a.contentId }, data: { isPrimary: false } }),
    prisma.mediaAsset.update({ where: { id: a.id }, data: { isPrimary: true } }),
  ]);
  ok(res, { primary: a.id });
}));

mediaRouter.get("/jobs", h(async (req, res) => {
  const { page, pageSize, skip, take } = paging(req.query);
  const where = req.query.status ? { status: String(req.query.status) } : {};
  const [items, total, counts] = await Promise.all([
    prisma.processingJob.findMany({ where, skip, take, orderBy: { createdAt: "desc" }, include: { asset: { include: { content: { select: { title: true } } } } } }),
    prisma.processingJob.count({ where }),
    prisma.processingJob.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  ok(res, items, { ...pageMeta(page, pageSize, total), counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])) });
}));

mediaRouter.get("/jobs/:id", h(async (req, res) => {
  const j = await prisma.processingJob.findUnique({ where: { id: req.params.id }, include: { asset: true } });
  if (!j) throw notFound("Processing job");
  ok(res, j);
}));

mediaRouter.post("/jobs/:id/retry", requireRole("MEDIA_OPS"), h(async (req, res) => {
  const job = await retryJob(req.params.id);
  await audit(req, "PROCESSING_JOB_RETRIED", "ProcessingJob", job.id);
  ok(res, job, undefined, 202);
}));
