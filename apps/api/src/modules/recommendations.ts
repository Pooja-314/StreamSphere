import { Router } from "express";
import { prisma } from "../db";
import { logger } from "../logger";
import { authenticate, h, ok } from "../http/middleware";
import { callMediaService } from "../integrations/mediaService";
import { toCard } from "./catalog";

const cardSelect = { id: true, slug: true, title: true, type: true, posterUrl: true, backdropUrl: true, durationSec: true, releaseYear: true, maturityRating: true, synopsis: true, popularity: true, publishedAt: true, genres: { select: { genre: { select: { name: true, slug: true } } } } } as const;

async function historyFor(userId: string) {
  const rows = await prisma.viewingProgress.findMany({ where: { userId }, include: { content: { select: { type: true, genres: { select: { genre: { select: { slug: true } } } } } } } });
  return rows.map((r) => ({
    content_id: r.contentId, type: r.content.type, genres: r.content.genres.map((g) => g.genre.slug),
    position_sec: r.positionSec, duration_sec: r.durationSec, completed: r.completed, updated_at: r.updatedAt.toISOString(),
  }));
}

/** Recommendations are computed by the FastAPI service; Express owns the data and supplies features. */
export async function recommend(userId: string, limit = 20) {
  const [history, catalog] = await Promise.all([historyFor(userId), prisma.content.findMany({ where: { status: "PUBLISHED" }, select: cardSelect })]);
  const byId = new Map(catalog.map((c) => [c.id, c]));
  try {
    const r = await callMediaService<{ strategy: string; items: { content_id: string; score: number; reason: string }[]; profile: unknown }>("/v1/recommendations", {
      user_id: userId, limit, history,
      candidates: catalog.map((c) => ({ content_id: c.id, type: c.type, genres: c.genres.map((g) => g.genre.slug), popularity: c.popularity, release_year: c.releaseYear, published_at: c.publishedAt?.toISOString() ?? null })),
    }, 5000);
    return { strategy: r.strategy, degraded: false, profile: r.profile, items: r.items.filter((i) => byId.has(i.content_id)).map((i) => ({ ...toCard(byId.get(i.content_id)!), score: i.score, reason: i.reason })) };
  } catch (err) {
    // Graceful degradation: the home page still works when the recommendation service is down.
    logger.warn({ err: (err as Error).message }, "recommendation service failed; using trending fallback");
    const seen = new Set(history.map((h) => h.content_id));
    const items = catalog.filter((c) => !seen.has(c.id)).sort((a, b) => b.popularity - a.popularity).slice(0, limit);
    return { strategy: "fallback-trending", degraded: true, profile: null, items: items.map((c) => ({ ...toCard(c), score: c.popularity, reason: "Trending now" })) };
  }
}

export const recommendationRouter = Router();
recommendationRouter.use(authenticate());
recommendationRouter.get("/recommendations", h(async (req, res) => {
  ok(res, await recommend(req.user!.id, Math.min(50, Number(req.query.limit) || 20)));
}));
recommendationRouter.get("/stats", h(async (req, res) => {
  ok(res, await callMediaService("/v1/analytics/watch-history", { user_id: req.user!.id, history: await historyFor(req.user!.id) }, 5000));
}));
