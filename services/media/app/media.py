"""Media validation, metadata extraction, thumbnails and transcoding (FFmpeg when installed)."""
import base64
import re
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import httpx

from .models import MediaMetadata, Rendition

FFPROBE = shutil.which("ffprobe")
FFMPEG = shutil.which("ffmpeg")
WORK_DIR = Path(os.getenv("MEDIA_WORK_DIR", tempfile.gettempdir() + "/streamsphere-media")).resolve()
MAX_SOURCE_MB = int(os.getenv("MAX_SOURCE_MB", "300"))
MAX_TRANSCODE_SEC = int(os.getenv("MAX_TRANSCODE_SEC", "60"))
OUTPUT_DIR = WORK_DIR / "outputs"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


class MediaError(Exception):
    """Expected, user-facing processing failure (bad input), as opposed to a crash."""


def sniff(head: bytes) -> str | None:
    if len(head) >= 12 and head[4:8] == b"ftyp":
        return "video/quicktime" if head[8:10] == b"qt" else "video/mp4"
    if len(head) >= 4 and head[:4] == b"\x1a\x45\xdf\xa3":
        return "video/webm"
    return None


def probe_source(url: str, timeout: float = 15.0) -> tuple[bytes, int | None]:
    """Fetch the first bytes (container signature) and total size without downloading the file."""
    try:
        with httpx.Client(timeout=timeout, follow_redirects=True) as c:
            r = c.get(url, headers={"Range": "bytes=0-63"})
    except httpx.HTTPError as e:
        raise MediaError(f"source unreachable: {type(e).__name__}") from e
    if r.status_code not in (200, 206):
        raise MediaError(f"source returned HTTP {r.status_code}")
    size = None
    cr = r.headers.get("content-range")
    if cr and "/" in cr and cr.rsplit("/", 1)[1].isdigit():
        size = int(cr.rsplit("/", 1)[1])
    elif r.status_code == 200 and r.headers.get("content-length", "").isdigit():
        size = int(r.headers["content-length"])
    return r.content[:64], size


def validate(url: str, declared_mime: str) -> tuple[list[str], int | None]:
    head, size = probe_source(url)
    errors = []
    kind = sniff(head)
    if kind is None:
        errors.append("content is not a recognised video container (bad magic bytes)")
    elif kind != declared_mime and not {kind, declared_mime} <= {"video/mp4", "video/quicktime"}:
        errors.append(f"declared {declared_mime} but content is {kind}")
    if size is not None and size > MAX_SOURCE_MB * 1024 * 1024:
        errors.append(f"file is {size // 1048576} MB; limit is {MAX_SOURCE_MB} MB")
    if size == 0:
        errors.append("file is empty")
    return errors, size


def extract_metadata(url: str) -> MediaMetadata:
    if not FFPROBE:
        return MediaMetadata()
    proc = subprocess.run(
        [FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", url],
        capture_output=True, text=True, timeout=60,
    )
    if proc.returncode != 0:
        raise MediaError(f"ffprobe failed: {proc.stderr.strip()[:200] or 'unreadable media'}")
    data = json.loads(proc.stdout or "{}")
    video = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    if not video:
        raise MediaError("no video stream found")
    fmt = data.get("format", {})
    dur = fmt.get("duration") or video.get("duration")
    br = fmt.get("bit_rate")
    return MediaMetadata(
        duration_sec=round(float(dur), 3) if dur else None,
        width=video.get("width"), height=video.get("height"), codec=video.get("codec_name"),
        format=fmt.get("format_name"), size_bytes=int(fmt["size"]) if fmt.get("size") else None,
        bitrate_kbps=int(int(br) / 1000) if br else None,
    )


def thumbnail(url: str, duration: float | None) -> str | None:
    """Extracts one frame to a temporary .jpg and returns it base64-encoded.

    FFmpeg 7+/8 (ubuntu-26.04 runners) rejects limited-range YUV in the MJPEG encoder with EINVAL (-22).
    We scale to full range explicitly, map the first video stream, and write a real file via the image2 muxer.
    """
    if not FFMPEG:
        return None
    at = f"{min(5.0, (duration or 3) / 3):.2f}"
    with tempfile.TemporaryDirectory(dir=WORK_DIR) as tmp:
        out = Path(tmp) / "thumb.jpg"
        enc = ["-map", "0:v:0", "-frames:v", "1", "-vf", "scale=640:-2:out_range=full,format=yuvj420p",
               "-c:v", "mjpeg", "-q:v", "3", "-strict", "unofficial", "-f", "image2", "-update", "1", "-y", str(out)]
        stderr = ""
        # Fast input seek first; if the source is not seekable (e.g. no HTTP Range), decode up to the frame instead.
        for args in ([FFMPEG, "-v", "error", "-ss", at, "-i", url, *enc], [FFMPEG, "-v", "error", "-i", url, "-ss", at, *enc]):
            proc = subprocess.run(args, capture_output=True, text=True, timeout=60)
            data = out.read_bytes() if out.is_file() else b""
            if proc.returncode == 0 and is_jpeg(data):
                return base64.b64encode(data).decode()
            stderr = proc.stderr
    # Strip per-run pointer addresses so identical failures produce identical messages.
    detail = re.sub(r" @ 0x[0-9a-f]+", "", stderr).strip()[-200:]
    raise MediaError(f"thumbnail generation failed: {detail or 'no frame produced'}")


def is_jpeg(data: bytes) -> bool:
    return len(data) > 4 and data[:3] == b"\xff\xd8\xff" and data.rstrip(b"\x00")[-2:] == b"\xff\xd9"


def transcode_360p(url: str, job_id: str) -> Rendition | None:
    if not FFMPEG:
        return None
    safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in job_id)
    out = OUTPUT_DIR / f"{safe}_360p.mp4"
    tmp = out.with_suffix(".part.mp4")
    # shortcut: only the first MAX_TRANSCODE_SEC seconds are transcoded to keep free-tier CPU bounded; raise for production.
    proc = subprocess.run(
        [FFMPEG, "-v", "error", "-y", "-i", url, "-t", str(MAX_TRANSCODE_SEC), "-vf", "scale=-2:360", "-c:v", "libx264", "-preset", "veryfast",
         "-crf", "28", "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", str(tmp)],
        capture_output=True, text=True, timeout=600,
    )
    if proc.returncode != 0:
        tmp.unlink(missing_ok=True)
        raise MediaError(f"transcode failed: {proc.stderr.strip()[:200]}")
    tmp.replace(out)  # atomic: a retried job never sees a half-written rendition
    return Rendition(label="360p", width=640, height=360, bitrate_kbps=800, download_path=f"/v1/outputs/{out.name}")
