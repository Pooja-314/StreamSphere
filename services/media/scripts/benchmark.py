"""Correctness + performance benchmark for the media service (sample input → output).

Generates synthetic clips with FFmpeg (known duration/resolution/codec), runs the real processing
endpoint in-process, and checks the extracted metadata against ground truth. Also benchmarks the
recommender ranking on synthetic users. Writes benchmarks/RESULTS.md and benchmarks/sample-output.json.
Run from services/media:  python scripts/benchmark.py
"""
import base64
import functools
import http.server
import json
import os
import shutil
import statistics
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ.setdefault("INTERNAL_SERVICE_TOKEN", "benchmark-token-0123456789")
from fastapi.testclient import TestClient  # noqa: E402
from app import main  # noqa: E402
import logging  # noqa: E402
logging.getLogger("media").setLevel(logging.WARNING)

OUT = Path(__file__).resolve().parents[1] / "benchmarks"
OUT.mkdir(exist_ok=True)
CASES = [  # ground truth for generated inputs
    {"name": "h264_360p_5s.mp4", "size": "640x360", "dur": 5, "vcodec": "libx264", "codec": "h264"},
    {"name": "h264_720p_10s.mp4", "size": "1280x720", "dur": 10, "vcodec": "libx264", "codec": "h264"},
    {"name": "vp9_480p_4s.webm", "size": "854x480", "dur": 4, "vcodec": "libvpx-vp9", "codec": "vp9", "mime": "video/webm"},
    {"name": "corrupt.mp4", "corrupt": True},
]


def make_inputs(d: Path):
    for c in CASES:
        p = d / c["name"]
        if c.get("corrupt"):
            p.write_bytes(b"\x00\x00\x00\x18ftypisom" + os.urandom(2048))  # valid signature, broken body
            continue
        audio = ["-c:a", "libopus"] if c["name"].endswith(".webm") else ["-c:a", "aac"]
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"testsrc2=duration={c['dur']}:size={c['size']}:rate=25",
                        "-f", "lavfi", "-i", f"sine=duration={c['dur']}", "-c:v", c["vcodec"], *(["-deadline", "realtime", "-cpu-used", "8"] if "vp9" in c["vcodec"] else ["-preset", "veryfast"]),
                        *audio, "-shortest", str(p)], check=True)


def main_():
    if not shutil.which("ffmpeg"):
        print("ffmpeg not installed; benchmark requires it"); return 1
    work = Path(tempfile.mkdtemp())
    make_inputs(work)
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(work))
    handler.log_message = lambda *a, **k: None
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    main.TOKEN = os.environ["INTERNAL_SERVICE_TOKEN"]
    client = TestClient(main.app, headers={"x-internal-token": main.TOKEN})

    rows, samples, failures = [], {}, 0
    for c in CASES:
        times = []
        for run in range(3):
            main._jobs.clear()
            t0 = time.perf_counter()
            r = client.post("/v1/process", json={"job_id": f"bench-{c['name'].replace('.', '_')}-{run}", "source_url": f"{base}/{c['name']}", "mime_type": c.get("mime", "video/mp4"), "transcode": c["name"] == "h264_720p_10s.mp4"}).json()
            times.append((time.perf_counter() - t0) * 1000)
        if c.get("corrupt"):
            ok = r["status"] == "FAILED" and not r["valid"]
            detail = r["errors"][0][:60] if r["errors"] else ""
        else:
            w, h = map(int, c["size"].split("x"))
            m = r["metadata"]
            ok = (r["status"] == "SUCCEEDED" and abs((m["duration_sec"] or 0) - c["dur"]) <= 0.1 and (m["width"], m["height"]) == (w, h)
                  and m["codec"] == c["codec"] and base64.b64decode(r["thumbnail_b64"])[:2] == b"\xff\xd8")
            detail = f"{m['duration_sec']}s {m['width']}x{m['height']} {m['codec']}" + (" +360p" if any(x["label"] == "360p" for x in r["renditions"]) else "")
        failures += not ok
        rows.append((c["name"], "PASS" if ok else "FAIL", detail, statistics.median(times)))
        samples[c["name"]] = {**r, "thumbnail_b64": (r.get("thumbnail_b64") or "")[:40] + "…" if r.get("thumbnail_b64") else None}

    # Duplicate job: second call must be a cached replay (no re-processing)
    main._jobs.clear()
    payload = {"job_id": "bench-dup", "source_url": f"{base}/h264_360p_5s.mp4"}
    t0 = time.perf_counter(); client.post("/v1/process", json=payload); first = (time.perf_counter() - t0) * 1000
    t0 = time.perf_counter(); client.post("/v1/process", json=payload); second = (time.perf_counter() - t0) * 1000
    dup_ok = second < first / 3
    failures += not dup_ok

    # Recommender: users who only watch genre X should get X-heavy top-10
    now = datetime.now(timezone.utc)
    genres = ["action", "drama", "comedy", "sci-fi", "nature"]
    cands = [{"content_id": f"c{i}", "genres": [genres[i % 5]], "popularity": (i * 37) % 1000, "type": "MOVIE"} for i in range(500)]
    precisions = []
    t0 = time.perf_counter()
    for gi, g in enumerate(genres):
        hist = [{"content_id": f"c{gi + 5 * k}", "genres": [g], "position_sec": 90, "duration_sec": 100, "completed": k % 2 == 0, "updated_at": (now - timedelta(days=k)).isoformat()} for k in range(8)]
        items = client.post("/v1/recommendations", json={"user_id": g, "history": hist, "candidates": cands, "limit": 10}).json()["items"]
        precisions.append(sum(1 for it in items if cands[int(it["content_id"][1:])]["genres"][0] == g) / 10)
    rec_ms = (time.perf_counter() - t0) * 1000 / len(genres)
    p_at_10 = statistics.mean(precisions)
    failures += p_at_10 < 0.9

    lines = ["# Media service benchmark", "", f"Generated {datetime.now(timezone.utc).isoformat(timespec='seconds')} · ffmpeg: {shutil.which('ffmpeg')}", "",
             "## Processing correctness (ground truth from generated inputs)", "", "| Input | Result | Extracted | Median ms (3 runs) |", "|---|---|---|---|"]
    lines += [f"| {n} | {res} | {d} | {ms:.0f} |" for n, res, d, ms in rows]
    lines += ["", f"Duplicate job replay: first {first:.0f} ms, replay {second:.1f} ms → {'PASS (cached, not re-processed)' if dup_ok else 'FAIL'}", "",
              "## Recommendations", "", f"Precision@10 for single-genre synthetic users (500 candidates): **{p_at_10:.2f}** · {rec_ms:.1f} ms per request", "",
              f"**Overall: {'PASS' if failures == 0 else f'{failures} FAILURE(S)'}**"]
    (OUT / "RESULTS.md").write_text("\n".join(lines) + "\n")
    (OUT / "sample-output.json").write_text(json.dumps(samples, indent=2))
    print("\n".join(lines))
    srv.shutdown()
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main_())
