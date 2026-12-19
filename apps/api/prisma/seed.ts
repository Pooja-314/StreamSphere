/* Deterministic synthetic seed. `npm run db:seed` resets and reseeds; ensureSeeded() seeds only an empty DB. */
import bcrypt from "bcryptjs";
import { prisma } from "../src/db";
import { DEMO_PASSWORD, DOCUMENTARIES, GENRES, MOVIES, PLANS, ROLE_DEFS, SAMPLE_VIDEOS, SERIES, STAFF, VIEWERS } from "./seed-data";

function rng(seed: number) { // mulberry32: same sequence on every run
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const DAY = 86400_000;

export async function resetDatabase() {
  // Children first; every table is synthetic demo data.
  const tables = ["incidentEvent", "incident", "notification", "idempotencyRecord", "auditLog", "playlistItem", "playlist", "watchlistItem", "viewingProgress",
    "playbackSession", "device", "entitlement", "payment", "subscription", "plan", "processingJob", "rendition", "mediaAsset", "contentMetadata", "contentGenre",
    "content", "genre", "refreshToken", "profile", "user", "role"] as const;
  for (const t of tables) await (prisma[t] as unknown as { deleteMany: () => Promise<unknown> }).deleteMany();
}

export async function seed() {
  const r = rng(20261220);
  const pick = <X,>(a: X[]) => a[Math.floor(r() * a.length)];
  const now = Date.now();

  await prisma.role.createMany({ data: ROLE_DEFS.map(([name, description]) => ({ name, description })) });
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const staff = [];
  for (const s of STAFF) staff.push(await prisma.user.create({ data: { email: s.email, name: s.name, roleName: s.role, passwordHash, profiles: { create: { displayName: s.name } } } }));
  const editor = staff[1];

  const genres: { id: string; name: string }[] = [];
  for (const g of GENRES) genres.push(await prisma.genre.create({ data: { name: g, slug: slugify(g) } }));
  const genreId = (n: string) => genres.find((g) => g.name === n)!.id;

  const plans: Awaited<ReturnType<typeof prisma.plan.create>>[] = [];
  for (const p of PLANS) plans.push(await prisma.plan.create({ data: p }));
  const plan = (code: string) => plans.find((p) => p.code === code)!;

  // Catalogue
  const all = [...MOVIES.map((m) => ["MOVIE", m] as const), ...SERIES.map((m) => ["SERIES", m] as const), ...DOCUMENTARIES.map((m) => ["DOCUMENTARY", m] as const)];
  const contents: Awaited<ReturnType<typeof prisma.content.create>>[] = [];
  for (let i = 0; i < all.length; i++) {
    const [type, [title, year, minutes, rating, gs, synopsis, director]] = all[i];
    const slug = slugify(title);
    const video = SAMPLE_VIDEOS[i % SAMPLE_VIDEOS.length];
    const c = await prisma.content.create({
      data: {
        slug, title, type, synopsis, releaseYear: year, durationSec: minutes * 60, maturityRating: rating,
        posterUrl: `https://picsum.photos/seed/ss-${slug}/400/600`, backdropUrl: `https://picsum.photos/seed/ss-${slug}-wide/1280/720`,
        status: "PUBLISHED", featured: i % 9 === 0, requiredTier: i % 7 === 3 ? 3 : i % 5 === 2 ? 2 : 1,
        popularity: Math.floor(200 + r() * 4800), publishedAt: new Date(now - (all.length - i) * 2 * DAY), createdById: editor.id,
        genres: { create: gs.map((g) => ({ genreId: genreId(g) })) },
        metadata: { create: [
          { key: "director", value: director }, { key: "language", value: i % 6 === 4 ? "Hindi" : "English" },
          { key: "cast", value: `${pick(["Ana", "Raj", "Tom", "Mei", "Zara"])} ${pick(["Hart", "Singh", "Lee", "Moreau", "Okoye"])}, ${pick(["Leo", "Ivy", "Sam", "Noor"])} ${pick(["Grey", "Das", "Park", "Silva"])}` },
          { key: "studio", value: pick(["Northlight Pictures", "Blue Lantern Studios", "Meridian Films", "Kite & Compass"]) },
          { key: "sampleMediaNotice", value: "Playback uses a public open-movie sample clip, not this fictional title." },
        ] },
      },
    });
    // Each title is backed by a READY asset that points at a public sample video (sandbox media).
    const asset = await prisma.mediaAsset.create({
      data: { contentId: c.id, sourceUrl: video.url, mimeType: "video/mp4", status: "READY", isPrimary: true, durationSec: video.duration, width: 1280, height: 720, codec: "h264",
        renditions: { create: [{ label: "720p", width: 1280, height: 720, bitrateKbps: 2500, status: "REFERENCE" }, { label: "360p", width: 640, height: 360, bitrateKbps: 800, status: "REFERENCE" }] } },
    });
    await prisma.processingJob.create({ data: { assetId: asset.id, idempotencyKey: `seed:${asset.id}`, status: "SUCCEEDED", attempts: 1, startedAt: new Date(now - 3 * DAY), finishedAt: new Date(now - 3 * DAY + 42_000), result: JSON.stringify({ engine: "seed", renditions: ["720p", "360p"] }) } });
    contents.push(c);
  }

  // Draft title for the publishing workflow demo.
  await prisma.content.create({ data: { slug: "untitled-heist-project", title: "Untitled Heist Project", type: "MOVIE", synopsis: "A crew of retired safecrackers plan one final job inside a museum of security technology.", releaseYear: 2026, durationSec: 6600, status: "DRAFT", createdById: editor.id, posterUrl: "https://picsum.photos/seed/ss-untitled-heist/400/600", genres: { create: [{ genreId: genreId("Crime") }] } } });

  // Failed processing jobs for the media-ops recovery workflow.
  for (const [k, err, status] of [[0, "ffprobe: moov atom not found (truncated upload)", "DEAD"], [5, "Transcoder timeout after 300s", "FAILED"]] as const) {
    const a = await prisma.mediaAsset.create({ data: { contentId: contents[k].id, sourceUrl: SAMPLE_VIDEOS[6].url, mimeType: "video/mp4", status: status === "DEAD" ? "FAILED" : "PROCESSING" } });
    await prisma.processingJob.create({ data: { assetId: a.id, idempotencyKey: `seed:failed:${a.id}`, status, attempts: status === "DEAD" ? 3 : 1, lastError: err, startedAt: new Date(now - DAY), finishedAt: new Date(now - DAY + 5000) } });
  }

  // Viewers, subscriptions, entitlements, payments
  const viewers = [];
  for (const v of VIEWERS) {
    const u = await prisma.user.create({ data: { email: v.email, name: v.name, passwordHash, profiles: { create: { displayName: v.name.split(" ")[0] } } } });
    viewers.push(u);
    if (!v.plan) continue;
    const [state, code] = v.plan.includes(":") ? v.plan.split(":") : ["ACTIVE", v.plan];
    const p = plan(code);
    const start = state === "ACTIVE" ? new Date(now - 10 * DAY) : new Date(now - 45 * DAY);
    const end = new Date(start.getTime() + p.intervalDays * DAY);
    const sub = await prisma.subscription.create({ data: { userId: u.id, planId: p.id, status: state, currentPeriodStart: start, currentPeriodEnd: state === "CANCELED" ? new Date(now - 2 * DAY) : end, canceledAt: state === "CANCELED" ? new Date(now - 2 * DAY) : null, createdAt: start } });
    await prisma.payment.create({ data: { userId: u.id, subscriptionId: sub.id, amountCents: p.priceCents, providerRef: `sbx_seed_${u.id.slice(-8)}`, status: "SUCCEEDED", createdAt: start } });
    await prisma.entitlement.create({ data: { userId: u.id, subscriptionId: sub.id, tier: p.tier, maxDevices: p.maxDevices, validFrom: start, validUntil: end, revokedAt: state === "ACTIVE" ? null : new Date(now - 2 * DAY) } });
  }

  // Watch behaviour: each viewer favours two genres, so recommendations have signal.
  for (const [i, u] of viewers.entries()) {
    if (i === 11) continue; // cold-start viewer with no history
    const fav = [GENRES[i % GENRES.length], GENRES[(i + 3) % GENRES.length]];
    const liked = contents.filter((c) => all[contents.indexOf(c)][1][4].some((g) => fav.includes(g)));
    const watched = liked.slice(0, 4 + (i % 5));
    for (const [j, c] of watched.entries()) {
      const completed = j % 3 === 0;
      const pos = completed ? c.durationSec : Math.floor(c.durationSec * (0.1 + r() * 0.7));
      const at = new Date(now - (j + 1) * (DAY / 2) - i * 3600_000);
      await prisma.viewingProgress.create({ data: { userId: u.id, contentId: c.id, positionSec: pos, durationSec: c.durationSec, completed, clientUpdatedAt: at, updatedAt: at } });
    }
    const device = await prisma.device.create({ data: { userId: u.id, fingerprint: `seed-device-${i}`, name: pick(["Chrome on Windows", "Safari on iPhone", "Smart TV", "Firefox on Linux"]) } });
    for (let s = 0; s < 10; s++) {
      const start = new Date(now - Math.floor(r() * 14) * DAY - Math.floor(r() * 20) * 3600_000);
      await prisma.playbackSession.create({ data: { userId: u.id, contentId: pick(watched.length ? watched : contents).id, deviceId: device.id, tokenJti: `seed-${i}-${s}`, tokenRedeemedAt: start, status: "ENDED", startedAt: start, lastHeartbeatAt: new Date(start.getTime() + 1800_000), expiresAt: new Date(start.getTime() + 2100_000), endedAt: new Date(start.getTime() + 1800_000), endReason: "USER_STOPPED" } });
    }
    for (const c of liked.slice(4, 9)) await prisma.watchlistItem.create({ data: { userId: u.id, contentId: c.id } });
    if (i < 6) {
      const pl = await prisma.playlist.create({ data: { userId: u.id, name: i % 2 ? "Weekend Binge" : "Favourites" } });
      for (const [k, c] of liked.slice(0, 5).entries()) await prisma.playlistItem.create({ data: { playlistId: pl.id, contentId: c.id, position: k + 1 } });
    }
  }

  // Incidents: history plus one open item for the dashboard.
  const admin = staff[0];
  const resolved = await prisma.incident.create({ data: { type: "HIGH_LATENCY", title: "Elevated stream start times (EU evening peak)", severity: "SEV3", status: "RESOLVED", rootCause: "Origin storage read latency spiked during a disk snapshot.", resolutionNotes: "Moved snapshots off-peak; p95 back to 180ms. Regression probe passed.", regressionPass: true, createdById: admin.id, createdAt: new Date(now - 6 * DAY), resolvedAt: new Date(now - 6 * DAY + 3 * 3600_000), diagnostics: JSON.stringify({ p95BeforeMs: 2300, p95AfterMs: 180 }) } });
  await prisma.incidentEvent.createMany({ data: [
    { incidentId: resolved.id, level: "warn", message: "Alert: stream p95 > 1000ms for 10m", data: "{\"p95\":2300}", createdAt: new Date(now - 6 * DAY) },
    { incidentId: resolved.id, level: "info", message: "Recovery action executed", data: "{\"action\":\"reschedule snapshots\"}", createdAt: new Date(now - 6 * DAY + 3600_000) },
    { incidentId: resolved.id, level: "info", message: "Regression check passed", data: "{\"p95\":180}", createdAt: new Date(now - 6 * DAY + 3 * 3600_000) },
  ] });
  const open = await prisma.incident.create({ data: { type: "FAILED_TRANSCODING", title: "Upload for 'Neon Horizon' stuck in dead-letter queue", severity: "SEV3", status: "INVESTIGATING", createdById: staff[2].id, diagnostics: JSON.stringify({ deadJobs: 1, lastError: "ffprobe: moov atom not found (truncated upload)" }) } });
  await prisma.incidentEvent.create({ data: { incidentId: open.id, level: "error", message: "Job exhausted 3 attempts and moved to dead-letter", data: "{\"attempts\":3}" } });

  await prisma.auditLog.createMany({ data: [
    { actorId: editor.id, action: "CONTENT_PUBLISHED", entityType: "Content", entityId: contents[0].id, createdAt: new Date(now - 3 * DAY) },
    { actorId: admin.id, action: "USER_UPDATED", entityType: "User", entityId: staff[3].id, metadata: "{\"after\":{\"role\":\"SUBSCRIPTION_SUPPORT\"}}", createdAt: new Date(now - 5 * DAY) },
    { actorId: staff[2].id, action: "PROCESSING_JOB_RETRIED", entityType: "ProcessingJob", createdAt: new Date(now - DAY) },
  ] });
  await prisma.notification.create({ data: { to: VIEWERS[0].email, subject: "Your Premium subscription is active", body: "Sandbox receipt. No real payment was taken.", userId: viewers[0].id } });
  return { contents: contents.length, viewers: viewers.length };
}

export async function ensureSeeded() {
  if ((await prisma.user.count()) > 0) return false;
  await seed();
  return true;
}

if (require.main === module) {
  resetDatabase()
    .then(seed)
    .then((r) => { console.log("Seeded synthetic demo data", r); return prisma.$disconnect(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
