import { Router } from "express";
import { Redis } from "ioredis";
import { z } from "zod";
import { prisma, ci, isSqliteMode } from "../db";
import { audit } from "../audit";
import { AppError, notFound } from "../http/errors";
import { authenticate, h, ok, pageMeta, paging, requireRole, validate } from "../http/middleware";
import { ROLES } from "../domain/constants";
import { storage } from "../integrations/storage";
import { cdn } from "../integrations/signer";
import { paymentProvider } from "../integrations/payments";
import { email } from "../integrations/email";
import { faults, latencyStats } from "../integrations/faults";
import { mediaServiceHealthy } from "../integrations/mediaService";
import { queueMode } from "../jobs/queue";
import { config } from "../config";

export async function healthReport() {
  const [db, store, media] = await Promise.all([
    prisma.$queryRaw`SELECT 1`.then(() => true, () => false),
    storage.health().catch(() => false),
    mediaServiceHealthy(),
  ]);
  let redis: boolean | null = null;
  if (config.REDIS_URL) {
    const c = new Redis(config.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 1500 });
    redis = await c.connect().then(() => c.ping()).then(() => true, () => false).finally(() => c.disconnect());
  }
  const latency = latencyStats();
  const components = {
    database: { up: db, detail: isSqliteMode ? "SQLite demo mode (ephemeral)" : "PostgreSQL" },
    redis: { up: redis, detail: redis === null ? "not configured — in-process job runner" : "BullMQ queue backend" },
    storage: { up: store, detail: storage.name },
    mediaService: { up: media, detail: config.MEDIA_SERVICE_URL },
    cdn: { up: latency.p95 < 1500, detail: `${cdn.name}; p95 ${latency.p95}ms over ${latency.count} requests` },
  };
  const critical = db && store;
  return { status: !critical ? "down" : Object.values(components).every((c) => c.up !== false) ? "ok" : "degraded", components, queueMode: queueMode(), faults: { ...faults }, latency };
}

export const adminRouter = Router();
adminRouter.use(authenticate(), requireRole("ADMIN"));

adminRouter.get("/users", h(async (req, res) => {
  const { page, pageSize, skip, take } = paging(req.query);
  const q = String(req.query.q ?? "").trim();
  const where = { ...(q ? { OR: [{ email: ci(q) }, { name: ci(q) }] } : {}), ...(req.query.role ? { roleName: String(req.query.role) } : {}) };
  const [items, total] = await Promise.all([
    prisma.user.findMany({ where, skip, take, orderBy: { createdAt: "desc" }, select: { id: true, email: true, name: true, roleName: true, status: true, createdAt: true, subscriptions: { orderBy: { createdAt: "desc" }, take: 1, include: { plan: { select: { name: true } } } } } }),
    prisma.user.count({ where }),
  ]);
  ok(res, items, pageMeta(page, pageSize, total));
}));

adminRouter.patch("/users/:id", h(async (req, res) => {
  const b = validate(z.object({ role: z.enum(ROLES).optional(), status: z.enum(["ACTIVE", "SUSPENDED"]).optional() }), req.body);
  if (req.params.id === req.user!.id) throw new AppError(422, "SELF_MODIFICATION", "Administrators cannot change their own role or status");
  const before = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!before) throw notFound("User");
  const user = await prisma.user.update({ where: { id: req.params.id }, data: { ...(b.role ? { roleName: b.role } : {}), ...(b.status ? { status: b.status } : {}) }, select: { id: true, email: true, roleName: true, status: true } });
  if (b.status === "SUSPENDED" || b.role) {
    // Role/status changes take effect immediately: existing refresh tokens and streams are revoked.
    await prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await prisma.playbackSession.updateMany({ where: { userId: user.id, status: "ACTIVE" }, data: { status: "REVOKED", endedAt: new Date(), endReason: "ACCOUNT_CHANGED" } });
  }
  await audit(req, "USER_UPDATED", "User", user.id, { before: { role: before.roleName, status: before.status }, after: b });
  ok(res, user);
}));

adminRouter.get("/roles", h(async (_req, res) => {
  const roles = await prisma.role.findMany({ include: { _count: { select: { users: true } } } });
  ok(res, roles.map((r) => ({ name: r.name, description: r.description, users: r._count.users })));
}));

adminRouter.get("/subscriptions", h(async (req, res) => {
  const { page, pageSize, skip, take } = paging(req.query);
  const where = req.query.status ? { status: String(req.query.status) } : {};
  const [items, total] = await Promise.all([
    prisma.subscription.findMany({ where, skip, take, orderBy: { createdAt: "desc" }, include: { plan: true, user: { select: { email: true, name: true } } } }),
    prisma.subscription.count({ where }),
  ]);
  ok(res, items, pageMeta(page, pageSize, total));
}));

adminRouter.get("/analytics", h(async (_req, res) => {
  const now = new Date();
  const since = new Date(now.getTime() - 14 * 86400_000);
  const [users, activeSubs, expiredSubs, contentCount, sessions, topContent, plans, jobs, openIncidents, payments, sessionsByStatus] = await Promise.all([
    prisma.user.count(),
    prisma.subscription.findMany({ where: { status: "ACTIVE", currentPeriodEnd: { gt: now } }, include: { plan: true } }),
    prisma.subscription.count({ where: { OR: [{ status: "EXPIRED" }, { status: "ACTIVE", currentPeriodEnd: { lte: now } }] } }),
    prisma.content.groupBy({ by: ["type"], where: { status: "PUBLISHED" }, _count: { _all: true } }),
    prisma.playbackSession.findMany({ where: { startedAt: { gte: since } }, select: { startedAt: true } }),
    prisma.content.findMany({ where: { status: "PUBLISHED" }, orderBy: { popularity: "desc" }, take: 8, select: { title: true, popularity: true, type: true } }),
    prisma.plan.findMany(),
    prisma.processingJob.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.incident.count({ where: { status: { not: "RESOLVED" } } }),
    prisma.payment.aggregate({ where: { status: "SUCCEEDED" }, _sum: { amountCents: true } }),
    prisma.playbackSession.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const days: Record<string, number> = {};
  for (let i = 13; i >= 0; i--) days[new Date(now.getTime() - i * 86400_000).toISOString().slice(0, 10)] = 0;
  for (const s of sessions) { const d = s.startedAt.toISOString().slice(0, 10); if (d in days) days[d]++; }
  const genreRows = await prisma.genre.findMany({ include: { _count: { select: { contents: true } } } });
  ok(res, {
    kpis: {
      users, activeSubscriptions: activeSubs.length, expiredSubscriptions: expiredSubs,
      mrrCents: activeSubs.reduce((s, x) => s + x.plan.priceCents, 0), sandboxRevenueCents: payments._sum.amountCents ?? 0,
      playsLast14d: sessions.length, openIncidents,
    },
    playsPerDay: Object.entries(days).map(([date, plays]) => ({ date, plays })),
    contentByType: Object.fromEntries(contentCount.map((c) => [c.type, c._count._all])),
    subscriptionsByPlan: plans.map((p) => ({ plan: p.name, active: activeSubs.filter((s) => s.planId === p.id).length })),
    topContent, jobStatus: Object.fromEntries(jobs.map((j) => [j.status, j._count._all])),
    sessionStatus: Object.fromEntries(sessionsByStatus.map((j) => [j.status, j._count._all])),
    genres: genreRows.map((g) => ({ name: g.name, titles: g._count.contents })),
  });
}));

adminRouter.get("/audit-logs", h(async (req, res) => {
  const { page, pageSize, skip, take } = paging(req.query);
  const where = { ...(req.query.action ? { action: String(req.query.action) } : {}), ...(req.query.entityType ? { entityType: String(req.query.entityType) } : {}) };
  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({ where, skip, take, orderBy: { createdAt: "desc" }, include: { actor: { select: { email: true } } } }),
    prisma.auditLog.count({ where }),
  ]);
  ok(res, items, pageMeta(page, pageSize, total));
}));

adminRouter.get("/notifications", h(async (req, res) => {
  const { page, pageSize, skip, take } = paging(req.query);
  const [items, total] = await Promise.all([prisma.notification.findMany({ skip, take, orderBy: { createdAt: "desc" } }), prisma.notification.count()]);
  ok(res, items, pageMeta(page, pageSize, total));
}));

adminRouter.get("/system", h(async (_req, res) => {
  ok(res, {
    ...(await healthReport()),
    integrations: [
      { name: "Object storage", adapter: storage.name, mode: "SANDBOX" },
      { name: "Signed URLs / CDN", adapter: cdn.name, mode: "SANDBOX" },
      { name: "Transcoding", adapter: "FastAPI + FFmpeg (local)", mode: "LOCAL" },
      { name: "Payments", adapter: paymentProvider.name, mode: "SANDBOX" },
      { name: "Email", adapter: email.name, mode: "SANDBOX" },
    ],
  });
}));
