import { Readable } from "node:stream";
import { Router, type Response } from "express";
import { prisma } from "../db";
import { logger } from "../logger";
import { AppError, notFound } from "../http/errors";
import { h } from "../http/middleware";
import { cdn } from "../integrations/signer";
import { storage } from "../integrations/storage";
import { faults, recordLatency } from "../integrations/faults";
import { assertSessionPlayable, streamPath } from "./playback";

function parseRange(header: string | undefined, size: number) {
  const m = header && /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : "invalid";
}

async function sendLocal(key: string, rangeHeader: string | undefined, res: Response, mime = "video/mp4") {
  const { size } = await storage.stat(key);
  const range = parseRange(rangeHeader, size);
  if (range === "invalid") return res.status(416).setHeader("content-range", `bytes */${size}`).end();
  res.setHeader("accept-ranges", "bytes");
  res.setHeader("content-type", mime);
  res.setHeader("cache-control", "private, no-store");
  if (res.req.method === "HEAD") return res.status(range ? 206 : 200).setHeader("content-length", range ? range.end - range.start + 1 : size).end();
  if (range) {
    res.status(206).setHeader("content-range", `bytes ${range.start}-${range.end}/${size}`);
    res.setHeader("content-length", range.end - range.start + 1);
    storage.stream(key, range).pipe(res);
  } else {
    res.setHeader("content-length", size);
    storage.stream(key).pipe(res);
  }
}

export const streamRouter = Router();

/**
 * Signed-URL media origin. Each request (including every Range request from the <video> element)
 * re-validates the signature, the playback session and the *current* entitlement.
 */
streamRouter.get("/stream/:sid", h(async (req, res) => {
  const t0 = Date.now();
  if (!cdn.verify(streamPath(req.params.sid), req.query.exp, req.query.sig)) throw new AppError(403, "STREAM_URL_INVALID", "Stream URL signature is invalid or expired");
  const session = await prisma.playbackSession.findUnique({ where: { id: req.params.sid } });
  if (!session) throw notFound("Playback session");
  await assertSessionPlayable(session);
  if (faults.cdnLatencyMs) await new Promise((r) => setTimeout(r, faults.cdnLatencyMs));
  const asset = await prisma.mediaAsset.findFirst({
    where: { contentId: session.contentId, status: "READY" }, orderBy: [{ isPrimary: "desc" }, { createdAt: "desc" }], include: { renditions: true },
  });
  if (!asset) throw new AppError(404, "MEDIA_NOT_READY", "No playable media asset for this title");
  res.on("finish", () => recordLatency(Date.now() - t0));
  const localKey = asset.storageKey ?? asset.renditions.find((r) => r.storageKey)?.storageKey;
  if (localKey) return sendLocal(localKey, req.header("range"), res, asset.mimeType);
  if (faults.storageOutage) throw new AppError(503, "STORAGE_UNAVAILABLE", "Media storage is unavailable");
  // Public sandbox sample: proxied (not redirected) so the origin keeps enforcing authorisation per request.
  const origin = new URL(asset.sourceUrl!);
  let upstream: globalThis.Response;
  try {
    upstream = await fetch(origin, { method: req.method === "HEAD" ? "HEAD" : "GET", headers: req.header("range") ? { range: req.header("range")! } : {}, signal: AbortSignal.timeout(15000) });
  } catch (err) {
    logger.warn({ requestId: req.id, assetId: asset.id, originHost: origin.host, err: (err as Error).name }, "sample media origin unreachable");
    throw new AppError(502, "UPSTREAM_MEDIA_ERROR", "Sample media origin is unreachable");
  }
  if (!upstream.ok) {
    // Path only: never log query strings (may carry tokens) or our own signed stream URL.
    logger.warn({ requestId: req.id, assetId: asset.id, originHost: origin.host, originPath: origin.pathname, upstreamStatus: upstream.status }, "sample media origin rejected request");
    if (upstream.status === 416) return res.status(416).setHeader("content-range", upstream.headers.get("content-range") ?? "").end();
    throw new AppError(502, "UPSTREAM_MEDIA_ERROR", `Sample media origin returned ${upstream.status}`);
  }
  res.status(upstream.status);
  for (const hd of ["content-type", "content-length", "content-range", "accept-ranges"]) {
    const v = upstream.headers.get(hd);
    if (v) res.setHeader(hd, v);
  }
  res.setHeader("cache-control", "private, no-store");
  if (!upstream.body || req.method === "HEAD") return res.end();
  Readable.fromWeb(upstream.body as import("node:stream/web").ReadableStream).pipe(res);
}));

/** Service-to-service access for the media processor (HMAC-signed, short-lived). */
streamRouter.get(/^\/internal\/storage\/(.+)$/, h(async (req, res) => {
  const key = (req.params as Record<string, string>)[0];
  if (!cdn.verify(`/internal/storage/${key}`, req.query.exp, req.query.sig)) throw new AppError(403, "STREAM_URL_INVALID", "Invalid signature");
  if (!(await storage.exists(key))) throw notFound("Object");
  await sendLocal(key, req.header("range"), res, "application/octet-stream");
}));

export { parseRange };
