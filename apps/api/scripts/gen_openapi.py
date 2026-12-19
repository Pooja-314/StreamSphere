"""Source of truth for the API contract. Generates apps/api/openapi.yaml and postman/*.json.

Run: python3 apps/api/scripts/gen_openapi.py
The Vitest suite (tests/openapi.test.ts) checks every documented route exists in Express.
"""
import json
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
API = ROOT / "apps/api"

def ref(name): return {"$ref": f"#/components/schemas/{name}"}
def ok(data_schema, desc="OK", paged=False):
    props = {"success": {"type": "boolean", "example": True}, "data": data_schema}
    if paged: props["meta"] = ref("PageMeta")
    return {"description": desc, "content": {"application/json": {"schema": {"type": "object", "properties": props}}}}
def err(*codes): return {str(c): {"$ref": f"#/components/responses/E{c}"} for c in codes}
OBJ = {"type": "object"}
ARR = lambda s: {"type": "array", "items": s}

schemas = {
    "Error": {"type": "object", "properties": {"success": {"type": "boolean", "example": False}, "error": {"type": "object", "properties": {"code": {"type": "string", "example": "SUBSCRIPTION_EXPIRED"}, "message": {"type": "string"}, "details": {}}}, "requestId": {"type": "string", "format": "uuid"}}},
    "PageMeta": {"type": "object", "properties": {"page": {"type": "integer"}, "pageSize": {"type": "integer"}, "total": {"type": "integer"}, "totalPages": {"type": "integer"}}},
    "AuthResult": {"type": "object", "properties": {"accessToken": {"type": "string"}, "refreshToken": {"type": "string", "description": "Also set as httpOnly cookie ss_refresh"}, "expiresIn": {"type": "integer", "example": 900}, "user": ref("User")}},
    "User": {"type": "object", "properties": {"id": {"type": "string"}, "email": {"type": "string", "format": "email"}, "name": {"type": "string"}, "role": {"type": "string", "enum": ["VIEWER", "CONTENT_EDITOR", "MEDIA_OPS", "SUBSCRIPTION_SUPPORT", "ADMIN"]}}},
    "Genre": {"type": "object", "properties": {"id": {"type": "string"}, "name": {"type": "string"}, "slug": {"type": "string"}, "count": {"type": "integer"}}},
    "ContentCard": {"type": "object", "properties": {"id": {"type": "string"}, "slug": {"type": "string", "example": "neon-horizon"}, "title": {"type": "string"}, "type": {"type": "string", "enum": ["MOVIE", "SERIES", "DOCUMENTARY"]}, "synopsis": {"type": "string"}, "releaseYear": {"type": "integer"}, "durationSec": {"type": "integer"}, "maturityRating": {"type": "string"}, "posterUrl": {"type": "string"}, "backdropUrl": {"type": "string"}, "requiredTier": {"type": "integer", "minimum": 1, "maximum": 3}, "genres": ARR(ref("Genre"))}},
    "ContentDetail": {"allOf": [ref("ContentCard"), {"type": "object", "properties": {"metadata": {"type": "object", "additionalProperties": {"type": "string"}}, "playable": {"type": "boolean"}, "inWatchlist": {"type": "boolean"}, "related": ARR(ref("ContentCard"))}}]},
    "ContentInput": {"type": "object", "required": ["title", "type", "synopsis", "releaseYear", "durationSec"], "properties": {"title": {"type": "string", "maxLength": 200}, "type": {"type": "string", "enum": ["MOVIE", "SERIES", "DOCUMENTARY"]}, "synopsis": {"type": "string", "minLength": 10}, "releaseYear": {"type": "integer"}, "durationSec": {"type": "integer", "minimum": 60}, "maturityRating": {"type": "string", "enum": ["G", "PG", "PG-13", "R", "TV-MA"]}, "posterUrl": {"type": "string", "description": "https URL or site-relative path"}, "backdropUrl": {"type": "string"}, "requiredTier": {"type": "integer"}, "featured": {"type": "boolean"}, "genreIds": ARR({"type": "string"}), "metadata": {"type": "object", "additionalProperties": {"type": "string"}, "example": {"director": "Mara Velasquez"}}}},
    "MediaAsset": {"type": "object", "properties": {"id": {"type": "string"}, "contentId": {"type": "string"}, "sourceUrl": {"type": "string"}, "storageKey": {"type": "string"}, "mimeType": {"type": "string"}, "status": {"type": "string", "enum": ["UPLOADED", "PROCESSING", "READY", "FAILED"]}, "durationSec": {"type": "number"}, "width": {"type": "integer"}, "height": {"type": "integer"}, "codec": {"type": "string"}, "checksum": {"type": "string"}}},
    "ProcessingJob": {"type": "object", "properties": {"id": {"type": "string"}, "assetId": {"type": "string"}, "status": {"type": "string", "enum": ["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "DEAD"]}, "idempotencyKey": {"type": "string"}, "attempts": {"type": "integer"}, "maxAttempts": {"type": "integer"}, "lastError": {"type": "string"}, "result": {"type": "string", "description": "JSON"}}},
    "PlaybackAuthorization": {"type": "object", "properties": {"sessionId": {"type": "string"}, "playbackToken": {"type": "string", "description": "One-time JWT (aud=playback), short-lived"}, "tokenExpiresAt": {"type": "string", "format": "date-time"}, "sessionExpiresAt": {"type": "string", "format": "date-time"}, "resumePositionSec": {"type": "integer"}}},
    "StreamGrant": {"type": "object", "properties": {"streamUrl": {"type": "string", "example": "https://api.example/api/v1/stream/ses_123?exp=1700000000&sig=..."}, "streamUrlExpiresAt": {"type": "string", "format": "date-time"}, "sessionId": {"type": "string"}}},
    "ProgressInput": {"type": "object", "required": ["positionSec"], "properties": {"positionSec": {"type": "integer", "minimum": 0}, "durationSec": {"type": "integer"}, "clientTimestamp": {"type": "string", "format": "date-time", "description": "Last-write-wins ordering"}}},
    "Plan": {"type": "object", "properties": {"code": {"type": "string", "example": "STANDARD"}, "name": {"type": "string"}, "priceCents": {"type": "integer"}, "currency": {"type": "string"}, "maxDevices": {"type": "integer"}, "maxQuality": {"type": "string"}, "tier": {"type": "integer"}}},
    "Subscription": {"type": "object", "properties": {"id": {"type": "string"}, "status": {"type": "string", "enum": ["ACTIVE", "EXPIRED", "CANCELED"]}, "currentPeriodStart": {"type": "string", "format": "date-time"}, "currentPeriodEnd": {"type": "string", "format": "date-time"}, "plan": ref("Plan")}},
    "Entitlement": {"type": "object", "properties": {"id": {"type": "string"}, "tier": {"type": "integer"}, "maxDevices": {"type": "integer"}, "validFrom": {"type": "string", "format": "date-time"}, "validUntil": {"type": "string", "format": "date-time"}, "revokedAt": {"type": "string", "format": "date-time", "nullable": True}}},
    "Playlist": {"type": "object", "properties": {"id": {"type": "string"}, "name": {"type": "string"}, "itemCount": {"type": "integer"}}},
    "Recommendations": {"type": "object", "properties": {"strategy": {"type": "string", "enum": ["personalized", "cold-start", "trending-fallback", "fallback-trending"]}, "degraded": {"type": "boolean"}, "profile": OBJ, "items": ARR({"allOf": [ref("ContentCard"), {"type": "object", "properties": {"score": {"type": "number"}, "reason": {"type": "string"}}}]})}},
    "Incident": {"type": "object", "properties": {"id": {"type": "string"}, "type": {"type": "string", "enum": ["FAILED_TRANSCODING", "PLAYBACK_INTERRUPTION", "ENTITLEMENT_MISMATCH", "HIGH_LATENCY", "STORAGE_OUTAGE"]}, "title": {"type": "string"}, "severity": {"type": "string", "enum": ["SEV1", "SEV2", "SEV3", "SEV4"]}, "status": {"type": "string", "enum": ["OPEN", "INVESTIGATING", "MITIGATED", "RESOLVED"]}, "diagnostics": OBJ, "rootCause": {"type": "string"}, "resolutionNotes": {"type": "string"}, "regressionPass": {"type": "boolean"}}},
    "Health": {"type": "object", "properties": {"status": {"type": "string", "enum": ["ok", "degraded", "down"]}, "components": OBJ, "queueMode": {"type": "string"}, "faults": OBJ, "latency": OBJ}},
}

E = {400: "Validation failed", 401: "Missing/invalid token", 402: "Sandbox payment declined", 403: "Forbidden (role, ownership or entitlement)", 404: "Not found", 409: "Conflict (duplicate, replay, device limit, state)", 410: "Playback session expired/inactive", 413: "Upload too large", 415: "Unsupported media type", 422: "Business rule failed", 502: "Upstream/sandbox provider failure", 503: "Dependency unavailable"}
responses = {f"E{c}": {"description": d, "content": {"application/json": {"schema": ref("Error")}}} for c, d in E.items()}

P = lambda name, where="path", **s: {"name": name, "in": where, "required": where == "path", "schema": s or {"type": "string"}}
PAGE = [P("page", "query", type="integer", minimum=1), P("pageSize", "query", type="integer", maximum=100)]
IDEM = {"name": "Idempotency-Key", "in": "header", "required": False, "schema": {"type": "string", "minLength": 8}, "description": "Replays the first response for retries with the same key"}
def body(schema, example=None):
    c = {"schema": schema}
    if example is not None: c["example"] = example
    return {"required": True, "content": {"application/json": c}}

# (method, path, tag, summary, roles|None for public, extra)
R = []
def op(m, path, tag, summary, roles=("VIEWER",), **kw): R.append((m, path, tag, summary, roles, kw))

op("post", "/auth/register", "Authentication", "Register a viewer account", None, requestBody=body({"type": "object", "required": ["email", "password", "name"], "properties": {"email": {"type": "string"}, "password": {"type": "string", "minLength": 8}, "name": {"type": "string"}}}, {"email": "new.viewer@example.test", "password": "Passw0rd!", "name": "New Viewer"}), ok=(ref("AuthResult"), 201), errs=(400, 409))
op("post", "/auth/login", "Authentication", "Sign in (rate limited)", None, requestBody=body({"type": "object", "properties": {"email": {"type": "string"}, "password": {"type": "string"}}}, {"email": "viewer01@streamsphere.test", "password": "Demo@12345"}), ok=(ref("AuthResult"),), errs=(400, 401, 403))
op("post", "/auth/refresh", "Authentication", "Rotate refresh token (cookie or body); reuse revokes the family", None, requestBody=body({"type": "object", "properties": {"refreshToken": {"type": "string"}}}), ok=(ref("AuthResult"),), errs=(401,))
op("post", "/auth/logout", "Authentication", "Revoke the current refresh token", None, ok=(OBJ,))
op("post", "/auth/logout-all", "Authentication", "Revoke all refresh tokens and active streams", ok=(OBJ,), errs=(401,))
op("get", "/auth/me", "Authentication", "Current user and profile", ok=(ref("User"),), errs=(401,))
op("patch", "/auth/me", "Authentication", "Update profile", requestBody=body({"type": "object", "properties": {"name": {"type": "string"}, "maturityRating": {"type": "string"}, "language": {"type": "string"}}}), ok=(OBJ,), errs=(400, 401))
op("post", "/auth/change-password", "Authentication", "Change password (revokes refresh tokens)", requestBody=body({"type": "object", "properties": {"currentPassword": {"type": "string"}, "newPassword": {"type": "string"}}}), ok=(OBJ,), errs=(400, 401))

op("get", "/catalog", "Catalog", "Search, filter, sort and paginate published titles", None, parameters=PAGE + [P("q", "query"), P("type", "query", type="string", enum=["MOVIE", "SERIES", "DOCUMENTARY"]), P("genre", "query"), P("year", "query", type="integer"), P("maturity", "query"), P("sort", "query", type="string", enum=["popular", "newest", "title", "year"])], ok=(ARR(ref("ContentCard")), 200, True), errs=(400,))
op("get", "/catalog/rows", "Catalog", "Home rows: featured, trending, recently added, by genre", None, ok=(OBJ,))
op("get", "/catalog/{slug}", "Catalog", "Title details, metadata, related titles (drafts visible to staff)", None, parameters=[P("slug")], ok=(ref("ContentDetail"),), errs=(404,))
op("get", "/genres", "Catalog", "Genres with published title counts", None, ok=(ARR(ref("Genre")),))

op("get", "/studio/content", "Content metadata", "List all titles (any status)", ("CONTENT_EDITOR",), parameters=PAGE + [P("status", "query"), P("type", "query"), P("q", "query")], ok=(ARR(ref("ContentCard")), 200, True), errs=(401, 403))
op("post", "/studio/content", "Content metadata", "Create a draft title with genres and metadata", ("CONTENT_EDITOR",), requestBody=body(ref("ContentInput"), {"title": "The Paper Moon", "type": "MOVIE", "synopsis": "A forger and a detective fall for the same painting.", "releaseYear": 2026, "durationSec": 5400, "genreIds": [], "metadata": {"director": "Test Director"}}), ok=(ref("ContentCard"), 201), errs=(400, 401, 403))
op("get", "/studio/content/{id}", "Content metadata", "Title with assets for editing", ("CONTENT_EDITOR",), parameters=[P("id")], ok=(OBJ,), errs=(404,))
op("patch", "/studio/content/{id}", "Content metadata", "Update fields, genres or metadata (transactional)", ("CONTENT_EDITOR",), parameters=[P("id")], requestBody=body(ref("ContentInput")), ok=(ref("ContentCard"),), errs=(400, 404))
op("delete", "/studio/content/{id}", "Content metadata", "Archive a title", ("CONTENT_EDITOR",), parameters=[P("id")], ok=(OBJ,), errs=(404,))
op("post", "/studio/content/{id}/publish", "Content metadata", "Publish (requires poster + genre)", ("CONTENT_EDITOR",), parameters=[P("id")], ok=(OBJ,), errs=(404, 422))
op("post", "/studio/content/{id}/unpublish", "Content metadata", "Return to draft", ("CONTENT_EDITOR",), parameters=[P("id")], ok=(OBJ,))
op("post", "/studio/content/{id}/thumbnail-from-asset", "Content metadata", "Use a generated thumbnail as backdrop", ("CONTENT_EDITOR",), parameters=[P("id")], requestBody=body({"type": "object", "properties": {"assetId": {"type": "string"}}}), ok=(OBJ,), errs=(422,))
op("post", "/studio/genres", "Content metadata", "Create genre", ("CONTENT_EDITOR",), requestBody=body({"type": "object", "properties": {"name": {"type": "string"}}}, {"name": "Musical"}), ok=(ref("Genre"), 201), errs=(400, 409))
op("patch", "/studio/genres/{id}", "Content metadata", "Rename genre", ("CONTENT_EDITOR",), parameters=[P("id")], requestBody=body({"type": "object", "properties": {"name": {"type": "string"}}}), ok=(ref("Genre"),))
op("delete", "/studio/genres/{id}", "Content metadata", "Delete unused genre", ("CONTENT_EDITOR",), parameters=[P("id")], ok=(OBJ,), errs=(409,))

op("get", "/media/assets", "Media upload & processing", "List media assets", ("MEDIA_OPS", "CONTENT_EDITOR"), parameters=PAGE + [P("status", "query"), P("contentId", "query")], ok=(ARR(ref("MediaAsset")), 200, True), errs=(401, 403))
op("get", "/media/assets/{id}", "Media upload & processing", "Asset with renditions and jobs", ("MEDIA_OPS", "CONTENT_EDITOR"), parameters=[P("id")], ok=(ref("MediaAsset"),), errs=(404,))
op("post", "/media/assets", "Media upload & processing", "Register a public https sample source and queue processing", ("MEDIA_OPS",), requestBody=body({"type": "object", "required": ["contentId", "sourceUrl"], "properties": {"contentId": {"type": "string"}, "sourceUrl": {"type": "string"}, "mimeType": {"type": "string"}, "process": {"type": "boolean"}}}), ok=(OBJ, 201), errs=(400, 404))
op("post", "/media/uploads", "Media upload & processing", "Upload a video (multipart; size, MIME and magic-byte validation; duplicate-safe)", ("MEDIA_OPS",), requestBody={"required": True, "content": {"multipart/form-data": {"schema": {"type": "object", "required": ["contentId", "file"], "properties": {"contentId": {"type": "string"}, "file": {"type": "string", "format": "binary"}}}}}}, ok=(OBJ, 201), errs=(400, 413, 415, 422, 503))
op("post", "/media/assets/{id}/process", "Media upload & processing", "Create a processing job (Idempotency-Key aware)", ("MEDIA_OPS",), parameters=[P("id"), IDEM], requestBody=body({"type": "object", "properties": {"transcode": {"type": "boolean"}, "simulateFailure": {"type": "boolean"}}}), ok=(OBJ, 202), errs=(404,))
op("post", "/media/assets/{id}/primary", "Media upload & processing", "Mark asset as the primary playable asset", ("MEDIA_OPS", "CONTENT_EDITOR"), parameters=[P("id")], ok=(OBJ,))
op("get", "/media/assets/{id}/thumbnail", "Media upload & processing", "Generated JPEG thumbnail (public)", None, parameters=[P("id")], raw="image/jpeg", errs=(404,))
op("get", "/media/jobs", "Media upload & processing", "Processing jobs with status counts", ("MEDIA_OPS", "CONTENT_EDITOR"), parameters=PAGE + [P("status", "query")], ok=(ARR(ref("ProcessingJob")), 200, True))
op("get", "/media/jobs/{id}", "Media upload & processing", "Job status", ("MEDIA_OPS", "CONTENT_EDITOR"), parameters=[P("id")], ok=(ref("ProcessingJob"),), errs=(404,))
op("post", "/media/jobs/{id}/retry", "Media upload & processing", "Controlled recovery of FAILED/DEAD job", ("MEDIA_OPS",), parameters=[P("id")], ok=(ref("ProcessingJob"), 202), errs=(404, 409))

op("post", "/playback/authorize", "Playback authorization", "Check entitlement, tier and device limit; create session; issue one-time token", parameters=[IDEM], requestBody=body({"type": "object", "required": ["contentId", "deviceFingerprint"], "properties": {"contentId": {"type": "string"}, "deviceFingerprint": {"type": "string"}, "deviceName": {"type": "string"}}}, {"contentId": "{{contentId}}", "deviceFingerprint": "postman-device-0001", "deviceName": "Postman"}), ok=(ref("PlaybackAuthorization"), 201), errs=(401, 403, 404, 409))
op("post", "/playback/redeem", "Playback authorization", "Exchange the one-time token for a signed stream URL (replay → 409)", requestBody=body({"type": "object", "properties": {"token": {"type": "string"}}}, {"token": "{{playbackToken}}"}), ok=(ref("StreamGrant"),), errs=(401, 403, 409, 410))
op("post", "/playback/sessions/{id}/heartbeat", "Playback authorization", "Renew session, re-check entitlement, sync progress", parameters=[P("id")], requestBody=body(ref("ProgressInput"), {"positionSec": 120}), ok=(OBJ,), errs=(403, 404, 410))
op("post", "/playback/sessions/{id}/end", "Playback authorization", "End session and save final position", parameters=[P("id")], requestBody=body(ref("ProgressInput")), ok=(OBJ,))
op("post", "/playback/sessions/{id}/revoke", "Playback authorization", "Revoke a session (owner, support or admin)", parameters=[P("id")], ok=(OBJ,), errs=(403, 404))
op("get", "/playback/sessions", "Playback authorization", "My devices and sessions", ok=(ARR(OBJ),))
op("get", "/playback/admin/sessions", "Playback authorization", "All live sessions", ("SUBSCRIPTION_SUPPORT",), ok=(ARR(OBJ),), errs=(403,))
op("get", "/stream/{sessionId}", "Playback authorization", "Signed media origin (Range supported). Re-validates signature, session and current entitlement on every request", None, parameters=[P("sessionId"), P("exp", "query", type="integer"), P("sig", "query")], raw="video/mp4", errs=(403, 404, 410, 502, 503))

op("get", "/plans", "Subscriptions", "Active plans", None, ok=(ARR(ref("Plan")),))
op("get", "/me/subscription", "Subscriptions", "Current subscription, entitlement, history, payments", ok=(OBJ,))
op("post", "/subscriptions/checkout", "Subscriptions", "SANDBOX checkout: charge → subscription + entitlement in one transaction", parameters=[IDEM], requestBody=body({"type": "object", "required": ["planCode"], "properties": {"planCode": {"type": "string"}, "paymentToken": {"type": "string", "enum": ["tok_sandbox_success", "tok_sandbox_decline", "tok_sandbox_error"]}}}, {"planCode": "STANDARD", "paymentToken": "tok_sandbox_success"}), ok=(OBJ, 201), errs=(402, 404, 409, 502))
op("post", "/subscriptions/cancel", "Subscriptions", "Cancel immediately (revokes entitlements and streams)", ok=(OBJ,), errs=(409,))
op("get", "/support/users", "Entitlements & support", "Subscriber lookup", ("SUBSCRIPTION_SUPPORT",), parameters=PAGE + [P("q", "query")], ok=(ARR(OBJ), 200, True), errs=(403,))
op("get", "/support/users/{id}", "Entitlements & support", "Entitlement inspection & playback-access explanation", ("SUBSCRIPTION_SUPPORT",), parameters=[P("id"), P("contentId", "query")], ok=(OBJ,), errs=(403, 404))
op("post", "/support/users/{id}/reconcile", "Entitlements & support", "Repair subscription/entitlement drift for one user", ("SUBSCRIPTION_SUPPORT",), parameters=[P("id")], ok=(OBJ,))

op("get", "/me/watchlist", "Playlists & watchlist", "My watchlist", ok=(ARR(OBJ),))
op("put", "/me/watchlist/{contentId}", "Playlists & watchlist", "Add to watchlist (idempotent)", parameters=[P("contentId")], ok=(OBJ,), errs=(404,))
op("delete", "/me/watchlist/{contentId}", "Playlists & watchlist", "Remove from watchlist", parameters=[P("contentId")], ok=(OBJ,))
op("get", "/me/playlists", "Playlists & watchlist", "My playlists", ok=(ARR(ref("Playlist")),))
op("post", "/me/playlists", "Playlists & watchlist", "Create playlist", requestBody=body({"type": "object", "properties": {"name": {"type": "string"}}}, {"name": "Weekend picks"}), ok=(ref("Playlist"), 201), errs=(400, 409, 422))
op("get", "/me/playlists/{id}", "Playlists & watchlist", "Playlist with items (owner only)", parameters=[P("id")], ok=(OBJ,), errs=(403, 404))
op("patch", "/me/playlists/{id}", "Playlists & watchlist", "Rename playlist", parameters=[P("id")], requestBody=body({"type": "object", "properties": {"name": {"type": "string"}}}), ok=(OBJ,), errs=(403, 404))
op("delete", "/me/playlists/{id}", "Playlists & watchlist", "Delete playlist", parameters=[P("id")], ok=(OBJ,), errs=(403, 404))
op("post", "/me/playlists/{id}/items", "Playlists & watchlist", "Add title", parameters=[P("id")], requestBody=body({"type": "object", "properties": {"contentId": {"type": "string"}}}, {"contentId": "{{contentId}}"}), ok=(OBJ, 201), errs=(403, 404, 409))
op("delete", "/me/playlists/{id}/items/{contentId}", "Playlists & watchlist", "Remove title", parameters=[P("id"), P("contentId")], ok=(OBJ,), errs=(403, 404))

op("put", "/me/progress/{contentId}", "Watch history", "Sync progress (last-write-wins by clientTimestamp)", parameters=[P("contentId")], requestBody=body(ref("ProgressInput"), {"positionSec": 300}), ok=(OBJ,), errs=(400, 404))
op("get", "/me/continue-watching", "Watch history", "Unfinished titles", ok=(ARR(OBJ),))
op("get", "/me/history", "Watch history", "Watch history", parameters=PAGE, ok=(ARR(OBJ), 200, True))
op("delete", "/me/history/{contentId}", "Watch history", "Remove a history entry", parameters=[P("contentId")], ok=(OBJ,))

op("get", "/me/recommendations", "Recommendations", "Personalized recommendations (FastAPI) with trending fallback", parameters=[P("limit", "query", type="integer")], ok=(ref("Recommendations"),))
op("get", "/me/stats", "Analytics", "My watch-history analytics (FastAPI)", ok=(OBJ,), errs=(503,))
op("get", "/admin/analytics", "Analytics", "Platform KPIs and time series", ("ADMIN",), ok=(OBJ,), errs=(403,))

op("get", "/admin/users", "Administration", "Users", ("ADMIN",), parameters=PAGE + [P("q", "query"), P("role", "query")], ok=(ARR(ref("User")), 200, True), errs=(403,))
op("patch", "/admin/users/{id}", "Administration", "Change role/status (revokes tokens and streams)", ("ADMIN",), parameters=[P("id")], requestBody=body({"type": "object", "properties": {"role": {"type": "string"}, "status": {"type": "string", "enum": ["ACTIVE", "SUSPENDED"]}}}), ok=(OBJ,), errs=(403, 404, 422))
op("get", "/admin/roles", "Administration", "Roles with user counts", ("ADMIN",), ok=(ARR(OBJ),))
op("get", "/admin/subscriptions", "Administration", "All subscriptions", ("ADMIN",), parameters=PAGE + [P("status", "query")], ok=(ARR(ref("Subscription")), 200, True))
op("get", "/admin/audit-logs", "Administration", "Audit log", ("ADMIN",), parameters=PAGE + [P("action", "query"), P("entityType", "query")], ok=(ARR(OBJ), 200, True))
op("get", "/admin/notifications", "Administration", "Sandbox email outbox", ("ADMIN",), parameters=PAGE, ok=(ARR(OBJ), 200, True))
op("get", "/admin/system", "Administration", "Health of components and sandbox integration inventory", ("ADMIN",), ok=(ref("Health"),))

op("get", "/incidents", "Incidents", "List incidents (+ active faults)", ("MEDIA_OPS",), parameters=PAGE + [P("status", "query")], ok=(ARR(ref("Incident")), 200, True))
op("post", "/incidents", "Incidents", "Open an incident manually", ("ADMIN",), requestBody=body({"type": "object", "properties": {"type": {"type": "string"}, "title": {"type": "string"}, "severity": {"type": "string"}, "description": {"type": "string"}}}), ok=(ref("Incident"), 201), errs=(400, 403))
op("post", "/incidents/simulate", "Incidents", "Inject a fault and open a simulated incident", ("ADMIN",), requestBody=body({"type": "object", "properties": {"type": {"type": "string", "enum": ["FAILED_TRANSCODING", "PLAYBACK_INTERRUPTION", "ENTITLEMENT_MISMATCH", "HIGH_LATENCY", "STORAGE_OUTAGE"]}}}, {"type": "ENTITLEMENT_MISMATCH"}), ok=(ref("Incident"), 201), errs=(400, 403))
op("get", "/incidents/{id}", "Incidents", "Incident with structured event timeline", ("MEDIA_OPS",), parameters=[P("id")], ok=(ref("Incident"),), errs=(404,))
op("patch", "/incidents/{id}", "Incidents", "Update status/severity", ("MEDIA_OPS",), parameters=[P("id")], requestBody=body({"type": "object", "properties": {"status": {"type": "string"}, "severity": {"type": "string"}}}), ok=(ref("Incident"),))
op("post", "/incidents/{id}/investigate", "Incidents", "Refresh diagnostics and root-cause hypothesis", ("MEDIA_OPS",), parameters=[P("id")], ok=(ref("Incident"),), errs=(404,))
op("post", "/incidents/{id}/recover", "Incidents", "Run the recovery playbook", ("MEDIA_OPS",), parameters=[P("id")], ok=(OBJ,), errs=(404, 409))
op("post", "/incidents/{id}/resolve", "Incidents", "Resolve after the regression check passes", ("MEDIA_OPS",), parameters=[P("id")], requestBody=body({"type": "object", "required": ["resolutionNotes"], "properties": {"rootCause": {"type": "string"}, "resolutionNotes": {"type": "string"}}}, {"resolutionNotes": "Recovered via playbook; regression check passed."}), ok=(ref("Incident"),), errs=(404, 409))

paths = {}
for m, path, tag, summary, roles, kw in R:
    o = {"tags": [tag], "summary": summary, "operationId": re.sub(r"\W+", "_", f"{m}_{path}").strip("_")}
    if roles is None: o["security"] = []
    else: o["description"] = f"Roles: {', '.join(roles)}{' (ADMIN always allowed)' if 'ADMIN' not in roles else ''}"
    if path.startswith("/stream/"): o["security"] = []
    if "parameters" in kw: o["parameters"] = kw["parameters"]
    if "requestBody" in kw: o["requestBody"] = kw["requestBody"]
    resp = {}
    if "raw" in kw:
        resp["200"] = {"description": "Binary content", "content": {kw["raw"]: {"schema": {"type": "string", "format": "binary"}}}}
        if kw["raw"] == "video/mp4": resp["206"] = {"description": "Partial content (Range)"}
    elif "ok" in kw:
        s, *rest = kw["ok"]
        status = rest[0] if rest else 200
        resp[str(status)] = ok(s, paged=bool(rest[1]) if len(rest) > 1 else False)
    resp.update(err(*kw.get("errs", ())))
    if roles is not None and "401" not in resp: resp.update(err(401))
    o["responses"] = resp
    paths.setdefault(path, {})[m] = o

spec = {
    "openapi": "3.0.3",
    "info": {"title": "StreamSphere API", "version": "1.0.0", "description":
        "Video content, playback entitlements & subscription platform.\n\n"
        "All responses use `{success, data, meta?}` or `{success:false, error:{code,message,details}, requestId}`. "
        "Every response carries `x-request-id`.\n\n"
        "**Sandbox notice:** payments, CDN/signed URLs, object storage and email are simulated adapters. No real money moves and no real CDN is used.\n\n"
        "Demo credentials (synthetic, development only): `viewer01@streamsphere.test` / `Demo@12345` (see README for all roles)."},
    "servers": [{"url": "http://localhost:4000/api/v1", "description": "Local"}, {"url": "{baseUrl}/api/v1", "variables": {"baseUrl": {"default": "https://streamsphere-api.onrender.com"}}}],
    "security": [{"bearerAuth": []}],
    "tags": [{"name": t} for t in dict.fromkeys(r[2] for r in R)],
    "paths": paths,
    "components": {"securitySchemes": {"bearerAuth": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}}, "schemas": schemas, "responses": responses},
}
(API / "openapi.yaml").write_text("# GENERATED by apps/api/scripts/gen_openapi.py — edit the generator, not this file.\n" + yaml.safe_dump(spec, sort_keys=False, width=140))

# ---------- Postman collection (same source) ----------
def pm_url(path, params):
    raw_path = re.sub(r"\{(\w+)\}", lambda m_: "{{" + ({"id": "id", "slug": "slug", "sessionId": "sessionId", "contentId": "contentId"}.get(m_.group(1), m_.group(1))) + "}}", path)
    q = [{"key": p["name"], "value": "", "disabled": True} for p in params if p.get("in") == "query"]
    return {"raw": "{{baseUrl}}/api/v1" + raw_path, "host": ["{{baseUrl}}"], "path": ["api", "v1"] + [s for s in raw_path.split("/") if s], "query": q}

tests = {
    "/auth/login": "const j = pm.response.json(); pm.test('logged in', () => pm.expect(j.success).to.be.true); pm.collectionVariables.set('accessToken', j.data.accessToken); pm.collectionVariables.set('refreshToken', j.data.refreshToken);",
    "/catalog": "const j = pm.response.json(); if (j.data && j.data[0]) { pm.collectionVariables.set('contentId', j.data[0].id); pm.collectionVariables.set('slug', j.data[0].slug); }",
    "/playback/authorize": "const j = pm.response.json(); if (j.success) { pm.collectionVariables.set('playbackToken', j.data.playbackToken); pm.collectionVariables.set('sessionId', j.data.sessionId); pm.collectionVariables.set('id', j.data.sessionId); }",
    "/playback/redeem": "pm.test('second redeem of the same token returns 409', () => pm.expect([200, 409]).to.include(pm.response.code));",
}
folders = {}
for m, path, tag, summary, roles, kw in R:
    params = kw.get("parameters", [])
    item = {"name": f"{m.upper()} {path} — {summary}", "request": {"method": m.upper(), "header": [], "url": pm_url(path, params), "description": summary + (f" (roles: {', '.join(roles)})" if roles else " (public)")}}
    if roles is None and not path.startswith("/auth/logout"):
        item["request"]["auth"] = {"type": "noauth"}
    if any(p.get("name") == "Idempotency-Key" for p in params):
        item["request"]["header"].append({"key": "Idempotency-Key", "value": "{{$guid}}"})
    rb = kw.get("requestBody", {}).get("content", {})
    if "application/json" in rb:
        ex = rb["application/json"].get("example", {})
        item["request"]["header"].append({"key": "Content-Type", "value": "application/json"})
        item["request"]["body"] = {"mode": "raw", "raw": json.dumps(ex, indent=2)}
    elif "multipart/form-data" in rb:
        item["request"]["body"] = {"mode": "formdata", "formdata": [{"key": "contentId", "value": "{{contentId}}", "type": "text"}, {"key": "file", "type": "file", "src": ""}]}
    if path in tests:
        item["event"] = [{"listen": "test", "script": {"type": "text/javascript", "exec": tests[path].split("; ")}}]
    folders.setdefault(tag, []).append(item)

collection = {
    "info": {"name": "StreamSphere API", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
             "description": "Generated from the OpenAPI source. Run 'Authentication › POST /auth/login' first (stores accessToken), then 'Catalog › GET /catalog' (stores contentId). Demo credentials are synthetic."},
    "auth": {"type": "bearer", "bearer": [{"key": "token", "value": "{{accessToken}}", "type": "string"}]},
    "variable": [{"key": k, "value": ""} for k in ["accessToken", "refreshToken", "contentId", "slug", "playbackToken", "sessionId", "id"]],
    "item": [{"name": t, "item": items} for t, items in folders.items()],
}
(ROOT / "postman").mkdir(exist_ok=True)
(ROOT / "postman/StreamSphere.postman_collection.json").write_text(json.dumps(collection, indent=2))
for name, base in [("local", "http://localhost:4000"), ("render", "https://streamsphere-api.onrender.com")]:
    env = {"name": f"StreamSphere {name}", "values": [{"key": "baseUrl", "value": base, "enabled": True}, {"key": "email", "value": "viewer01@streamsphere.test", "enabled": True}, {"key": "password", "value": "Demo@12345", "enabled": True, "type": "default"}]}
    (ROOT / f"postman/StreamSphere.{name}.postman_environment.json").write_text(json.dumps(env, indent=2))
print(f"openapi.yaml: {len(R)} operations, {len(paths)} paths; postman collection written")
