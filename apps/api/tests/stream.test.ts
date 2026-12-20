import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { api, auth, freshDb, login, prisma, tier1Content } from "./helpers";

beforeAll(freshDb);
afterEach(() => vi.restoreAllMocks());

async function streamUrl(email: string, contentId: string, device: string) {
  const t = await login(email);
  const a = await api().post("/api/v1/playback/authorize").set(auth(t)).send({ contentId, deviceFingerprint: device });
  expect(a.status).toBe(201);
  const r = await api().post("/api/v1/playback/redeem").set(auth(t)).send({ token: a.body.data.playbackToken });
  const u = new URL(r.body.data.streamUrl);
  return u.pathname + u.search;
}

describe("stream origin", () => {
  it("seeded titles play the bundled demo clip with Range support (no third-party origin)", async () => {
    const url = await streamUrl("viewer01@streamsphere.test", await tier1Content(), "stream-dev-1");
    const r = await api().get(url).set("Range", "bytes=0-1023").buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on("data", (d: Buffer) => c.push(d)); res.on("end", () => cb(null, Buffer.concat(c))); });
    expect(r.status).toBe(206);
    expect(r.headers["content-type"]).toBe("video/mp4");
    expect(r.headers["content-range"]).toMatch(/^bytes 0-1023\/\d+$/);
    expect((r.body as Buffer).subarray(4, 8).toString()).toBe("ftyp");
    const head = await api().head(url);
    expect(head.status).toBe(200);
    expect(Number(head.headers["content-length"])).toBeGreaterThan(100_000);
  });

  it("maps origin failures to 502 with a logged upstream status and keeps 200/206 passthrough", async () => {
    const cid = (await prisma.content.findFirstOrThrow({ where: { slug: "glass-orchard" } })).id;
    await prisma.mediaAsset.updateMany({ where: { contentId: cid }, data: { isPrimary: false } });
    await prisma.mediaAsset.create({ data: { contentId: cid, sourceUrl: "https://origin.example.test/clip.mp4", mimeType: "video/mp4", status: "READY", isPrimary: true } });
    const url = await streamUrl("viewer01@streamsphere.test", cid, "stream-dev-2");
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch");
    spy.mockResolvedValueOnce(new Response("denied", { status: 403 }));
    const denied = await api().get(url);
    expect(denied.status).toBe(502);
    expect(denied.body.error).toMatchObject({ code: "UPSTREAM_MEDIA_ERROR", message: "Sample media origin returned 403" });
    spy.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect((await api().get(url)).body.error.message).toBe("Sample media origin is unreachable");
    spy.mockResolvedValueOnce(new Response(Buffer.from("partial"), { status: 206, headers: { "content-type": "video/mp4", "content-range": "bytes 0-6/100" } }));
    const ok = await api().get(url).set("Range", "bytes=0-6");
    expect(ok.status).toBe(206);
    expect(ok.headers["content-range"]).toBe("bytes 0-6/100");
    const call = spy.mock.calls.at(-1)!;
    expect((call[1] as RequestInit).headers).toEqual({ range: "bytes=0-6" });
    expect(real).toBeDefined();
  });
});
