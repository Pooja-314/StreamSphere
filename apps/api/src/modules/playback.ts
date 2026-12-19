import { randomUUID } from "node:crypto";
import { Router } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { config } from "../config";
import { prisma, lockUser } from "../db";
import { audit } from "../audit";
import { AppError, forbidden, notFound } from "../http/errors";
import { authenticate, h, idempotent, ok, requireRole, validate, type AuthUser } from "../http/middleware";
import { cdn } from "../integrations/signer";
import { activeEntitlement } from "./entitlements";

const authorizeSchema = z.object({
  contentId: z.string().min(1),
  deviceFingerprint: z.string().min(6).max(128),
  deviceName: z.string().min(1).max(80).default("Web browser"),
});
const progressSchema = z.object({
  positionSec: z.number().int().min(0).max(60 * 60 * 24),
  durationSec: z.number().int().min(1).max(60 * 60 * 24).optional(),
  clientTimestamp: z.coerce.date().optional(),
});

const streamPath = (sid: string) => `/api/v1/stream/${sid}`;

export async function authorizePlayback(user: AuthUser, input: z.infer<typeof authorizeSchema>) {
  const content = await prisma.content.findFirst({ where: { id: input.contentId, status: "PUBLISHED" } });
  if (!content) throw notFound("Content");
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    await lockUser(tx, user.id); // serialises concurrent authorisations for one account
    const ent = await activeEntitlement(user.id, tx, now);
    if (!ent) {
      const hadAny = await tx.subscription.count({ where: { userId: user.id } });
      throw new AppError(403, hadAny ? "SUBSCRIPTION_EXPIRED" : "SUBSCRIPTION_REQUIRED", hadAny ? "Your subscription has expired. Renew to continue watching." : "An active subscription is required to watch this title.");
    }
    if (content.requiredTier > ent.tier) throw new AppError(403, "PLAN_UPGRADE_REQUIRED", "Your plan does not include this title.", { requiredTier: content.requiredTier, currentTier: ent.tier });

    const device = await tx.device.upsert({
      where: { userId_fingerprint: { userId: user.id, fingerprint: input.deviceFingerprint } },
      create: { userId: user.id, fingerprint: input.deviceFingerprint, name: input.deviceName },
      update: { lastSeenAt: now, name: input.deviceName },
    });
    await tx.playbackSession.updateMany({ where: { userId: user.id, status: "ACTIVE", expiresAt: { lte: now } }, data: { status: "EXPIRED", endedAt: now, endReason: "TTL_ELAPSED" } });
    await tx.playbackSession.updateMany({ where: { userId: user.id, deviceId: device.id, status: "ACTIVE" }, data: { status: "ENDED", endedAt: now, endReason: "REPLACED_ON_SAME_DEVICE" } });
    const active = await tx.playbackSession.findMany({ where: { userId: user.id, status: "ACTIVE" }, include: { device: true } });
    if (active.length >= ent.maxDevices) {
      throw new AppError(409, "DEVICE_LIMIT_REACHED", `Your plan allows ${ent.maxDevices} simultaneous stream(s). Stop playback on another device first.`, {
        maxDevices: ent.maxDevices,
        activeSessions: active.map((s) => ({ id: s.id, device: s.device.name, startedAt: s.startedAt })),
      });
    }
    const jti = randomUUID();
    const session = await tx.playbackSession.create({
      data: { userId: user.id, contentId: content.id, deviceId: device.id, tokenJti: jti, expiresAt: new Date(now.getTime() + config.SESSION_TTL_SEC * 1000) },
    });
    await tx.content.update({ where: { id: content.id }, data: { popularity: { increment: 1 } } });
    const progress = await tx.viewingProgress.findUnique({ where: { userId_contentId: { userId: user.id, contentId: content.id } } });
    return { session, jti, progress };
  });
  const playbackToken = jwt.sign({ sid: result.session.id, cid: content.id }, config.PLAYBACK_SIGNING_SECRET, {
    subject: user.id, jwtid: result.jti, audience: "playback", expiresIn: config.PLAYBACK_TOKEN_TTL_SEC, algorithm: "HS256",
  });
  return {
    sessionId: result.session.id,
    playbackToken,
    tokenExpiresAt: new Date(Date.now() + config.PLAYBACK_TOKEN_TTL_SEC * 1000),
    sessionExpiresAt: result.session.expiresAt,
    resumePositionSec: result.progress && !result.progress.completed ? result.progress.positionSec : 0,
  };
}

/** Exchanges a one-time playback token for a short-lived signed stream URL. Second use => replay. */
export async function redeemToken(user: AuthUser, token: string) {
  let p: jwt.JwtPayload;
  try {
    p = jwt.verify(token, config.PLAYBACK_SIGNING_SECRET, { audience: "playback", algorithms: ["HS256"] }) as jwt.JwtPayload;
  } catch (e) {
    throw new AppError(401, (e as Error).name === "TokenExpiredError" ? "PLAYBACK_TOKEN_EXPIRED" : "PLAYBACK_TOKEN_INVALID", "Playback token is invalid or expired");
  }
  if (p.sub !== user.id) throw forbidden("Playback token was issued to another user");
  const session = await prisma.playbackSession.findUnique({ where: { id: p.sid } });
  if (!session || session.tokenJti !== p.jti) throw new AppError(401, "PLAYBACK_TOKEN_INVALID", "Playback token is invalid");
  await assertSessionPlayable(session);
  const claim = await prisma.playbackSession.updateMany({ where: { id: session.id, tokenRedeemedAt: null }, data: { tokenRedeemedAt: new Date() } });
  if (claim.count === 0) {
    await audit(null, "PLAYBACK_TOKEN_REPLAY_BLOCKED", "PlaybackSession", session.id, { userId: user.id });
    throw new AppError(409, "PLAYBACK_TOKEN_REPLAYED", "This playback token has already been used");
  }
  const signed = cdn.sign(streamPath(session.id));
  return { streamUrl: signed.url, streamUrlExpiresAt: new Date(signed.exp * 1000), sessionId: session.id };
}

export async function assertSessionPlayable(session: { id: string; userId: string; contentId: string; status: string; expiresAt: Date }) {
  if (session.status !== "ACTIVE") throw new AppError(410, "SESSION_INACTIVE", `Playback session is ${session.status.toLowerCase()}`);
  if (session.expiresAt <= new Date()) {
    await prisma.playbackSession.update({ where: { id: session.id }, data: { status: "EXPIRED", endedAt: new Date(), endReason: "TTL_ELAPSED" } });
    throw new AppError(410, "SESSION_EXPIRED", "Playback session has expired");
  }
  const ent = await activeEntitlement(session.userId);
  const content = await prisma.content.findUnique({ where: { id: session.contentId }, select: { requiredTier: true } });
  if (!ent || (content && content.requiredTier > ent.tier)) {
    await prisma.playbackSession.update({ where: { id: session.id }, data: { status: "REVOKED", endedAt: new Date(), endReason: "ENTITLEMENT_LOST" } });
    throw new AppError(403, "SUBSCRIPTION_EXPIRED", "Your subscription no longer covers this title");
  }
}

/** Last-write-wins on the *client* timestamp so a delayed request from an old tab cannot rewind progress. */
export async function syncProgress(userId: string, contentId: string, input: z.infer<typeof progressSchema>) {
  const content = await prisma.content.findUnique({ where: { id: contentId }, select: { durationSec: true } });
  if (!content) throw notFound("Content");
  const durationSec = input.durationSec ?? content.durationSec;
  const positionSec = Math.min(input.positionSec, durationSec);
  const clientUpdatedAt = input.clientTimestamp ?? new Date();
  const completed = positionSec >= durationSec * 0.95;
  const where = { userId_contentId: { userId, contentId } };
  const current = await prisma.viewingProgress.findUnique({ where });
  if (current && current.clientUpdatedAt > clientUpdatedAt) return { applied: false, progress: current };
  const progress = await prisma.viewingProgress.upsert({
    where, create: { userId, contentId, positionSec, durationSec, completed, clientUpdatedAt }, update: { positionSec, durationSec, completed, clientUpdatedAt },
  });
  return { applied: true, progress };
}

async function ownedSession(user: AuthUser, id: string) {
  const s = await prisma.playbackSession.findUnique({ where: { id } });
  if (!s) throw notFound("Playback session");
  if (s.userId !== user.id && !["ADMIN", "SUBSCRIPTION_SUPPORT"].includes(user.role)) throw forbidden();
  return s;
}

export const playbackRouter = Router();
playbackRouter.use(authenticate());

playbackRouter.post("/authorize", idempotent("playback.authorize"), h(async (req, res) => {
  ok(res, await authorizePlayback(req.user!, validate(authorizeSchema, req.body)), undefined, 201);
}));

playbackRouter.post("/redeem", h(async (req, res) => {
  const { token } = validate(z.object({ token: z.string().min(10) }), req.body);
  ok(res, await redeemToken(req.user!, token));
}));

playbackRouter.post("/sessions/:id/heartbeat", h(async (req, res) => {
  const s = await ownedSession(req.user!, req.params.id);
  if (s.userId !== req.user!.id) throw forbidden();
  const body = validate(progressSchema, req.body);
  await assertSessionPlayable(s);
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_SEC * 1000);
  await prisma.playbackSession.update({ where: { id: s.id }, data: { lastHeartbeatAt: new Date(), expiresAt } });
  const sync = await syncProgress(s.userId, s.contentId, body);
  const signed = cdn.sign(streamPath(s.id));
  ok(res, { sessionExpiresAt: expiresAt, streamUrl: signed.url, progress: sync.progress, progressApplied: sync.applied });
}));

playbackRouter.post("/sessions/:id/end", h(async (req, res) => {
  const s = await ownedSession(req.user!, req.params.id);
  const body = progressSchema.partial().parse(req.body ?? {});
  if (s.status === "ACTIVE") await prisma.playbackSession.update({ where: { id: s.id }, data: { status: "ENDED", endedAt: new Date(), endReason: "USER_STOPPED" } });
  if (body.positionSec !== undefined) await syncProgress(s.userId, s.contentId, { positionSec: body.positionSec, durationSec: body.durationSec, clientTimestamp: body.clientTimestamp });
  ok(res, { ended: true });
}));

playbackRouter.post("/sessions/:id/revoke", h(async (req, res) => {
  const s = await ownedSession(req.user!, req.params.id);
  await prisma.playbackSession.update({ where: { id: s.id }, data: { status: "REVOKED", endedAt: new Date(), endReason: s.userId === req.user!.id ? "USER_REVOKED" : "STAFF_REVOKED" } });
  await audit(req, "PLAYBACK_SESSION_REVOKED", "PlaybackSession", s.id);
  ok(res, { revoked: true });
}));

playbackRouter.get("/sessions", h(async (req, res) => {
  const now = new Date();
  const sessions = await prisma.playbackSession.findMany({
    where: { userId: req.user!.id }, include: { device: true, content: { select: { title: true, slug: true } } }, orderBy: { startedAt: "desc" }, take: 50,
  });
  ok(res, sessions.map((s) => ({ ...s, tokenJti: undefined, status: s.status === "ACTIVE" && s.expiresAt <= now ? "EXPIRED" : s.status })));
}));

playbackRouter.get("/admin/sessions", requireRole("SUBSCRIPTION_SUPPORT"), h(async (req, res) => {
  const sessions = await prisma.playbackSession.findMany({
    where: { status: "ACTIVE", expiresAt: { gt: new Date() } }, include: { device: true, user: { select: { email: true } }, content: { select: { title: true } } }, orderBy: { startedAt: "desc" }, take: 100,
  });
  ok(res, sessions.map((s) => ({ ...s, tokenJti: undefined })));
}));

export { progressSchema, streamPath };
