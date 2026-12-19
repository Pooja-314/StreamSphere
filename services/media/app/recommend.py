"""Content-based recommendations from viewing behaviour, with cold-start and trending fallbacks."""
import math
from collections import defaultdict
from datetime import datetime, timezone

from .models import AnalyticsRequest, RecommendItem, RecommendRequest, RecommendResponse

HALF_LIFE_DAYS = 14.0


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def engagement(item) -> float:
    """0..1.5: how much the viewer liked a title (completion, with a bonus for finishing)."""
    ratio = min(1.0, item.position_sec / item.duration_sec)
    return ratio + (0.5 if item.completed else 0.0)


def build_profile(history, now: datetime | None = None) -> dict:
    now = now or _now()
    genres: dict[str, float] = defaultdict(float)
    types: dict[str, float] = defaultdict(float)
    for h in history:
        age_days = max(0.0, (now - _aware(h.updated_at)).total_seconds() / 86400)
        w = engagement(h) * 0.5 ** (age_days / HALF_LIFE_DAYS)  # recent behaviour counts more
        for g in h.genres:
            genres[g] += w
        types[h.type] += w
    gt, tt = sum(genres.values()) or 1.0, sum(types.values()) or 1.0
    return {
        "genres": {g: round(v / gt, 4) for g, v in sorted(genres.items(), key=lambda kv: -kv[1])},
        "types": {t: round(v / tt, 4) for t, v in sorted(types.items(), key=lambda kv: -kv[1])},
    }


def _trending(candidates, exclude: set[str], now: datetime):
    max_pop = max((c.popularity for c in candidates), default=1) or 1
    out = []
    for c in candidates:
        if c.content_id in exclude:
            continue
        fresh = 0.0
        if c.published_at:
            fresh = math.exp(-max(0.0, (now - _aware(c.published_at)).days) / 60)
        out.append((0.8 * c.popularity / max_pop + 0.2 * fresh, c))
    return sorted(out, key=lambda x: (-x[0], x[1].content_id))


def recommend(req: RecommendRequest, now: datetime | None = None) -> RecommendResponse:
    now = now or _now()
    if not req.history:
        ranked = _trending(req.candidates, set(), now)[: req.limit]
        return RecommendResponse(strategy="cold-start", profile={},
                                 items=[RecommendItem(content_id=c.content_id, score=round(s, 4), reason="Popular on StreamSphere") for s, c in ranked])

    profile = build_profile(req.history, now)
    finished = {h.content_id for h in req.history if h.completed}
    in_progress = {h.content_id for h in req.history if not h.completed}
    seen = finished | in_progress  # in-progress titles are surfaced by Continue Watching instead
    max_pop = max((c.popularity for c in req.candidates), default=1) or 1
    gp, tp = profile["genres"], profile["types"]
    scored = []
    for c in req.candidates:
        if c.content_id in seen:
            continue
        genre_match = sum(gp.get(g, 0.0) for g in c.genres)
        if genre_match == 0:
            continue
        score = 0.65 * min(1.0, genre_match) + 0.15 * tp.get(c.type, 0.0) + 0.2 * (c.popularity / max_pop)
        top = max(c.genres, key=lambda g: gp.get(g, 0.0))
        scored.append((score, c, top))
    scored.sort(key=lambda x: (-x[0], x[1].content_id))
    items = [RecommendItem(content_id=c.content_id, score=round(s, 4), reason=f"Because you watch {top.replace('-', ' ').title()}") for s, c, top in scored[: req.limit]]
    if len(items) < req.limit:  # top up with trending so the row is never short
        have = seen | {i.content_id for i in items}
        for s, c in _trending(req.candidates, have, now)[: req.limit - len(items)]:
            items.append(RecommendItem(content_id=c.content_id, score=round(s * 0.5, 4), reason="Trending now"))
    strategy = "personalized" if scored else "trending-fallback"
    return RecommendResponse(strategy=strategy, items=items, profile=profile)


def watch_analytics(req: AnalyticsRequest) -> dict:
    h = req.history
    total_sec = sum(min(x.position_sec, x.duration_sec) for x in h)
    by_type: dict[str, int] = defaultdict(int)
    for x in h:
        by_type[x.type] += 1
    profile = build_profile(h) if h else {"genres": {}, "types": {}}
    return {
        "user_id": req.user_id,
        "titles_started": len(h),
        "titles_completed": sum(1 for x in h if x.completed),
        "completion_rate": round(sum(1 for x in h if x.completed) / len(h), 3) if h else 0.0,
        "total_watch_minutes": round(total_sec / 60, 1),
        "avg_progress_pct": round(100 * sum(min(1, x.position_sec / x.duration_sec) for x in h) / len(h), 1) if h else 0.0,
        "by_type": dict(by_type),
        "top_genres": list(profile["genres"].items())[:5],
    }
