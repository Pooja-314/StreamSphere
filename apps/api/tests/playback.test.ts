import { beforeAll, describe, expect, it } from "vitest";
import { api, auth, contentId, freshDb, login, prisma, tier1Content, userId } from "./helpers";

beforeAll(freshDb);

const authorize = (token: string, cid: string, device = "device-fp-0001", key?: string) => {
  const req = api().post("/api/v1/playback/authorize").set(auth(token));
  if (key) req.set("Idempotency-Key", key);
  return req.send({ contentId: cid, deviceFingerprint: device, deviceName: "Test browser" });
};

describe("playback entitlement & sessions", () => {
  it("expired subscribers cannot start playback (backend enforced)", async () => {
    const t = await login("viewer09@streamsphere.test"); // seeded EXPIRED
    const r = await authorize(t, await tier1Content());
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("SUBSCRIPTION_EXPIRED");
  });

  it("users with no subscription get SUBSCRIPTION_REQUIRED; canceled users are blocked", async () => {
    expect((await authorize(await login("viewer12@streamsphere.test"), await tier1Content())).body.error.code).toBe("SUBSCRIPTION_REQUIRED");
    expect((await authorize(await login("viewer11@streamsphere.test"), await tier1Content())).status).toBe(403);
  });

  it("plan tier must cover the title", async () => {
    const premiumTitle = await prisma.content.findFirstOrThrow({ where: { requiredTier: 3, status: "PUBLISHED" } });
    const r = await authorize(await login("viewer03@streamsphere.test"), premiumTitle.id); // BASIC
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("PLAN_UPGRADE_REQUIRED");
  });

  it("issues a one-time playback token; replay is rejected", async () => {
    const t = await login("viewer01@streamsphere.test");
    const a = await authorize(t, await contentId());
    expect(a.status).toBe(201);
    const first = await api().post("/api/v1/playback/redeem").set(auth(t)).send({ token: a.body.data.playbackToken });
    expect(first.status).toBe(200);
    expect(first.body.data.streamUrl).toMatch(/\/api\/v1\/stream\/.+\?exp=\d+&sig=/);
    const replay = await api().post("/api/v1/playback/redeem").set(auth(t)).send({ token: a.body.data.playbackToken });
    expect(replay.status).toBe(409);
    expect(replay.body.error.code).toBe("PLAYBACK_TOKEN_REPLAYED");
    expect(await prisma.auditLog.count({ where: { action: "PLAYBACK_TOKEN_REPLAY_BLOCKED" } })).toBe(1);
  });

  it("a playback token issued to one user cannot be redeemed by another", async () => {
    const a = await authorize(await login("viewer04@streamsphere.test"), await tier1Content(), "dev-x-0001");
    const r = await api().post("/api/v1/playback/redeem").set(auth(await login("viewer05@streamsphere.test"))).send({ token: a.body.data.playbackToken });
    expect(r.status).toBe(403);
  });

  it("enforces concurrent device limits under parallel requests (BASIC = 1 stream)", async () => {
    const t = await login("viewer06@streamsphere.test"); // BASIC
    const cid = await tier1Content();
    const results = await Promise.all(["phone-0001", "tv-00000001", "laptop-0001"].map((d) => authorize(t, cid, d)));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe("DEVICE_LIMIT_REACHED");
    expect(await prisma.playbackSession.count({ where: { userId: await userId("viewer06@streamsphere.test"), status: "ACTIVE" } })).toBe(1);
  });

  it("restarting on the same device replaces the old session instead of consuming a slot", async () => {
    const t = await login("viewer06@streamsphere.test");
    const cid = await tier1Content();
    const winner = await prisma.playbackSession.findFirstOrThrow({ where: { userId: await userId("viewer06@streamsphere.test"), status: "ACTIVE" }, include: { device: true } });
    const again = await authorize(t, cid, winner.device.fingerprint);
    expect(again.status).toBe(201);
    expect((await prisma.playbackSession.findUniqueOrThrow({ where: { id: winner.id } })).endReason).toBe("REPLACED_ON_SAME_DEVICE");
  });

  it("duplicate authorize requests with the same Idempotency-Key return the same session", async () => {
    const t = await login("viewer07@streamsphere.test");
    const cid = await tier1Content();
    const a = await authorize(t, cid, "dev-idem-01", "idem-key-000001");
    const b = await authorize(t, cid, "dev-idem-01", "idem-key-000001");
    expect(b.status).toBe(201);
    expect(b.headers["idempotent-replay"]).toBe("true");
    expect(b.body.data.sessionId).toBe(a.body.data.sessionId);
  });

  it("expired sessions cannot heartbeat or stream", async () => {
    const t = await login("viewer08@streamsphere.test");
    const a = await authorize(t, await tier1Content(), "dev-exp-01");
    const redeem = await api().post("/api/v1/playback/redeem").set(auth(t)).send({ token: a.body.data.playbackToken });
    await prisma.playbackSession.update({ where: { id: a.body.data.sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const hb = await api().post(`/api/v1/playback/sessions/${a.body.data.sessionId}/heartbeat`).set(auth(t)).send({ positionSec: 30 });
    expect(hb.status).toBe(410);
    const url = new URL(redeem.body.data.streamUrl);
    expect((await api().get(url.pathname + url.search)).status).toBe(410);
  });

  it("a previously issued stream URL stops working when the subscription is canceled", async () => {
    const t = await login("viewer02@streamsphere.test");
    const a = await authorize(t, await tier1Content(), "dev-cancel-1");
    const redeem = await api().post("/api/v1/playback/redeem").set(auth(t)).send({ token: a.body.data.playbackToken });
    const url = new URL(redeem.body.data.streamUrl);
    await api().post("/api/v1/subscriptions/cancel").set(auth(t)).expect(200);
    const r = await api().get(url.pathname + url.search);
    expect([403, 410]).toContain(r.status);
  });

  it("rejects tampered or expired stream signatures", async () => {
    const s = await prisma.playbackSession.findFirstOrThrow({ where: { status: "ACTIVE" } });
    expect((await api().get(`/api/v1/stream/${s.id}?exp=9999999999&sig=forged`)).body.error.code).toBe("STREAM_URL_INVALID");
    expect((await api().get(`/api/v1/stream/${s.id}?exp=1&sig=x`)).status).toBe(403);
  });

  it("streams local media with HTTP range support after all checks pass", async () => {
    const t = await login("viewer01@streamsphere.test");
    const cid = await contentId("the-quiet-harbor");
    const { storage } = await import("../src/integrations/storage");
    const put = await storage.put(Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(1000, 7)]), ".mp4", "uploads");
    await prisma.mediaAsset.create({ data: { contentId: cid, storageKey: put.key, mimeType: "video/mp4", status: "READY", isPrimary: true, sizeBytes: put.size } });
    await prisma.mediaAsset.updateMany({ where: { contentId: cid, storageKey: null }, data: { isPrimary: false } });
    const a = await authorize(t, cid, "dev-range-1");
    const redeem = await api().post("/api/v1/playback/redeem").set(auth(t)).send({ token: a.body.data.playbackToken });
    const url = new URL(redeem.body.data.streamUrl);
    const r = await api().get(url.pathname + url.search).set("Range", "bytes=0-11");
    expect(r.status).toBe(206);
    expect(r.headers["content-range"]).toBe(`bytes 0-11/${put.size}`);
  });
});

describe("watch progress synchronisation", () => {
  it("saves progress via heartbeat and resumes from it", async () => {
    const t = await login("viewer05@streamsphere.test");
    const cid = await tier1Content();
    const a = await authorize(t, cid, "dev-prog-01");
    const hb = await api().post(`/api/v1/playback/sessions/${a.body.data.sessionId}/heartbeat`).set(auth(t)).send({ positionSec: 321, clientTimestamp: new Date().toISOString() });
    expect(hb.status).toBe(200);
    expect(hb.body.data.progress.positionSec).toBe(321);
    await api().post(`/api/v1/playback/sessions/${a.body.data.sessionId}/end`).set(auth(t)).send({ positionSec: 400 }).expect(200);
    const again = await authorize(t, cid, "dev-prog-01");
    expect(again.body.data.resumePositionSec).toBe(400);
  });

  it("ignores stale updates from an older client timestamp (last-write-wins)", async () => {
    const t = await login("viewer05@streamsphere.test");
    const cid = await tier1Content();
    const now = Date.now();
    await api().put(`/api/v1/me/progress/${cid}`).set(auth(t)).send({ positionSec: 900, clientTimestamp: new Date(now).toISOString() }).expect(200);
    const stale = await api().put(`/api/v1/me/progress/${cid}`).set(auth(t)).send({ positionSec: 10, clientTimestamp: new Date(now - 60_000).toISOString() });
    expect(stale.body.data.applied).toBe(false);
    expect(stale.body.data.progress.positionSec).toBe(900);
  });

  it("validates progress input and caps position at duration, marking completion", async () => {
    const t = await login("viewer05@streamsphere.test");
    const cid = await tier1Content();
    expect((await api().put(`/api/v1/me/progress/${cid}`).set(auth(t)).send({ positionSec: -5 })).status).toBe(400);
    const r = await api().put(`/api/v1/me/progress/${cid}`).set(auth(t)).send({ positionSec: 80000 });
    expect(r.body.data.progress.completed).toBe(true);
  });
});
