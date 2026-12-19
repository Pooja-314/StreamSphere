import { beforeAll, describe, expect, it } from "vitest";
import { api, auth, freshDb, login, prisma } from "./helpers";

beforeAll(freshDb);

describe("catalog discovery", () => {
  it("paginates, filters and sorts published content only", async () => {
    const r = await api().get("/api/v1/catalog?type=MOVIE&pageSize=10&page=2&sort=title");
    expect(r.status).toBe(200);
    expect(r.body.meta).toMatchObject({ page: 2, pageSize: 10, total: 32, totalPages: 4 });
    const titles = r.body.data.map((c: { title: string }) => c.title);
    expect([...titles].sort((a, b) => a.localeCompare(b))).toEqual(titles);
    expect((await api().get("/api/v1/catalog?type=SERIES")).body.meta.total).toBe(10);
    expect((await api().get("/api/v1/catalog?type=DOCUMENTARY")).body.meta.total).toBe(5);
  });

  it("searches case-insensitively and by genre", async () => {
    expect((await api().get("/api/v1/catalog?q=NEON")).body.data[0].slug).toBe("neon-horizon");
    const g = await api().get("/api/v1/catalog?genre=animation");
    expect(g.body.data.every((c: { genres: { slug: string }[] }) => c.genres.some((x) => x.slug === "animation"))).toBe(true);
  });

  it("treats SQL-like search text as data", async () => {
    const r = await api().get("/api/v1/catalog").query({ q: "' OR 1=1; DROP TABLE \"Content\"; --" });
    expect(r.status).toBe(200);
    expect(r.body.data).toHaveLength(0);
    expect(await prisma.content.count()).toBeGreaterThan(40);
  });

  it("serves home rows with demo data", async () => {
    const r = await api().get("/api/v1/catalog/rows");
    expect(r.body.data.featured.length).toBeGreaterThan(0);
    expect(r.body.data.trending).toHaveLength(15);
    expect(r.body.data.byGenre.length).toBeGreaterThanOrEqual(8);
  });

  it("returns details with metadata and related titles", async () => {
    const r = await api().get("/api/v1/catalog/neon-horizon");
    expect(r.body.data.metadata.director).toBe("Mara Velasquez");
    expect(r.body.data.playable).toBe(true);
    expect(r.body.data.related.length).toBeGreaterThan(0);
  });
});

describe("content editor publishing workflow", () => {
  it("create draft → metadata → publish → visible in catalog", async () => {
    const t = await login("editor@streamsphere.test");
    const genre = await prisma.genre.findFirstOrThrow({ where: { slug: "drama" } });
    const created = await api().post("/api/v1/studio/content").set(auth(t)).send({
      title: "The Paper Moon", type: "MOVIE", synopsis: "A forger and a detective fall for the same counterfeit painting.", releaseYear: 2026, durationSec: 5400,
      genreIds: [genre.id], metadata: { director: "Test Director" },
    });
    expect(created.status).toBe(201);
    expect((await api().get("/api/v1/catalog/the-paper-moon")).status).toBe(404);
    const blocked = await api().post(`/api/v1/studio/content/${created.body.data.id}/publish`).set(auth(t));
    expect(blocked.status).toBe(422); // no poster yet
    await api().patch(`/api/v1/studio/content/${created.body.data.id}`).set(auth(t)).send({ posterUrl: "/posters/neon-horizon.jpg", metadata: { director: "Test Director", language: "English" } }).expect(200);
    await api().post(`/api/v1/studio/content/${created.body.data.id}/publish`).set(auth(t)).expect(200);
    const pub = await api().get("/api/v1/catalog/the-paper-moon");
    expect(pub.status).toBe(200);
    expect(pub.body.data.metadata).toEqual({ director: "Test Director", language: "English" });
    expect(await prisma.auditLog.count({ where: { action: "CONTENT_PUBLISHED", entityId: created.body.data.id } })).toBe(1);
  });

  it("validates content input and protects genres in use", async () => {
    const t = await login("editor@streamsphere.test");
    expect((await api().post("/api/v1/studio/content").set(auth(t)).send({ title: "", type: "BOOK" })).status).toBe(400);
    const xss = await api().post("/api/v1/studio/content").set(auth(t)).send({ title: "XSS", type: "MOVIE", synopsis: "Poster URL tries a javascript: scheme.", releaseYear: 2026, durationSec: 600, posterUrl: "javascript:alert(1)" });
    expect(xss.status).toBe(400); // only https:// or site-relative image URLs are accepted
    const g = await prisma.genre.findFirstOrThrow({ where: { slug: "drama" } });
    expect((await api().delete(`/api/v1/studio/genres/${g.id}`).set(auth(t))).body.error.code).toBe("GENRE_IN_USE");
  });
});

describe("library: watchlist, playlists, history", () => {
  it("playlist create → add → remove → view", async () => {
    const t = await login("viewer07@streamsphere.test");
    const [a, b] = await prisma.content.findMany({ where: { status: "PUBLISHED" }, take: 2 });
    const p = await api().post("/api/v1/me/playlists").set(auth(t)).send({ name: "Road trip" });
    expect(p.status).toBe(201);
    await api().post(`/api/v1/me/playlists/${p.body.data.id}/items`).set(auth(t)).send({ contentId: a.id }).expect(201);
    await api().post(`/api/v1/me/playlists/${p.body.data.id}/items`).set(auth(t)).send({ contentId: b.id }).expect(201);
    expect((await api().post(`/api/v1/me/playlists/${p.body.data.id}/items`).set(auth(t)).send({ contentId: a.id })).status).toBe(409);
    await api().delete(`/api/v1/me/playlists/${p.body.data.id}/items/${a.id}`).set(auth(t)).expect(200);
    const view = await api().get(`/api/v1/me/playlists/${p.body.data.id}`).set(auth(t));
    expect(view.body.data.items.map((i: { content: { id: string } }) => i.content.id)).toEqual([b.id]);
    expect((await api().post("/api/v1/me/playlists").set(auth(t)).send({ name: "Road trip" })).status).toBe(409);
  });

  it("watchlist toggles and continue watching lists unfinished titles", async () => {
    const t = await login("viewer07@streamsphere.test");
    const c = await prisma.content.findFirstOrThrow({ where: { status: "PUBLISHED" }, orderBy: { title: "desc" } });
    await api().put(`/api/v1/me/watchlist/${c.id}`).set(auth(t)).expect(200);
    expect((await api().get("/api/v1/me/watchlist").set(auth(t))).body.data.some((i: { content: { id: string } }) => i.content.id === c.id)).toBe(true);
    await api().delete(`/api/v1/me/watchlist/${c.id}`).set(auth(t)).expect(200);
    const cw = await api().get("/api/v1/me/continue-watching").set(auth(t));
    expect(cw.body.data.length).toBeGreaterThan(0);
    expect(cw.body.data.every((x: { percent: number }) => x.percent < 100)).toBe(true);
  });
});

describe("admin analytics", () => {
  it("returns KPIs and time series from seeded data", async () => {
    const r = await api().get("/api/v1/admin/analytics").set(auth(await login("admin@streamsphere.test")));
    expect(r.body.data.kpis.activeSubscriptions).toBe(8);
    expect(r.body.data.playsPerDay).toHaveLength(14);
    expect(r.body.data.kpis.playsLast14d).toBeGreaterThan(50);
  });
});
