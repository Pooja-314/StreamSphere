"""StreamSphere media-processing & recommendation service.

Stateless with respect to business data: the Express API owns the database and sends
everything needed per request. Job results are cached by job_id so retries are idempotent.
"""
import logging
import os
import secrets
import threading
import time
import json as _json
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse

from . import media
from .models import AnalyticsRequest, MediaMetadata, ProcessRequest, ProcessResult, RecommendRequest, RecommendResponse
from .recommend import recommend, watch_analytics

TOKEN = os.getenv("INTERNAL_SERVICE_TOKEN", "")


class JsonFormatter(logging.Formatter):
    def format(self, record):
        base = {"level": record.levelname.lower(), "msg": record.getMessage(), "service": "streamsphere-media", "time": int(time.time() * 1000)}
        base.update(getattr(record, "extra_fields", {}))
        return _json.dumps(base)


handler = logging.StreamHandler()
handler.setFormatter(JsonFormatter())
log = logging.getLogger("media")
log.addHandler(handler)
log.setLevel(logging.INFO)

app = FastAPI(title="StreamSphere Media Service", version="1.0.0", description="Metadata extraction, validation, thumbnails, transcoding and recommendations.")

# job_id -> {"req", "result" (None while running), "done" Event, "attempts"}. Terminal results (SUCCEEDED or FAILED)
# are cached and replayed byte-for-byte; a FAILED job re-runs only through the explicit retry endpoint.
_jobs: dict[str, dict] = {}
_lock = threading.Lock()


def require_token(x_internal_token: str = Header(default="")):
    if not TOKEN or not secrets.compare_digest(x_internal_token, TOKEN):
        raise HTTPException(status_code=401, detail="invalid service token")


@app.middleware("http")
async def request_log(request: Request, call_next):
    t0 = time.perf_counter()
    rid = request.headers.get("x-request-id", secrets.token_hex(8))
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    log.info("request", extra={"extra_fields": {"path": request.url.path, "status": response.status_code, "ms": round((time.perf_counter() - t0) * 1000, 1), "request_id": rid}})
    return response


@app.get("/health")
def health():
    return {"status": "ok", "ffmpeg": bool(media.FFMPEG), "ffprobe": bool(media.FFPROBE), "jobs_cached": len(_jobs)}


def _execute(req: ProcessRequest, attempt: int) -> ProcessResult:
    t0 = time.perf_counter()
    engine = "ffmpeg" if media.FFMPEG and media.FFPROBE else "validation-only (ffmpeg not installed)"
    url = str(req.source_url)
    try:
        errors, size = media.validate(url, req.mime_type)
        if errors:
            result = ProcessResult(job_id=req.job_id, status="FAILED", valid=False, errors=errors, engine=engine, metadata=MediaMetadata(size_bytes=size))
        else:
            meta = media.extract_metadata(url)
            meta.size_bytes = meta.size_bytes or size
            thumb = media.thumbnail(url, meta.duration_sec)
            renditions = []
            if req.transcode:
                r = media.transcode_360p(url, req.job_id)
                if r:
                    renditions.append(r)
            if meta.width and meta.height:
                renditions.append(media.Rendition(label=f"{meta.height}p-source", width=meta.width, height=meta.height, bitrate_kbps=meta.bitrate_kbps or 0))
            result = ProcessResult(job_id=req.job_id, status="SUCCEEDED", valid=True, metadata=meta, thumbnail_b64=thumb, renditions=renditions, engine=engine)
    except media.MediaError as e:
        result = ProcessResult(job_id=req.job_id, status="FAILED", valid=False, errors=[str(e)], engine=engine)
    result.attempt = attempt
    result.elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return result


def _run(job_id: str) -> ProcessResult:
    """Executes the current attempt of a job and caches its terminal result."""
    entry = _jobs[job_id]
    try:
        result = _execute(entry["req"], entry["attempts"])
    except Exception:
        with _lock:
            _jobs.pop(job_id, None)  # unexpected crash: nothing cached, a clean resubmission is allowed
        entry["done"].set()
        log.exception("processing crashed", extra={"extra_fields": {"job_id": job_id}})
        raise HTTPException(status_code=500, detail="processing crashed")
    entry["result"] = result
    entry["done"].set()
    log.info("job finished", extra={"extra_fields": {"job_id": job_id, "status": result.status, "attempt": result.attempt, "ms": result.elapsed_ms}})
    return result


def _wait(entry: dict) -> ProcessResult:
    """Concurrent duplicate: wait for the in-flight attempt and return its exact result."""
    entry["done"].wait(timeout=900)
    if entry["result"] is None:
        raise HTTPException(status_code=503, detail="original request did not complete; resubmit the job")
    return entry["result"]


@app.post("/v1/process", response_model=ProcessResult, dependencies=[Depends(require_token)])
def process(req: ProcessRequest):
    with _lock:
        entry = _jobs.get(req.job_id)
        if entry is None:
            entry = _jobs[req.job_id] = {"req": req, "result": None, "done": threading.Event(), "attempts": 1}
            owner = True
        else:
            owner = False
    return _run(req.job_id) if owner else _wait(entry)


@app.post("/v1/jobs/{job_id}/retry", response_model=ProcessResult, dependencies=[Depends(require_token)])
def retry(job_id: str):
    """Explicit retry of a FAILED job: re-executes with the original request and increments the attempt counter."""
    with _lock:
        entry = _jobs.get(job_id)
        if entry is None:
            raise HTTPException(status_code=404, detail="unknown job")
        if entry["result"] is None:
            raise HTTPException(status_code=409, detail="job is running")
        if entry["result"].status != "FAILED":
            raise HTTPException(status_code=409, detail="only FAILED jobs can be retried")
        entry.update(result=None, done=threading.Event(), attempts=entry["attempts"] + 1)
    return _run(job_id)


@app.get("/v1/jobs/{job_id}", dependencies=[Depends(require_token)])
def job_status(job_id: str):
    entry = _jobs.get(job_id)
    if entry is None:
        raise HTTPException(status_code=404, detail="unknown job")
    return {"job_id": job_id, "status": entry["result"].status if entry["result"] else "RUNNING", "attempts": entry["attempts"]}


@app.get("/v1/outputs/{name}", dependencies=[Depends(require_token)])
def output(name: str):
    path = (media.OUTPUT_DIR / name).resolve()
    if path.parent != media.OUTPUT_DIR or not path.is_file():
        raise HTTPException(status_code=404, detail="not found")
    return FileResponse(path, media_type="video/mp4")


@app.post("/v1/recommendations", response_model=RecommendResponse, dependencies=[Depends(require_token)])
def recommendations(req: RecommendRequest):
    return recommend(req)


@app.post("/v1/analytics/watch-history", dependencies=[Depends(require_token)])
def analytics(req: AnalyticsRequest):
    return watch_analytics(req)


@app.exception_handler(Exception)
async def unhandled(_request: Request, exc: Exception):
    log.exception("unhandled", exc_info=exc)
    return JSONResponse(status_code=500, content={"detail": "internal error"})
