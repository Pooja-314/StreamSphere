import { Router } from "express";
import { z } from "zod";
import { prisma } from "../db";
import { AppError, forbidden, notFound } from "../http/errors";
import { authenticate, h, ok, pageMeta, paging, validate } from "../http/middleware";
import { progressSchema, syncProgress } from "./playback";
import { toCard } from "./catalog";

const card = { select: { id: true, slug: true, title: true, type: true, posterUrl: true, backdropUrl: true, durationSec: true, releaseYear: true, maturityRating: true, synopsis: true, genres: { select: { genre: { select: { name: true, slug: true } } } } } } as const;

export const libraryRouter = Router();
libraryRouter.use(authenticate());

async function publishedContent(id: string) {
  const c = await prisma.content.findFirst({ where: { id, status: "PUBLISHED" } });
  if (!c) throw notFound("Content");
  return c;
}

// Watchlist
libraryRouter.get("/watchlist", h(async (req, res) => {
  const items = await prisma.watchlistItem.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: "desc" }, include: { content: card } });
  ok(res, items.map((i) => ({ addedAt: i.createdAt, content: toCard(i.content) })));
}));
libraryRouter.put("/watchlist/:contentId", h(async (req, res) => {
  await publishedContent(req.params.contentId);
  const key = { userId: req.user!.id, contentId: req.params.contentId };
  await prisma.watchlistItem.upsert({ where: { userId_contentId: key }, create: key, update: {} });
  ok(res, { inWatchlist: true });
}));
libraryRouter.delete("/watchlist/:contentId", h(async (req, res) => {
  await prisma.watchlistItem.deleteMany({ where: { userId: req.user!.id, contentId: req.params.contentId } });
  ok(res, { inWatchlist: false });
}));

// Progress / history
libraryRouter.put("/progress/:contentId", h(async (req, res) => {
  ok(res, await syncProgress(req.user!.id, req.params.contentId, validate(progressSchema, req.body)));
}));
libraryRouter.get("/continue-watching", h(async (req, res) => {
  const items = await prisma.viewingProgress.findMany({ where: { userId: req.user!.id, completed: false, positionSec: { gt: 0 }, content: { status: "PUBLISHED" } }, orderBy: { updatedAt: "desc" }, take: 20, include: { content: card } });
  ok(res, items.map((p) => ({ positionSec: p.positionSec, durationSec: p.durationSec, percent: Math.round((p.positionSec / p.durationSec) * 100), updatedAt: p.updatedAt, content: toCard(p.content) })));
}));
libraryRouter.get("/history", h(async (req, res) => {
  const { page, pageSize, skip, take } = paging(req.query);
  const where = { userId: req.user!.id };
  const [items, total] = await Promise.all([
    prisma.viewingProgress.findMany({ where, orderBy: { updatedAt: "desc" }, skip, take, include: { content: card } }),
    prisma.viewingProgress.count({ where }),
  ]);
  ok(res, items.map((p) => ({ positionSec: p.positionSec, durationSec: p.durationSec, completed: p.completed, updatedAt: p.updatedAt, content: toCard(p.content) })), pageMeta(page, pageSize, total));
}));
libraryRouter.delete("/history/:contentId", h(async (req, res) => {
  await prisma.viewingProgress.deleteMany({ where: { userId: req.user!.id, contentId: req.params.contentId } });
  ok(res, { removed: true });
}));

// Playlists (resource-level authorisation: only the owner can read or change a playlist)
const nameSchema = z.object({ name: z.string().trim().min(1).max(60) });
async function ownPlaylist(userId: string, id: string) {
  const p = await prisma.playlist.findUnique({ where: { id } });
  if (!p) throw notFound("Playlist");
  if (p.userId !== userId) throw forbidden("This playlist belongs to another user");
  return p;
}
libraryRouter.get("/playlists", h(async (req, res) => {
  const lists = await prisma.playlist.findMany({ where: { userId: req.user!.id }, orderBy: { updatedAt: "desc" }, include: { _count: { select: { items: true } }, items: { take: 4, orderBy: { position: "asc" }, include: { content: { select: { posterUrl: true } } } } } });
  ok(res, lists.map((l) => ({ id: l.id, name: l.name, itemCount: l._count.items, posters: l.items.map((i) => i.content.posterUrl), updatedAt: l.updatedAt })));
}));
libraryRouter.post("/playlists", h(async (req, res) => {
  const { name } = validate(nameSchema, req.body);
  const count = await prisma.playlist.count({ where: { userId: req.user!.id } });
  if (count >= 50) throw new AppError(422, "PLAYLIST_LIMIT", "You can have at most 50 playlists");
  const p = await prisma.playlist.create({ data: { userId: req.user!.id, name } }).catch((e) => {
    if (e.code === "P2002") throw new AppError(409, "PLAYLIST_EXISTS", "You already have a playlist with this name");
    throw e;
  });
  ok(res, p, undefined, 201);
}));
libraryRouter.get("/playlists/:id", h(async (req, res) => {
  const p = await ownPlaylist(req.user!.id, req.params.id);
  const items = await prisma.playlistItem.findMany({ where: { playlistId: p.id }, orderBy: { position: "asc" }, include: { content: card } });
  ok(res, { ...p, items: items.map((i) => ({ position: i.position, addedAt: i.addedAt, content: toCard(i.content) })) });
}));
libraryRouter.patch("/playlists/:id", h(async (req, res) => {
  await ownPlaylist(req.user!.id, req.params.id);
  ok(res, await prisma.playlist.update({ where: { id: req.params.id }, data: validate(nameSchema, req.body) }));
}));
libraryRouter.delete("/playlists/:id", h(async (req, res) => {
  await ownPlaylist(req.user!.id, req.params.id);
  await prisma.playlist.delete({ where: { id: req.params.id } });
  ok(res, { deleted: true });
}));
libraryRouter.post("/playlists/:id/items", h(async (req, res) => {
  const p = await ownPlaylist(req.user!.id, req.params.id);
  const { contentId } = validate(z.object({ contentId: z.string().min(1) }), req.body);
  await publishedContent(contentId);
  const item = await prisma.$transaction(async (tx) => {
    const last = await tx.playlistItem.findFirst({ where: { playlistId: p.id }, orderBy: { position: "desc" } });
    await tx.playlist.update({ where: { id: p.id }, data: { updatedAt: new Date() } });
    return tx.playlistItem.create({ data: { playlistId: p.id, contentId, position: (last?.position ?? 0) + 1 } });
  }).catch((e) => {
    if (e.code === "P2002") throw new AppError(409, "ALREADY_IN_PLAYLIST", "Title is already in this playlist");
    throw e;
  });
  ok(res, item, undefined, 201);
}));
libraryRouter.delete("/playlists/:id/items/:contentId", h(async (req, res) => {
  const p = await ownPlaylist(req.user!.id, req.params.id);
  const r = await prisma.playlistItem.deleteMany({ where: { playlistId: p.id, contentId: req.params.contentId } });
  if (!r.count) throw notFound("Playlist item");
  ok(res, { removed: true });
}));
