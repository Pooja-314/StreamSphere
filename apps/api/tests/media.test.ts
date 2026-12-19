import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { api, auth, contentId, freshDb, login, prisma } from "./helpers";
import * as mediaService from "../src/integrations/mediaService";
import { enqueueProcessing, processJob, retryJob } from "../src/jobs/processing";
import { sniffVideo } from "../src/modules/media";

beforeAll(freshDb);
afterEach(() => vi.restoreAllMocks());

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(2048, 1)]);
const okResult = { valid: true, errors: [], metadata: { duration_sec: 12.5, width: 640, height: 360, codec: "h264" }, thumbnail_b64: Buffer.from([0xff, 0xd8, 0xff]).toString("base64"), renditions: [{ label: "360p-source", width: 640, height: 360, bitrate_kbps: 900 }], engine: "mock" };

describe("upload validation (failed uploads)", () => {
  it("sniffs containers by magic bytes", () => {
    expect(sniffVideo(MP4)).toBe("video/mp4");
    expect(sniffVideo(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0]))).toBe("video/webm");
    expect(sniffVideo(Buffer.from("hello world, not video"))).toBeNull();
  });

  it("rejects a file whose bytes are not a video even if labelled video/mp4", async () => {
    const t = await login("mediaops@streamsphere.test");
    const r = await api().post("/api/v1/media/uploads").set(auth(t)).field("contentId", await contentId()).attach("file", Buffer.from("plain text"), { filename: "fake.mp4", contentType: "video/mp4" });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("MEDIA_INVALID");
  });

  it("rejects disallowed MIME types and missing files", async () => {
    const t = await login("mediaops@streamsphere.test");
    const cid = await contentId();
    const exe = await api().post("/api/v1/media/uploads").set(auth(t)).field("contentId", cid).attach("file", MP4, { filename: "x.exe", contentType: "application/x-msdownload" });
    expect(exe.status).toBe(415);
    const none = await api().post("/api/v1/media/uploads").set(auth(t)).field("contentId", cid);
    expect(none.status).toBe(400);
  });

  it("viewers cannot upload media", async () => {
    const r = await api().post("/api/v1/media/uploads").set(auth(await login("viewer01@streamsphere.test"))).field("contentId", "x").attach("file", MP4, { filename: "a.mp4", contentType: "video/mp4" });
    expect(r.status).toBe(403);
  });

  it("accepts a valid upload, stores it and creates one processing job", async () => {
    const t = await login("mediaops@streamsphere.test");
    vi.spyOn(mediaService, "callMediaService").mockResolvedValue(okResult as never);
    const r = await api().post("/api/v1/media/uploads").set(auth(t)).field("contentId", await contentId()).attach("file", MP4, { filename: "ok.mp4", contentType: "video/mp4" });
    expect(r.status).toBe(201);
    expect(r.body.data.job.status).toBe("QUEUED");
    const again = await api().post("/api/v1/media/uploads").set(auth(t)).field("contentId", await contentId()).attach("file", MP4, { filename: "ok-copy.mp4", contentType: "video/mp4" });
    expect(again.body.data.duplicate).toBe(true);
    expect(again.body.data.job.id).toBe(r.body.data.job.id);
  });
});

describe("processing jobs", () => {
  async function newAsset() {
    const cid = await contentId("glass-orchard");
    return prisma.mediaAsset.create({ data: { contentId: cid, sourceUrl: "https://example.test/v.mp4", mimeType: "video/mp4", checksum: Math.random().toString(36) } });
  }

  it("duplicate enqueue returns the existing job (idempotency key)", async () => {
    const a = await newAsset();
    const first = await enqueueProcessing(a.id);
    const second = await enqueueProcessing(a.id);
    expect(second.duplicate).toBe(true);
    expect(second.job.id).toBe(first.job.id);
    expect(await prisma.processingJob.count({ where: { assetId: a.id } })).toBe(1);
  });

  it("duplicate delivery of the same job runs it once", async () => {
    const spy = vi.spyOn(mediaService, "callMediaService").mockResolvedValue(okResult as never);
    const a = await newAsset();
    const job = await prisma.processingJob.create({ data: { assetId: a.id, idempotencyKey: `t:${a.id}` } });
    const results = await Promise.all([processJob(job.id), processJob(job.id)]);
    expect(results.sort()).toEqual(["done", "skipped"]);
    expect(spy).toHaveBeenCalledTimes(1);
    const done = await prisma.mediaAsset.findUniqueOrThrow({ where: { id: a.id }, include: { renditions: true } });
    expect(done).toMatchObject({ status: "READY", durationSec: 12.5, width: 640 });
    expect(done.thumbnailKey).toBeTruthy();
  });

  it("moves a job to DEAD after max attempts and recovers through a controlled retry", async () => {
    vi.spyOn(mediaService, "callMediaService").mockRejectedValue(new Error("transcoder crashed"));
    const a = await newAsset();
    const job = await prisma.processingJob.create({ data: { assetId: a.id, idempotencyKey: `dead:${a.id}`, maxAttempts: 2 } });
    await expect(processJob(job.id)).rejects.toThrow();
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("FAILED");
    await expect(processJob(job.id)).rejects.toThrow();
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("DEAD");
    expect((await prisma.mediaAsset.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("FAILED");
    expect(await prisma.notification.count({ where: { subject: { contains: job.id } } })).toBe(1);

    vi.spyOn(mediaService, "callMediaService").mockResolvedValue(okResult as never);
    const retried = await retryJob(job.id);
    expect(retried).toMatchObject({ status: "QUEUED", attempts: 0 });
    expect(await processJob(job.id)).toBe("done");
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("SUCCEEDED");
  });

  it("refuses to retry a job that is not failed", async () => {
    const t = await login("mediaops@streamsphere.test");
    const ok = await prisma.processingJob.findFirstOrThrow({ where: { status: "SUCCEEDED" } });
    const r = await api().post(`/api/v1/media/jobs/${ok.id}/retry`).set(auth(t));
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("JOB_NOT_RETRYABLE");
  });

  it("marks invalid media reported by the processor as a failure", async () => {
    vi.spyOn(mediaService, "callMediaService").mockResolvedValue({ ...okResult, valid: false, errors: ["bad magic bytes"] } as never);
    const a = await newAsset();
    const job = await prisma.processingJob.create({ data: { assetId: a.id, idempotencyKey: `inv:${a.id}`, maxAttempts: 1 } });
    await expect(processJob(job.id)).rejects.toThrow(/validation failed/);
    expect((await prisma.processingJob.findUniqueOrThrow({ where: { id: job.id } })).lastError).toMatch(/bad magic bytes/);
  });

  it("lists jobs with status counts for the operations dashboard", async () => {
    const r = await api().get("/api/v1/media/jobs?status=DEAD").set(auth(await login("mediaops@streamsphere.test")));
    expect(r.status).toBe(200);
    expect(r.body.meta.counts.SUCCEEDED).toBeGreaterThan(40);
    expect(r.body.data.every((j: { status: string }) => j.status === "DEAD")).toBe(true);
  });
});
