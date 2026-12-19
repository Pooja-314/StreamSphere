import { Router } from "express";
import { z } from "zod";
import { prisma, ci } from "../db";
import { audit } from "../audit";
import { AppError, notFound } from "../http/errors";
import { authenticate, h, ok, pageMeta, paging, requireRole, validate } from "../http/middleware";
import { CONTENT_TYPES, MATURITY } from "../domain/constants";

const cardSelect = {
  id: true, slug: true, title: true, type: true, synopsis: true, releaseYear: true, durationSec: true, maturityRating: true,
  posterUrl: true, backdropUrl: true, featured: true, requiredTier: true, popularity: true, publishedAt: true, status: true,
  genres: { select: { genre: { select: { name: true, slug: true } } } },
} as const;
type Card = { genres: { genre: { name: string; slug: string } }[] } & Record<string, unknown>;
export const toCard = (c: Card) => ({ ...c, genres: c.genres.map((g) => g.genre) });

const listSchema = z.object({
  q: z.string().trim().max(100).optional(),
  type: z.enum(CONTENT_TYPES).optional(),
  genre: z.string().max(50).optional(),
  year: z.coerce.number().int().min(1900).max(2100).optional(),
  maturity: z.enum(MATURITY).optional(),
  sort: z.enum(["popular", "newest", "title", "year"]).default("popular"),
});
const orderBy = { popular: { popularity: "desc" }, newest: { publishedAt: "desc" }, title: { title: "asc" }, year: { releaseYear: "desc" } } as const;

export const catalogRouter = Router();

catalogRouter.get("/genres", h(async (_req, res) => {
  const genres = await prisma.genre.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { contents: { where: { content: { status: "PUBLISHED" } } } } } } });
  ok(res, genres.map((g) => ({ id: g.id, name: g.name, slug: g.slug, count: g._count.contents })));
}));

catalogRouter.get("/catalog", h(async (req, res) => {
  const f = validate(listSchema, req.query);
  const { page, pageSize, skip, take } = paging(req.query);
  const where = {
    status: "PUBLISHED",
    ...(f.type ? { type: f.type } : {}),
    ...(f.year ? { releaseYear: f.year } : {}),
    ...(f.maturity ? { maturityRating: f.maturity } : {}),
    ...(f.genre ? { genres: { some: { genre: { slug: f.genre } } } } : {}),
    // Prisma parameterises every value, so user search text never reaches SQL as code.
    ...(f.q ? { OR: [{ title: ci(f.q) }, { synopsis: ci(f.q) }] } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.content.findMany({ where, skip, take, orderBy: [orderBy[f.sort], { id: "asc" }], select: cardSelect }),
    prisma.content.count({ where }),
  ]);
  ok(res, items.map(toCard), pageMeta(page, pageSize, total));
}));

catalogRouter.get("/catalog/rows", h(async (_req, res) => {
  const pub = { status: "PUBLISHED" };
  const [featured, trending, recent, genres] = await Promise.all([
    prisma.content.findMany({ where: { ...pub, featured: true }, take: 6, orderBy: { popularity: "desc" }, select: cardSelect }),
    prisma.content.findMany({ where: pub, take: 15, orderBy: { popularity: "desc" }, select: cardSelect }),
    prisma.content.findMany({ where: pub, take: 15, orderBy: { publishedAt: "desc" }, select: cardSelect }),
    prisma.genre.findMany({ orderBy: { name: "asc" }, take: 8 }),
  ]);
  const byGenre = await Promise.all(genres.map(async (g) => ({
    genre: g, items: (await prisma.content.findMany({ where: { ...pub, genres: { some: { genreId: g.id } } }, take: 15, orderBy: { popularity: "desc" }, select: cardSelect })).map(toCard),
  })));
  ok(res, { featured: featured.map(toCard), trending: trending.map(toCard), recentlyAdded: recent.map(toCard), byGenre: byGenre.filter((r) => r.items.length) });
}));

catalogRouter.get("/catalog/:slug", authenticate(false), h(async (req, res) => {
  const staff = req.user && ["ADMIN", "CONTENT_EDITOR", "MEDIA_OPS"].includes(req.user.role);
  const c = await prisma.content.findFirst({
    where: { slug: req.params.slug, ...(staff ? {} : { status: "PUBLISHED" }) },
    select: { ...cardSelect, metadata: { select: { key: true, value: true } }, assets: { where: { status: "READY" }, select: { id: true, durationSec: true, width: true, height: true, thumbnailKey: true } } },
  });
  if (!c) throw notFound("Content");
  const genreSlugs = c.genres.map((g) => g.genre.slug);
  const related = await prisma.content.findMany({ where: { status: "PUBLISHED", id: { not: c.id }, genres: { some: { genre: { slug: { in: genreSlugs } } } } }, take: 12, orderBy: { popularity: "desc" }, select: cardSelect });
  const [inWatchlist, progress] = req.user
    ? await Promise.all([
        prisma.watchlistItem.findUnique({ where: { userId_contentId: { userId: req.user.id, contentId: c.id } } }),
        prisma.viewingProgress.findUnique({ where: { userId_contentId: { userId: req.user.id, contentId: c.id } } }),
      ])
    : [null, null];
  ok(res, { ...toCard(c), metadata: Object.fromEntries(c.metadata.map((m) => [m.key, m.value])), playable: c.assets.length > 0, related: related.map(toCard), inWatchlist: !!inWatchlist, progress });
}));

// ---------------- Studio (content editor) ----------------
// https URLs or same-site paths (e.g. /posters/x.jpg); blocks javascript:/data: URLs that could become XSS vectors.
const imageUrl = z.string().max(1000).regex(/^(https:\/\/[^\s]+|\/[\w\-./]+)$/, "Must be an https URL or a site-relative path");
const contentSchema = z.object({
  title: z.string().trim().min(1).max(200),
  type: z.enum(CONTENT_TYPES),
  synopsis: z.string().trim().min(10).max(4000),
  releaseYear: z.number().int().min(1900).max(2100),
  durationSec: z.number().int().min(60).max(60 * 60 * 100),
  maturityRating: z.enum(MATURITY).default("PG-13"),
  posterUrl: imageUrl.nullable().optional(),
  backdropUrl: imageUrl.nullable().optional(),
  requiredTier: z.number().int().min(1).max(3).default(1),
  featured: z.boolean().default(false),
  genreIds: z.array(z.string()).max(10).default([]),
  metadata: z.record(z.string().min(1).max(50), z.string().max(1000)).default({}),
});
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);

export const studioRouter = Router();
studioRouter.use(authenticate(), requireRole("CONTENT_EDITOR"));

studioRouter.get("/content", h(async (req, res) => {
  const { page, pageSize, skip, take } = paging(req.query);
  const where = {
    ...(req.query.status ? { status: String(req.query.status) } : {}),
    ...(req.query.type ? { type: String(req.query.type) } : {}),
    ...(req.query.q ? { title: ci(String(req.query.q)) } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.content.findMany({ where, skip, take, orderBy: { updatedAt: "desc" }, select: { ...cardSelect, updatedAt: true, _count: { select: { assets: true } } } }),
    prisma.content.count({ where }),
  ]);
  ok(res, items.map(toCard), pageMeta(page, pageSize, total));
}));

studioRouter.get("/content/:id", h(async (req, res) => {
  const c = await prisma.content.findUnique({ where: { id: req.params.id }, include: { genres: { include: { genre: true } }, metadata: true, assets: { include: { renditions: true } } } });
  if (!c) throw notFound("Content");
  ok(res, { ...c, genres: c.genres.map((g) => g.genre), metadata: Object.fromEntries(c.metadata.map((m) => [m.key, m.value])) });
}));

studioRouter.post("/content", h(async (req, res) => {
  const b = validate(contentSchema, req.body);
  const base = slugify(b.title);
  const slug = (await prisma.content.findUnique({ where: { slug: base } })) ? `${base}-${Date.now().toString(36)}` : base;
  const content = await prisma.content.create({
    data: {
      slug, title: b.title, type: b.type, synopsis: b.synopsis, releaseYear: b.releaseYear, durationSec: b.durationSec, maturityRating: b.maturityRating,
      posterUrl: b.posterUrl ?? null, backdropUrl: b.backdropUrl ?? null, requiredTier: b.requiredTier, featured: b.featured, createdById: req.user!.id,
      genres: { create: b.genreIds.map((genreId) => ({ genreId })) },
      metadata: { create: Object.entries(b.metadata).map(([key, value]) => ({ key, value })) },
    },
  });
  await audit(req, "CONTENT_CREATED", "Content", content.id, { title: b.title });
  ok(res, content, undefined, 201);
}));

studioRouter.patch("/content/:id", h(async (req, res) => {
  const parsed = validate(contentSchema.partial(), req.body);
  // Zod applies defaults even to omitted optional keys; keep only fields the client actually sent.
  const b = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in (req.body ?? {}))) as typeof parsed;
  const { genreIds, metadata, ...fields } = b;
  const content = await prisma.$transaction(async (tx) => {
    const c = await tx.content.update({ where: { id: req.params.id }, data: fields });
    if (genreIds) {
      await tx.contentGenre.deleteMany({ where: { contentId: c.id } });
      await tx.contentGenre.createMany({ data: genreIds.map((genreId) => ({ contentId: c.id, genreId })) });
    }
    if (metadata) {
      await tx.contentMetadata.deleteMany({ where: { contentId: c.id } });
      await tx.contentMetadata.createMany({ data: Object.entries(metadata).map(([key, value]) => ({ contentId: c.id, key, value })) });
    }
    return c;
  });
  await audit(req, "CONTENT_UPDATED", "Content", content.id, { fields: Object.keys(b) });
  ok(res, content);
}));

studioRouter.post("/content/:id/publish", h(async (req, res) => {
  const c = await prisma.content.findUnique({ where: { id: req.params.id }, include: { _count: { select: { genres: true } } } });
  if (!c) throw notFound("Content");
  const problems = [!c.posterUrl && "poster image is required", c._count.genres === 0 && "at least one genre is required"].filter(Boolean);
  if (problems.length) throw new AppError(422, "PUBLISH_PRECONDITION_FAILED", "Content is not ready to publish", problems);
  const updated = await prisma.content.update({ where: { id: c.id }, data: { status: "PUBLISHED", publishedAt: c.publishedAt ?? new Date() } });
  await audit(req, "CONTENT_PUBLISHED", "Content", c.id);
  ok(res, updated);
}));

studioRouter.post("/content/:id/unpublish", h(async (req, res) => {
  const updated = await prisma.content.update({ where: { id: req.params.id }, data: { status: "DRAFT" } });
  await audit(req, "CONTENT_UNPUBLISHED", "Content", updated.id);
  ok(res, updated);
}));

studioRouter.delete("/content/:id", h(async (req, res) => {
  const updated = await prisma.content.update({ where: { id: req.params.id }, data: { status: "ARCHIVED", featured: false } });
  await audit(req, "CONTENT_ARCHIVED", "Content", updated.id);
  ok(res, updated);
}));

studioRouter.post("/content/:id/thumbnail-from-asset", h(async (req, res) => {
  const { assetId } = validate(z.object({ assetId: z.string() }), req.body);
  const asset = await prisma.mediaAsset.findFirst({ where: { id: assetId, contentId: req.params.id } });
  if (!asset?.thumbnailKey) throw new AppError(422, "NO_THUMBNAIL", "Asset has no generated thumbnail yet");
  const url = `${process.env.PUBLIC_API_URL ?? ""}/api/v1/media/assets/${asset.id}/thumbnail`;
  const updated = await prisma.content.update({ where: { id: req.params.id }, data: { backdropUrl: url } });
  await audit(req, "CONTENT_THUMBNAIL_SET", "Content", updated.id, { assetId });
  ok(res, updated);
}));

const genreSchema = z.object({ name: z.string().trim().min(2).max(40) });
studioRouter.post("/genres", h(async (req, res) => {
  const { name } = validate(genreSchema, req.body);
  const g = await prisma.genre.create({ data: { name, slug: slugify(name) } });
  await audit(req, "GENRE_CREATED", "Genre", g.id);
  ok(res, g, undefined, 201);
}));
studioRouter.patch("/genres/:id", h(async (req, res) => {
  const { name } = validate(genreSchema, req.body);
  ok(res, await prisma.genre.update({ where: { id: req.params.id }, data: { name, slug: slugify(name) } }));
}));
studioRouter.delete("/genres/:id", h(async (req, res) => {
  const used = await prisma.contentGenre.count({ where: { genreId: req.params.id } });
  if (used) throw new AppError(409, "GENRE_IN_USE", `Genre is used by ${used} title(s)`);
  await prisma.genre.delete({ where: { id: req.params.id } });
  await audit(req, "GENRE_DELETED", "Genre", req.params.id);
  ok(res, { deleted: true });
}));
