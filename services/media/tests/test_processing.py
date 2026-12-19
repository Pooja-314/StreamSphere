import base64
import shutil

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


def test_failed_job_can_be_retried(client, media_server):
    payload = {"job_id": "job-retry", "source_url": f"{media_server}/not-a-video.mp4"}
    assert client.post("/v1/process", json=payload).json()["status"] == "FAILED"
    assert client.post("/v1/process", json=payload).json()["status"] == "FAILED"  # re-executed, not stuck


def test_output_path_traversal_blocked(client):
    assert client.get("/v1/outputs/..%2F..%2Fetc%2Fpasswd").status_code == 404
