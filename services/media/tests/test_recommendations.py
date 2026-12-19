from datetime import datetime, timedelta, timezone

NOW = datetime.now(timezone.utc)


def hist(cid, genres, pos, dur=100, completed=False, days=1, type_="MOVIE"):
    return {"content_id": cid, "genres": genres, "position_sec": pos, "duration_sec": dur, "completed": completed, "updated_at": (NOW - timedelta(days=days)).isoformat(), "type": type_}


def cand(cid, genres, pop=100, type_="MOVIE"):
    return {"content_id": cid, "genres": genres, "popularity": pop, "type": type_, "published_at": NOW.isoformat()}


CANDS = [cand("s1", ["sci-fi"], 50), cand("s2", ["sci-fi", "action"], 40), cand("c1", ["comedy"], 5000), cand("d1", ["drama"], 300), cand("w1", ["sci-fi"], 10)]


def test_personalized_ranks_preferred_genre_first(client):
    r = client.post("/v1/recommendations", json={"user_id": "u", "history": [hist("w1", ["sci-fi"], 100, completed=True)], "candidates": CANDS, "limit": 3}).json()
    assert r["strategy"] == "personalized"
    ids = [i["content_id"] for i in r["items"]]
    assert ids[:2] == ["s1", "s2"] or ids[:2] == ["s2", "s1"]
    assert "w1" not in ids  # already watched
    assert r["items"][0]["reason"].startswith("Because you watch")


def test_recent_behaviour_outweighs_old(client):
    history = [hist("old", ["comedy"], 100, completed=True, days=90), hist("new", ["drama"], 100, completed=True, days=1)]
    r = client.post("/v1/recommendations", json={"user_id": "u", "history": history, "candidates": CANDS, "limit": 1}).json()
    assert r["items"][0]["content_id"] == "d1"


def test_cold_start_returns_trending(client):
    r = client.post("/v1/recommendations", json={"user_id": "new", "history": [], "candidates": CANDS, "limit": 2}).json()
    assert r["strategy"] == "cold-start"
    assert r["items"][0]["content_id"] == "c1"  # most popular


def test_trending_fallback_when_no_genre_overlap(client):
    r = client.post("/v1/recommendations", json={"user_id": "u", "history": [hist("x", ["horror"], 50)], "candidates": CANDS, "limit": 2}).json()
    assert r["strategy"] == "trending-fallback" and len(r["items"]) == 2


def test_rejects_invalid_history(client):
    bad = {"user_id": "u", "history": [{**hist("x", [], 10), "duration_sec": 0}], "candidates": []}
    assert client.post("/v1/recommendations", json=bad).status_code == 422


def test_watch_analytics(client):
    history = [hist("a", ["sci-fi"], 100, completed=True), hist("b", ["drama"], 50, type_="SERIES")]
    r = client.post("/v1/analytics/watch-history", json={"user_id": "u", "history": history}).json()
    assert r["titles_started"] == 2 and r["titles_completed"] == 1
    assert r["completion_rate"] == 0.5 and r["total_watch_minutes"] == 2.5
    assert r["by_type"] == {"MOVIE": 1, "SERIES": 1}
