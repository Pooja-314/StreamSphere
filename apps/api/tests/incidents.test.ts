import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { api, auth, freshDb, login, prisma } from "./helpers";
import * as mediaService from "../src/integrations/mediaService";
import { faults } from "../src/integrations/faults";
import { processJob } from "../src/jobs/processing";

let admin: string;
beforeAll(async () => { await freshDb(); admin = await login("admin@streamsphere.test"); });
afterAll(() => vi.restoreAllMocks());

async function lifecycle(type: string, afterRecover?: (incidentId: string) => Promise<void>) {
  const sim = await api().post("/api/v1/incidents/simulate").set(auth(admin)).send({ type });
  expect(sim.status).toBe(201);
  const id = sim.body.data.id;
  const inv = await api().post(`/api/v1/incidents/${id}/investigate`).set(auth(admin));
  expect(inv.body.data.status).toBe("INVESTIGATING");
  expect(inv.body.data.rootCauseHypothesis).toBeTruthy();
  // resolving before recovery must fail the regression check
  const early = await api().post(`/api/v1/incidents/${id}/resolve`).set(auth(admin)).send({ resolutionNotes: "Trying to close too early" });
  expect(early.status).toBe(409);
  expect(early.body.error.code).toBe("REGRESSION_CHECK_FAILED");
  expect((await api().post(`/api/v1/incidents/${id}/recover`).set(auth(admin))).body.data.status).toBe("MITIGATED");
  if (afterRecover) await afterRecover(id);
  const res = await api().post(`/api/v1/incidents/${id}/resolve`).set(auth(admin)).send({ resolutionNotes: "Recovered via playbook; regression check passed." });
  expect(res.status).toBe(200);
  expect(res.body.data).toMatchObject({ status: "RESOLVED", regressionPass: true });
  const detail = await api().get(`/api/v1/incidents/${id}`).set(auth(admin));
  expect(detail.body.data.events.length).toBeGreaterThanOrEqual(5);
  return id;
}

describe("incident simulation & recovery (regression tests)", () => {
  it("ENTITLEMENT_MISMATCH: drift detected, reconciled, verified", async () => { await lifecycle("ENTITLEMENT_MISMATCH"); });
  it("STORAGE_OUTAGE: storage fault cleared and round-trip verified", async () => { await lifecycle("STORAGE_OUTAGE"); expect(faults.storageOutage).toBe(false); });
  it("HIGH_LATENCY: p95 restored below SLO", async () => { await lifecycle("HIGH_LATENCY"); expect(faults.cdnLatencyMs).toBe(0); }, 60000);
  it("PLAYBACK_INTERRUPTION: zombie sessions cleaned up", async () => {
    const s = await prisma.playbackSession.findFirstOrThrow({});
    await prisma.playbackSession.create({ data: { userId: s.userId, contentId: s.contentId, deviceId: s.deviceId, tokenJti: "incident-live-session", expiresAt: new Date(Date.now() + 300_000) } });
    await lifecycle("PLAYBACK_INTERRUPTION");
  });
  it("FAILED_TRANSCODING: probe job dead-letters, recovers after fault cleared", async () => {
    vi.spyOn(mediaService, "callMediaService").mockResolvedValue({ valid: true, errors: [], metadata: { duration_sec: 10 }, renditions: [], engine: "mock" } as never);
    await lifecycle("FAILED_TRANSCODING", async (id) => {
      const job = await prisma.processingJob.findUniqueOrThrow({ where: { idempotencyKey: `incident:${id}` } });
      await processJob(job.id); // worker picks up the retried job
    });
  });
  it("only admins can simulate incidents", async () => {
    const r = await api().post("/api/v1/incidents/simulate").set(auth(await login("mediaops@streamsphere.test"))).send({ type: "STORAGE_OUTAGE" });
    expect(r.status).toBe(403);
  });
});
