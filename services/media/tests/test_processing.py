import base64
import shutil
import time

import pytest

needs_ffmpeg = pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_rejects_missing_service_token(client, media_server):
    r = client.post("/v1/process", json={"job_id": "j1", "source_url": f"{media_server}/clip.mp4"}, headers={"x-internal-token": "wrong"})
    assert r.status_code == 401


def test_invalid_request_payload(client):
    r = client.post("/v1/process", json={"job_id": "bad id with spaces", "source_url": "not-a-url"})
    assert r.status_code == 422


@needs_ffmpeg
def test_extracts_metadata_thumbnail_and_transcodes(client, media_server):
    r = client.post("/v1/process", json={"job_id": "job-ok", "source_url": f"{media_server}/clip.mp4", "transcode": True})
    body = r.json()
    assert r.status_code == 200, body
    assert body["status"] == "SUCCEEDED" and body["valid"] is True
    assert abs(body["metadata"]["duration_sec"] - 4.0) < 0.2
    assert (body["metadata"]["width"], body["metadata"]["height"]) == (320, 240)
    assert body["metadata"]["codec"] == "h264"
    assert base64.b64decode(body["thumbnail_b64"])[:2] == b"\xff\xd8"  # JPEG SOI marker
    r360 = next(x for x in body["renditions"] if x["label"] == "360p")
    dl = client.get(r360["download_path"])
    assert dl.status_code == 200 and dl.content[4:8] == b"ftyp"


@needs_ffmpeg
def test_duplicate_job_is_idempotent(client, media_server):
    payload = {"job_id": "job-dup", "source_url": f"{media_server}/clip.mp4"}
    first = client.post("/v1/process", json=payload).json()
    second = client.post("/v1/process", json=payload).json()
    assert first == second  # cached result returned, work not repeated


def test_failed_upload_bad_magic_bytes(client, media_server):
    body = client.post("/v1/process", json={"job_id": "job-bad", "source_url": f"{media_server}/not-a-video.mp4"}).json()
    assert body["status"] == "FAILED" and body["valid"] is False
    assert "magic bytes" in body["errors"][0]


def test_unreachable_source_fails_safely(client):
    body = client.post("/v1/process", json={"job_id": "job-404", "source_url": "http://127.0.0.1:9/missing.mp4"}).json()
    assert body["status"] == "FAILED" and "unreachable" in body["errors"][0]


@needs_ffmpeg
def test_mime_mismatch_detected(client, media_server):
    body = client.post("/v1/process", json={"job_id": "job-mime", "source_url": f"{media_server}/clip.mp4", "mime_type": "video/webm"}).json()
    assert body["valid"] is False and "declared video/webm" in body["errors"][0]


def test_duplicate_failed_job_returns_cached_failure(client, media_server, monkeypatch):
    from app import media
    calls = []
    real = media.validate
    monkeypatch.setattr(media, "validate", lambda *a: calls.append(1) or real(*a))
    payload = {"job_id": "job-fail-dup", "source_url": f"{media_server}/not-a-video.mp4"}
    first = client.post("/v1/process", json=payload).json()
    second = client.post("/v1/process", json=payload).json()
    assert first["status"] == "FAILED" and first == second  # identical, elapsed_ms included
    assert len(calls) == 1  # not executed again


def test_concurrent_duplicates_execute_once(client, media_server, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from app import media
    calls = []
    real = media.validate
    def slow(*a):
        calls.append(1)
        time.sleep(0.3)
        return real(*a)
    monkeypatch.setattr(media, "validate", slow)
    payload = {"job_id": "job-concurrent", "source_url": f"{media_server}/not-a-video.mp4"}
    with ThreadPoolExecutor(4) as ex:
        results = [f.result().json() for f in [ex.submit(client.post, "/v1/process", json=payload) for _ in range(4)]]
    assert len(calls) == 1
    assert all(r == results[0] for r in results)


def test_explicit_retry_reexecutes_and_tracks_attempts(client, media_server):
    payload = {"job_id": "job-retry", "source_url": f"{media_server}/not-a-video.mp4"}
    first = client.post("/v1/process", json=payload).json()
    assert first["status"] == "FAILED" and first["attempt"] == 1
    retried = client.post("/v1/jobs/job-retry/retry").json()
    assert retried["status"] == "FAILED" and retried["attempt"] == 2
    assert client.get("/v1/jobs/job-retry").json()["attempts"] == 2
    assert client.post("/v1/process", json=payload).json() == retried  # duplicates now replay the latest attempt
    assert client.post("/v1/jobs/unknown-job/retry").status_code == 404


@needs_ffmpeg
def test_retry_refused_for_succeeded_job(client, media_server):
    first = client.post("/v1/process", json={"job_id": "job-ok-retry", "source_url": f"{media_server}/clip.mp4"}).json()
    assert first["status"] == "SUCCEEDED", first  # precondition: initial processing really succeeded
    assert client.post("/v1/jobs/job-ok-retry/retry").status_code == 409


@needs_ffmpeg
def test_thumbnail_is_a_complete_jpeg_from_limited_range_h264(media_server):
    # Regression for EINVAL (-22) from Ubuntu FFmpeg 8.0.1's MJPEG encoder: the fixture is limited-range H.264.
    from io import BytesIO
    from PIL import Image
    from app import media
    data = base64.b64decode(media.thumbnail(f"{media_server}/clip.mp4", 4.0))
    assert media.is_jpeg(data)
    with Image.open(BytesIO(data)) as im:  # independent decoder (libjpeg via Pillow), not FFmpeg
        im.load()
        assert im.format == "JPEG" and im.size == (640, 480)  # 320x240 fixture → 640 wide, 4:3 kept


def test_thumbnail_failure_message_is_deterministic(media_server):
    from app import media
    msgs = set()
    for _ in range(2):
        try:
            media.thumbnail(f"{media_server}/not-a-video.mp4", 4.0)
        except media.MediaError as e:
            msgs.add(str(e))
    assert len(msgs) == 1 and "0x" not in msgs.pop()


def test_output_path_traversal_blocked(client):
    assert client.get("/v1/outputs/..%2F..%2Fetc%2Fpasswd").status_code == 404
