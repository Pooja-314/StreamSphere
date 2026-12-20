from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field, HttpUrl

ALLOWED_MIME = ("video/mp4", "video/webm", "video/quicktime")


class ProcessRequest(BaseModel):
    job_id: str = Field(min_length=1, max_length=100, pattern=r"^[\w:-]+$")
    source_url: HttpUrl
    mime_type: Literal["video/mp4", "video/webm", "video/quicktime"] = "video/mp4"
    transcode: bool = False


class MediaMetadata(BaseModel):
    duration_sec: Optional[float] = None
    width: Optional[int] = None
    height: Optional[int] = None
    codec: Optional[str] = None
    format: Optional[str] = None
    size_bytes: Optional[int] = None
    bitrate_kbps: Optional[int] = None


class Rendition(BaseModel):
    label: str
    width: int
    height: int
    bitrate_kbps: int
    download_path: Optional[str] = None


class ProcessResult(BaseModel):
    job_id: str
    status: Literal["SUCCEEDED", "FAILED"]
    valid: bool
    errors: list[str] = []
    metadata: MediaMetadata = MediaMetadata()
    thumbnail_b64: Optional[str] = None
    renditions: list[Rendition] = []
    engine: str
    attempt: int = 1
    elapsed_ms: int = 0


class HistoryItem(BaseModel):
    content_id: str
    type: str = "MOVIE"
    genres: list[str] = []
    position_sec: int = Field(ge=0)
    duration_sec: int = Field(gt=0)
    completed: bool = False
    updated_at: datetime


class Candidate(BaseModel):
    content_id: str
    type: str = "MOVIE"
    genres: list[str] = []
    popularity: int = Field(ge=0, default=0)
    release_year: int = 2000
    published_at: Optional[datetime] = None


class RecommendRequest(BaseModel):
    user_id: str
    history: list[HistoryItem] = []
    candidates: list[Candidate] = Field(default=[], max_length=10000)
    limit: int = Field(default=20, ge=1, le=100)


class RecommendItem(BaseModel):
    content_id: str
    score: float
    reason: str


class RecommendResponse(BaseModel):
    strategy: Literal["personalized", "cold-start", "trending-fallback"]
    items: list[RecommendItem]
    profile: dict


class AnalyticsRequest(BaseModel):
    user_id: str
    history: list[HistoryItem] = []
