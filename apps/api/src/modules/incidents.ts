import { Router } from "express";
import { z } from "zod";
import { prisma, json } from "../db";
import { logger } from "../logger";
import { audit } from "../audit";
import { AppError, notFound } from "../http/errors";
import { authenticate, h, ok, pageMeta, paging, requireRole, validate } from "../http/middleware";
import { INCIDENT_STATUS, INCIDENT_TYPES, SEVERITIES } from "../domain/constants";
import { faults, latencyStats, recordLatency, resetLatency } from "../integrations/faults";
import { storage } from "../integrations/storage";
import { enqueueProcessing, retryJob } from "../jobs/processing";
import { entitlementDrift, reconcileEntitlements } from "./subscriptions";

type IncidentType = (typeof INCIDENT_TYPES)[number];

async function event(incidentId: string, level: "info" | "warn" | "error", message: string, data: unknown = {}) {
  logger[level]({ incidentId, ...((data as object) ?? {}) }, message); // structured log line
  return prisma.incidentEvent.create({ data: { incidentId, level, message, data: json.str(data) } });
}

/** Synthetic origin probe: same code path costs (fault latency + storage check) as a stream request. */
async function probeOrigin(samples = 5, stopAboveMs = Infinity) {
  const times: number[] = [];
  for (let i = 0; i < samples; i++) {
    const t0 = Date.now();
    if (faults.cdnLatencyMs) await new Promise((r) => setTimeout(r, faults.cdnLatencyMs));
    await storage.health().catch(() => false);
    const ms = Date.now() - t0;
    times.push(ms);
    recordLatency(ms);
    if (ms > stopAboveMs) break; // SLO already breached; no need to keep probing
  }
  times.sort((a, b) => a - b);
  return { samples: times, p95: times[Math.min(times.length - 1, Math.floor(times.length * 0.95))] };
}

async function storageRoundTrip() {
  try {
    const put = await storage.put(Buffer.from("probe"), ".txt", "probes");
    return await storage.exists(put.key);
  } catch { return false; }
}

interface Playbook {
  title: string; severity: (typeof SEVERITIES)[number];
  simulate(incidentId: string): Promise<unknown>;
  diagnose(incidentId: string): Promise<{ data: Record<string, unknown>; rootCause: string }>;
  recover(incidentId: string): Promise<unknown>;
  regression(incidentId: string): Promise<{ pass: boolean; detail: unknown }>;
}

const playbooks: Record<IncidentType, Playbook> = {
  FAILED_TRANSCODING: {
    title: "Transcoding jobs failing", severity: "SEV2",
    async simulate(id) {
      faults.transcodeFailure = true;
      const asset = await prisma.mediaAsset.findFirst({ where: { status: "READY" }, orderBy: { createdAt: "asc" } });
      if (!asset) return { note: "no asset available for a probe job" };
      const { job } = await enqueueProcessing(asset.id, { idempotencyKey: `incident:${id}` });
      return { fault: "transcodeFailure", probeJobId: job.id, assetId: asset.id };
    },
    async diagnose(id) {
      const [failed, probe] = await Promise.all([
        prisma.processingJob.findMany({ where: { status: { in: ["FAILED", "DEAD"] } }, orderBy: { updatedAt: "desc" }, take: 10, select: { id: true, status: true, attempts: true, lastError: true } }),
        prisma.processingJob.findUnique({ where: { idempotencyKey: `incident:${id}` } }),
      ]);
      return { data: { failedJobs: failed, probeJob: probe, transcoderFaultActive: faults.transcodeFailure },
        rootCause: faults.transcodeFailure ? "Transcoder exits non-zero for every job (fault injected into the transcoding adapter); jobs exhaust retries and move to the dead-letter state." : "No active transcoder fault; failures are job-specific (see lastError)." };
    },
    async recover(id) {
      faults.transcodeFailure = false;
      const probe = await prisma.processingJob.findUnique({ where: { idempotencyKey: `incident:${id}` } });
      if (probe && ["FAILED", "DEAD"].includes(probe.status)) await retryJob(probe.id);
      return { faultCleared: true, retriedJob: probe?.id ?? null };
    },
    async regression(id) {
      const probe = await prisma.processingJob.findUnique({ where: { idempotencyKey: `incident:${id}` } });
      return { pass: !faults.transcodeFailure && (!probe || probe.status === "SUCCEEDED"), detail: { faultActive: faults.transcodeFailure, probeStatus: probe?.status ?? "none", probeError: probe?.lastError } };
    },
  },
  PLAYBACK_INTERRUPTION: {
    title: "Viewers report playback stopping mid-stream", severity: "SEV2",
    async simulate() {
      // Sessions whose expiry passed without being closed: the stream origin rejects their range requests.
      const active = await prisma.playbackSession.findMany({ where: { status: "ACTIVE" }, take: 5 });
      await prisma.playbackSession.updateMany({ where: { id: { in: active.map((s) => s.id) } }, data: { expiresAt: new Date(Date.now() - 60_000), lastHeartbeatAt: new Date(Date.now() - 10 * 60_000) } });
      return { zombieSessions: active.map((s) => s.id) };
    },
    async diagnose() {
      const now = new Date();
      const [zombies, recentEnds] = await Promise.all([
        prisma.playbackSession.findMany({ where: { status: "ACTIVE", expiresAt: { lte: now } }, select: { id: true, userId: true, lastHeartbeatAt: true, expiresAt: true } }),
        prisma.playbackSession.groupBy({ by: ["endReason"], where: { endedAt: { gte: new Date(now.getTime() - 3600_000) } }, _count: { _all: true } }),
      ]);
      return { data: { zombieSessions: zombies, endReasonsLastHour: recentEnds.map((r) => ({ reason: r.endReason, count: r._count._all })) },
        rootCause: zombies.length ? `${zombies.length} session(s) stopped sending heartbeats; their TTL elapsed so stream range requests return 410 SESSION_EXPIRED.` : "No expired-but-active sessions; interruption not caused by session TTL." };
    },
    async recover() {
      const r = await prisma.playbackSession.updateMany({ where: { status: "ACTIVE", expiresAt: { lte: new Date() } }, data: { status: "EXPIRED", endedAt: new Date(), endReason: "HEARTBEAT_TIMEOUT" } });
      return { expiredSessions: r.count, clientAction: "player re-authorises automatically on 410 and resumes from saved progress" };
    },
    async regression() {
      const zombies = await prisma.playbackSession.count({ where: { status: "ACTIVE", expiresAt: { lte: new Date() } } });
      return { pass: zombies === 0, detail: { zombieSessions: zombies } };
    },
  },
  ENTITLEMENT_MISMATCH: {
    title: "Subscribers and entitlements out of sync", severity: "SEV1",
    async simulate() {
      const subs = await prisma.subscription.findMany({ where: { status: "ACTIVE", currentPeriodEnd: { gt: new Date() } }, take: 2, orderBy: { createdAt: "asc" } });
      if (subs[0]) await prisma.subscription.update({ where: { id: subs[0].id }, data: { currentPeriodEnd: new Date(Date.now() - 3600_000) } }); // lapsed but still ACTIVE
      if (subs[1]) await prisma.entitlement.updateMany({ where: { subscriptionId: subs[1].id }, data: { revokedAt: new Date() } }); // paying user lost access
      return { lapsedSubscription: subs[0]?.id, missingEntitlementFor: subs[1]?.id };
    },
    async diagnose() {
      const drift = await entitlementDrift();
      return { data: { drift }, rootCause: drift.total ? `Billing state and entitlements diverged: ${drift.lapsedActive} lapsed-but-active subscription(s), ${drift.missing} active subscription(s) without entitlement, ${drift.orphaned} orphaned entitlement(s). Renewal/expiry processing was skipped.` : "No drift detected." };
    },
    async recover() { return reconcileEntitlements(); },
    async regression() { const drift = await entitlementDrift(); return { pass: drift.total === 0, detail: drift }; },
  },
  HIGH_LATENCY: {
    title: "High CDN / origin latency", severity: "SEV3",
    async simulate() { faults.cdnLatencyMs = 1500; resetLatency(); return { injectedLatencyMs: 1500 }; },
    async diagnose() {
      const probe = await probeOrigin(2);
      return { data: { probe, rolling: latencyStats(), injectedLatencyMs: faults.cdnLatencyMs },
        rootCause: probe.p95 > 1000 ? `Origin p95 ${probe.p95}ms (SLO 500ms). Delay is added before the storage read on every stream request (degraded CDN edge simulated).` : "Latency within SLO." };
    },
    async recover() { faults.cdnLatencyMs = 0; resetLatency(); return { action: "failed over to healthy edge (latency fault cleared)" }; },
    async regression() { const probe = await probeOrigin(5, 500); return { pass: probe.p95 < 500, detail: probe }; },
  },
  STORAGE_OUTAGE: {
    title: "Media storage outage", severity: "SEV1",
    async simulate() { faults.storageOutage = true; return { fault: "storageOutage" }; },
    async diagnose() {
      const healthy = await storage.health().catch(() => false);
      return { data: { storageHealthy: healthy, adapter: storage.name, roundTrip: await storageRoundTrip() },
        rootCause: healthy ? "Storage healthy." : "Storage adapter is unreachable; uploads, thumbnails and local-media streams return 503 STORAGE_UNAVAILABLE. Remote sample streams are also blocked by the origin guard." };
    },
    async recover() { faults.storageOutage = false; return { action: "storage endpoint restored / failover completed" }; },
    async regression() { const rt = await storageRoundTrip(); return { pass: rt, detail: { writeReadRoundTrip: rt } }; },
  },
};

export const incidentRouter = Router();
incidentRouter.use(authenticate(), requireRole("MEDIA_OPS"));

incidentRouter.get("/", h(async (req, res) => {
  const { page, pageSize, skip, take } = paging(req.query);
  const where = req.query.status ? { status: String(req.query.status) } : {};
  const [items, total] = await Promise.all([prisma.incident.findMany({ where, skip, take, orderBy: { createdAt: "desc" } }), prisma.incident.count({ where })]);
  ok(res, items.map((i) => ({ ...i, diagnostics: json.parse(i.diagnostics) })), { ...pageMeta(page, pageSize, total), activeFaults: { ...faults } });
}));

incidentRouter.get("/:id", h(async (req, res) => {
  const i = await prisma.incident.findUnique({ where: { id: req.params.id }, include: { events: { orderBy: { createdAt: "asc" } } } });
  if (!i) throw notFound("Incident");
  ok(res, { ...i, diagnostics: json.parse(i.diagnostics), events: i.events.map((e) => ({ ...e, data: json.parse(e.data) })) });
}));

incidentRouter.post("/", requireRole("ADMIN"), h(async (req, res) => {
  const b = validate(z.object({ type: z.enum(INCIDENT_TYPES), title: z.string().min(3).max(200), severity: z.enum(SEVERITIES), description: z.string().max(2000).optional() }), req.body);
  const i = await prisma.incident.create({ data: { type: b.type, title: b.title, severity: b.severity, createdById: req.user!.id } });
  await event(i.id, "warn", "Incident opened manually", { description: b.description });
  await audit(req, "INCIDENT_CREATED", "Incident", i.id);
  ok(res, i, undefined, 201);
}));

incidentRouter.post("/simulate", requireRole("ADMIN"), h(async (req, res) => {
  const { type } = validate(z.object({ type: z.enum(INCIDENT_TYPES) }), req.body);
  const pb = playbooks[type];
  const i = await prisma.incident.create({ data: { type, title: `[SIMULATED] ${pb.title}`, severity: pb.severity, createdById: req.user!.id } });
  const injected = await pb.simulate(i.id);
  await event(i.id, "error", "Fault injected by incident simulator", injected);
  const d = await pb.diagnose(i.id);
  await prisma.incident.update({ where: { id: i.id }, data: { diagnostics: json.str(d.data) } });
  await event(i.id, "warn", "Automated alert fired: initial diagnostics captured", d.data);
  await audit(req, "INCIDENT_SIMULATED", "Incident", i.id, { type });
  ok(res, { ...i, diagnostics: d.data }, undefined, 201);
}));

incidentRouter.post("/:id/investigate", h(async (req, res) => {
  const i = await prisma.incident.findUnique({ where: { id: req.params.id } });
  if (!i) throw notFound("Incident");
  const d = await playbooks[i.type as IncidentType].diagnose(i.id);
  const updated = await prisma.incident.update({ where: { id: i.id }, data: { status: i.status === "OPEN" ? "INVESTIGATING" : i.status, diagnostics: json.str(d.data), rootCause: i.rootCause ?? d.rootCause } });
  await event(i.id, "info", "Investigation: diagnostics refreshed", { rootCauseHypothesis: d.rootCause });
  ok(res, { ...updated, diagnostics: d.data, rootCauseHypothesis: d.rootCause });
}));

incidentRouter.post("/:id/recover", h(async (req, res) => {
  const i = await prisma.incident.findUnique({ where: { id: req.params.id } });
  if (!i) throw notFound("Incident");
  if (i.status === "RESOLVED") throw new AppError(409, "INCIDENT_RESOLVED", "Incident is already resolved");
  const result = await playbooks[i.type as IncidentType].recover(i.id);
  await prisma.incident.update({ where: { id: i.id }, data: { status: "MITIGATED" } });
  await event(i.id, "info", "Recovery action executed", result);
  await audit(req, "INCIDENT_RECOVERY", "Incident", i.id, result);
  ok(res, { status: "MITIGATED", result });
}));

incidentRouter.post("/:id/resolve", h(async (req, res) => {
  const b = validate(z.object({ rootCause: z.string().min(10).max(2000).optional(), resolutionNotes: z.string().min(10).max(4000) }), req.body);
  const i = await prisma.incident.findUnique({ where: { id: req.params.id } });
  if (!i) throw notFound("Incident");
  const check = await playbooks[i.type as IncidentType].regression(i.id);
  await event(i.id, check.pass ? "info" : "error", `Regression check ${check.pass ? "passed" : "FAILED"}`, check.detail);
  if (!check.pass) {
    await prisma.incident.update({ where: { id: i.id }, data: { regressionPass: false } });
    throw new AppError(409, "REGRESSION_CHECK_FAILED", "The fault is still reproducible; incident cannot be resolved yet", check.detail);
  }
  const updated = await prisma.incident.update({ where: { id: i.id }, data: { status: "RESOLVED", regressionPass: true, resolvedAt: new Date(), rootCause: b.rootCause ?? i.rootCause, resolutionNotes: b.resolutionNotes } });
  await audit(req, "INCIDENT_RESOLVED", "Incident", i.id);
  ok(res, updated);
}));

incidentRouter.patch("/:id", h(async (req, res) => {
  const b = validate(z.object({ status: z.enum(INCIDENT_STATUS).exclude(["RESOLVED"]).optional(), severity: z.enum(SEVERITIES).optional() }), req.body);
  const updated = await prisma.incident.update({ where: { id: req.params.id }, data: b });
  await event(updated.id, "info", "Incident updated", b);
  ok(res, updated);
}));

export { playbooks };
