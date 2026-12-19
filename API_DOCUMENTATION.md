# API documentation

- **Interactive:** Swagger UI at `http://localhost:4000/api/docs` (served by the API)
- **Spec:** [`apps/api/openapi.yaml`](apps/api/openapi.yaml) (OpenAPI 3.0.3, 80 operations, validated with `openapi-spec-validator`) · JSON at `/api/openapi.json`
- **Postman:** [`postman/StreamSphere.postman_collection.json`](postman/StreamSphere.postman_collection.json) with `local` and `render` environments. Login and catalog requests store `accessToken` and `contentId` automatically.
- **Source of truth:** `apps/api/scripts/gen_openapi.py` generates the spec and the collection. `tests/openapi.test.ts` checks that every documented route is served.

## Conventions
| Topic | Rule |
|---|---|
| Base path | `/api/v1` |
| Auth | `Authorization: Bearer <accessToken>` (15 min). Refresh with `POST /auth/refresh` (httpOnly cookie or `refreshToken` in the body). |
| Success | `200/201/202 { "success": true, "data": …, "meta"?: { page, pageSize, total, totalPages } }` |
| Error | `{ "success": false, "error": { "code", "message", "details"? }, "requestId" }` |
| Correlation | `x-request-id` on every response (send your own to trace) |
| Pagination | `?page=1&pageSize=20` (max 100) |
| Idempotency | `Idempotency-Key: <8–100 chars>` on authorize, checkout and process; a replay returns the stored response plus `idempotent-replay: true` |
| Rate limits | 600/min per IP; login and register 30 per 15 min (`429 RATE_LIMITED`) |

## Error codes (selection)
`VALIDATION_ERROR`, `MALFORMED_JSON`, `UNAUTHORIZED`, `TOKEN_INVALID`, `INVALID_CREDENTIALS`, `REFRESH_TOKEN_EXPIRED`, `REFRESH_TOKEN_REUSED`, `FORBIDDEN`, `NOT_FOUND`, `SUBSCRIPTION_REQUIRED`, `SUBSCRIPTION_EXPIRED`, `PLAN_UPGRADE_REQUIRED`, `DEVICE_LIMIT_REACHED`, `PLAYBACK_TOKEN_REPLAYED`, `PLAYBACK_TOKEN_EXPIRED`, `STREAM_URL_INVALID`, `SESSION_EXPIRED`, `MEDIA_INVALID`, `UNSUPPORTED_MEDIA_TYPE`, `FILE_TOO_LARGE`, `JOB_NOT_RETRYABLE`, `PAYMENT_DECLINED`, `PAYMENT_PROVIDER_UNAVAILABLE`, `ALREADY_SUBSCRIBED`, `STORAGE_UNAVAILABLE`, `MEDIA_SERVICE_UNAVAILABLE`, `REGRESSION_CHECK_FAILED`.

## Endpoint groups
| Group | Endpoints |
|---|---|
| Authentication | `POST /auth/register` · `/auth/login` · `/auth/refresh` · `/auth/logout` · `/auth/logout-all` · `GET/PATCH /auth/me` · `POST /auth/change-password` |
| Catalog | `GET /catalog` (q, type, genre, year, maturity, sort, page) · `/catalog/rows` · `/catalog/{slug}` · `/genres` |
| Content metadata (editor) | `GET/POST /studio/content` · `GET/PATCH/DELETE /studio/content/{id}` · `POST …/publish` · `…/unpublish` · `…/thumbnail-from-asset` · `POST/PATCH/DELETE /studio/genres` |
| Media upload & processing | `GET/POST /media/assets` · `GET /media/assets/{id}` · `POST /media/uploads` (multipart) · `POST /media/assets/{id}/process` · `…/primary` · `GET …/thumbnail` · `GET /media/jobs` · `/media/jobs/{id}` · `POST /media/jobs/{id}/retry` |
| Playback authorization | `POST /playback/authorize` · `/playback/redeem` · `/playback/sessions/{id}/heartbeat` · `…/end` · `…/revoke` · `GET /playback/sessions` · `/playback/admin/sessions` · `GET /stream/{sessionId}?exp&sig` |
| Subscriptions | `GET /plans` · `GET /me/subscription` · `POST /subscriptions/checkout` · `POST /subscriptions/cancel` |
| Entitlements & support | `GET /support/users` · `/support/users/{id}?contentId=` · `POST /support/users/{id}/reconcile` |
| Playlists & watchlist | `GET /me/watchlist` · `PUT/DELETE /me/watchlist/{contentId}` · `GET/POST /me/playlists` · `GET/PATCH/DELETE /me/playlists/{id}` · `POST /me/playlists/{id}/items` · `DELETE …/items/{contentId}` |
| Watch history | `PUT /me/progress/{contentId}` · `GET /me/continue-watching` · `GET /me/history` · `DELETE /me/history/{contentId}` |
| Recommendations & analytics | `GET /me/recommendations` · `GET /me/stats` · `GET /admin/analytics` |
| Administration | `GET /admin/users` · `PATCH /admin/users/{id}` · `GET /admin/roles` · `/admin/subscriptions` · `/admin/audit-logs` · `/admin/notifications` · `/admin/system` |
| Incidents | `GET/POST /incidents` · `POST /incidents/simulate` · `GET/PATCH /incidents/{id}` · `POST …/investigate` · `…/recover` · `…/resolve` |
| Ops (no prefix) | `GET /health` · `/ready` · `/metrics` |

## Walkthrough: secure playback with curl
```bash
API=http://localhost:4000/api/v1
TOKEN=$(curl -s -X POST $API/auth/login -H 'content-type: application/json' \
  -d '{"email":"viewer01@streamsphere.test","password":"Demo@12345"}' | jq -r .data.accessToken)
CID=$(curl -s "$API/catalog?q=quiet" | jq -r '.data[0].id')
AUTH=$(curl -s -X POST $API/playback/authorize -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: curl-$(date +%s)-key" -d "{\"contentId\":\"$CID\",\"deviceFingerprint\":\"curl-device-01\"}")
PT=$(echo "$AUTH" | jq -r .data.playbackToken); SID=$(echo "$AUTH" | jq -r .data.sessionId)
URL=$(curl -s -X POST $API/playback/redeem -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d "{\"token\":\"$PT\"}" | jq -r .data.streamUrl)
curl -s -o /dev/null -w "%{http_code}\n" -H 'Range: bytes=0-1023' "$URL"   # 206
curl -s -X POST $API/playback/redeem -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d "{\"token\":\"$PT\"}" | jq .error.code   # "PLAYBACK_TOKEN_REPLAYED"
curl -s -X POST $API/playback/sessions/$SID/heartbeat -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"positionSec":42}' | jq .data.progress.positionSec
```

## FastAPI media service (internal)
Base `http://media:8000`. Every call except `/health` requires `x-internal-token`. Its own OpenAPI is at `/docs`.
| Endpoint | Purpose |
|---|---|
| `POST /v1/process` | `{job_id, source_url, mime_type, transcode}` → validation errors or metadata, base64 JPEG thumbnail and renditions (`download_path`). Idempotent per `job_id`. |
| `GET /v1/jobs/{job_id}` | status of a job seen by this instance |
| `GET /v1/outputs/{name}` | download a transcoded rendition |
| `POST /v1/recommendations` | `{user_id, history[], candidates[], limit}` → `{strategy, items[{content_id, score, reason}], profile}` |
| `POST /v1/analytics/watch-history` | completion rate, minutes, top genres, by type |
