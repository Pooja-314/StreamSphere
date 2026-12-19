import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { api, auth, contentId, freshDb, login } from "./helpers";
import * as mediaService from "../src/integrations/mediaService";
import { faults } from "../src/integrations/faults";
import { cdn } from "../src/integrations/signer";

beforeAll(freshDb);
afterEach(() => { vi.restoreAllMocks(); faults.storageOutage = false; });

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(512, 2)]);

describe("failed external integrations", () => {
  it("recommendations degrade to trending when the FastAPI service is unreachable", async () => {
    const r = await api().get("/api/v1/me/recommendations?limit=5").set(auth(await login("viewer01@streamsphere.test")));
    expect(r.status).toBe(200); // MEDIA_SERVICE_URL points at a closed port in tests
    expect(r.body.data).toMatchObject({ strategy: "fallback-trending", degraded: true });
    expect(r.body.data.items).toHaveLength(5);
  });

  it("uses the FastAPI ranking when it responds", async () => {
    const cid = await contentId("static");
    vi.spyOn(mediaService, "callMediaService").mockResolvedValue({ strategy: "personalized", profile: { genres: { thriller: 1 } }, items: [{ content_id: cid, score: 0.9, reason: "Because you watch Thriller" }] } as never);
    const r = await api().get("/api/v1/me/recommendations").set(auth(await login("viewer01@streamsphere.test")));
    expect(r.body.data.strategy).toBe("personalized");
    expect(r.body.data.items[0]).toMatchObject({ slug: "static", reason: "Because you watch Thriller" });
  });

  it("watch statistics return 503 with a safe error when the service is down", async () => {
    const r = await api().get("/api/v1/me/stats").set(auth(await login("viewer01@streamsphere.test")));
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("MEDIA_SERVICE_UNAVAILABLE");
  });

  it("storage outage returns 503 on upload and marks health degraded", async () => {
    faults.storageOutage = true;
    const t = await login("mediaops@streamsphere.test");
    const r = await api().post("/api/v1/media/uploads").set(auth(t)).field("contentId", await contentId()).attach("file", MP4, { filename: "s.mp4", contentType: "video/mp4" });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("STORAGE_UNAVAILABLE");
    const ready = await api().get("/ready");
    expect(ready.status).toBe(503);
  });

  it("signed URLs verify only for the exact path and before expiry", () => {
    const s = cdn.sign("/api/v1/stream/abc", 60);
    const u = new URL(s.url);
    expect(cdn.verify("/api/v1/stream/abc", u.searchParams.get("exp"), u.searchParams.get("sig"))).toBe(true);
    expect(cdn.verify("/api/v1/stream/xyz", u.searchParams.get("exp"), u.searchParams.get("sig"))).toBe(false);
    expect(cdn.verify("/api/v1/stream/abc", u.searchParams.get("exp"), u.searchParams.get("sig"), Date.now() + 61_000)).toBe(false);
  });

  it("exposes which integrations are sandboxed", async () => {
    const r = await api().get("/api/v1/admin/system").set(auth(await login("admin@streamsphere.test")));
    expect(r.body.data.integrations.filter((i: { mode: string }) => i.mode === "SANDBOX")).toHaveLength(4);
  });
});
