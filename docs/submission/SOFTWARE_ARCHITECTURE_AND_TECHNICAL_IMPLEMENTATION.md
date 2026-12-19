---
title: "StreamSphere — Software Architecture & Technical Implementation"
subtitle: "Project 14 · Orion LMS assessment handbook v1.0 · Release 1.0.0"
author: "Pooja Singh"
date: "20 December 2026"
---

# 1. Executive technical overview

StreamSphere is a modular, three-service platform: a **Next.js 16** frontend, an **Express/TypeScript** core API that owns all business data in **PostgreSQL 16**, and a **FastAPI** service for media processing (FFmpeg) and recommendations. **Redis/BullMQ** runs background jobs. The design is built around one principle: *every access decision is made by the server against live state.* Playback tokens are one-time, stream URLs are signed and short-lived, and each byte-range request is re-authorized against the current subscription.

| Metric | Value |
|---|---|
| REST operations (OpenAPI 3.0.3) | 80 (68 paths) |
| Database models / tables | 26 |
| Automated tests | 73 API (run on SQLite **and** PostgreSQL) · 16 Python · 13 frontend · 6 E2E workflows |
| API statement coverage | 92.9 % |
| Production dependency vulnerabilities (npm audit, high+) | 0 |

# 2. Architecture objectives

1. **Correctness of access control:** entitlement, tier, device limits and ownership are enforced server-side and are race-safe.
2. **Clear service boundaries:** one owner per entity, a stateless processing service, no duplicated authoritative data.
3. **Failure tolerance:** retries, idempotency, dead-letter handling, graceful degradation, regression-verified incident recovery.
4. **Operability:** request IDs, structured logs, readiness checks, metrics, audit trail, backups, graceful shutdown.
5. **Zero-cost deployability** without compromising the full PostgreSQL/Redis architecture.
6. **Honesty:** sandbox integrations are visible as such at every layer.

# 3. Technology stack and justification

| Concern | Choice | Justification |
|---|---|---|
| UI | Next.js 16 App Router, React 19, TypeScript | required stack; file-based routing for ~25 screens; production build with Turbopack |
| Styling | Tailwind CSS 4 (`@theme`, `@utility`) | consistent design tokens; no component-library lock-in |
| Server state | TanStack Query 5 | caching, refetching, polling for job and incident dashboards |
| Forms | React Hook Form + Zod 4 | typed validation mirroring the server rules |
| API | Express 4 + TypeScript | mature, explicit middleware pipeline |
| Validation | Zod 4 | one schema per boundary, structured error details |
| ORM | Prisma 7 (`prisma-client` generator, driver adapters `pg` / `better-sqlite3`) | typed queries; one schema generates both the PostgreSQL and SQLite clients; no Rust query engine at runtime |
| Database | PostgreSQL 16 | relational integrity, row locks, transactional DDL |
| Jobs | BullMQ on Redis 7 | retries with exponential backoff, failed-job retention, separate worker process |
| Processing | FastAPI + Pydantic + FFmpeg/ffprobe | Python media ecosystem, typed contracts, async server |
| Logging | pino (API), JSON formatter (Python) | structured, redacted, correlated by request ID |
| Testing | Vitest, Supertest, RTL, pytest + HTTPX, Playwright | the handbook's required tools |
| Delivery | Docker, Compose, GitHub Actions, Render Blueprint | reproducible environments and free hosting |

# 4. High-level architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js pages]
    VID[HTML5 video]
  end
  UI -->|/api/* rewrite| API
  VID -->|signed URL + Range| API
  subgraph API[Express API]
    MW[Middleware pipeline]
    MODS[Domain modules]
    PORTS[Integration ports]
    QUEUE[Job dispatcher]
  end
  API --> PG[(PostgreSQL)]
  QUEUE --> RD[(Redis / BullMQ)] --> WK[Worker]
  WK --> MS[FastAPI media service]
  API -->|features| MS
  PORTS --> ST[[Storage]] & PAY[[Sandbox payments]] & CDN[[Sandbox CDN signer]] & MAIL[[Sandbox email]]
```

# 5. Component architecture

```mermaid
flowchart TB
  subgraph SRC["apps/api/src"]
    server["server.ts"] --> app["app.ts"]
    app --> http["http/ — middleware.ts, errors.ts"]
    app --> MODS
    MODS["modules/<br/>auth · catalog + studio · media · playback · stream<br/>library · subscriptions + support · entitlements<br/>recommendations · admin · incidents"]
    MODS --> integ["integrations/ — storage, signer, payments, email, mediaService, faults"]
    MODS --> jobs["jobs/ — queue.ts, processing.ts"]
    MODS --> db["db.ts — dialect isolation"]
    worker["worker.ts"] --> jobs
  end
```

Each module exports an Express `Router` (controller layer) plus service functions (`authorizePlayback`, `checkout`, `reconcileEntitlements`, `enqueueProcessing`, `recommend`). Prisma acts as the data-access layer. All database-dialect differences are isolated in `db.ts` (`lockUser`, `ci()` case-insensitive search, client selection).

# 6. Frontend architecture

- **Routing:** App Router pages under `src/app` (viewer: `/browse`, `/movies`, `/series`, `/documentaries`, `/genres/[slug]`, `/search`, `/title/[slug]`, `/watch/[slug]`, `/my-list`, `/playlists/[id]`, `/history`, `/plans`, `/account`; staff: `/studio/[id]`, `/media-ops`, `/support`, `/admin`, `/admin/incidents`).
- **Auth:** `AuthProvider` restores the session through the httpOnly refresh cookie. The access token is held **in memory only**. The `api()` client attaches it, retries once after a transparent refresh on 401, and throws typed `ApiError(code)`.
- **Same-origin proxy:** `next.config.ts` rewrites `/api/*` to the API, so the refresh cookie is first-party even when web and API live on different `*.onrender.com` hosts. Security headers are set for every route.
- **Guards:** `<Guard roles>` is a UX layer (redirect to login or an Access-denied page). Authority stays with the API.
- **Player:** an effect-driven state machine (authorize → redeem → play), heartbeats with `clientTimestamp`, automatic re-authorization on 410, and specific UI for `SUBSCRIPTION_*`, `PLAN_UPGRADE_REQUIRED` and `DEVICE_LIMIT_REACHED`.
- **States:** shared `Loading`, `Empty`, `ErrorState` (shows the API code), `Notice`, `Badge`, `Pager`, and accessible SVG-free bar charts.
- **Accessibility:** skip link, labelled controls, `aria-current`, `aria-pressed`, `role=alert/status`, keyboard focus styles, responsive layouts down to 390 px.

# 7. Backend architecture

Middleware order: `requestId → pino-http → helmet → CORS allowlist → JSON (1 MB) → cookies → metrics → rate limit → router(authenticate → requireRole → handler(validate)) → 404 → errorHandler`.

- **Response envelope:** `ok(res, data, meta)`; errors are `AppError(status, code, message, details)`. Zod, Prisma (`P2002` → 409, `P2025` → 404), Multer (`LIMIT_FILE_SIZE` → 413) and malformed JSON are mapped centrally.
- **Pagination helper:** `paging()` clamps to 100 items per page; `pageMeta()` adds totals.
- **Idempotency middleware:** stores the first response per `(key, user, route)` in `IdempotencyRecord` and replays it with `idempotent-replay: true`.
- **Audit:** `audit(req, action, entity, id, metadata)` records the actor and request ID.
- **Configuration:** a Zod schema validates `process.env` at boot and exits on invalid or short secrets.

# 8. FastAPI service architecture

| Endpoint | Behaviour |
|---|---|
| `POST /v1/process` | `validate()` (Range GET of the first 64 bytes → magic bytes, size) → `extract_metadata()` (ffprobe JSON) → `thumbnail()` (fast seek, accurate-seek fallback) → `transcode_360p()` (libx264 veryfast CRF 28, atomic rename) |
| Idempotency | `_jobs[job_id]` caches SUCCEEDED results. RUNNING → 409. Crashes clear the entry so the job can be retried. |
| `POST /v1/recommendations`, `/v1/analytics/watch-history` | pure functions over the Pydantic models sent by Express |
| Security | `x-internal-token` verified with `secrets.compare_digest`; output path confinement |
| Observability | JSON request logs with `request_id`; `/health` reports ffmpeg availability |

The service never touches the database. Express sends signed source URLs and feature vectors and persists the results.

# 9. Database architecture

26 models in six domains (identity, catalogue, media, commerce, playback, library) plus operations tables. Enum-like columns are strings validated by Zod, so the same schema generates the SQLite demo client. Referential integrity uses FKs with explicit `CASCADE`, `SET NULL` or `RESTRICT`. Business invariants are encoded as unique constraints, for example `ProcessingJob.idempotencyKey`, `PlaybackSession.tokenJti`, `Device(userId, fingerprint)` and `ViewingProgress(userId, contentId)`.

**Migrations:** `prisma/migrations/20261220000000_init/migration.sql`, generated from the Prisma DMMF with Prisma naming conventions (`scripts/gen-sql.mjs`). The SQLite bootstrap `prisma/sqlite/init.sql` comes from the same generator. CI fails if regenerated SQL differs from git, and runs `prisma migrate diff --exit-code` against a migrated database.

# 10. Detailed database ER diagram

```mermaid
erDiagram
  Role ||--o{ User : assigns
  User ||--o{ Profile : ""
  User ||--o{ RefreshToken : ""
  User ||--o{ Subscription : ""
  User ||--o{ Entitlement : ""
  User ||--o{ Payment : ""
  User ||--o{ Device : ""
  User ||--o{ PlaybackSession : ""
  User ||--o{ ViewingProgress : ""
  User ||--o{ WatchlistItem : ""
  User ||--o{ Playlist : ""
  User ||--o{ Notification : ""
  User |o--o{ AuditLog : actor
  User |o--o{ Content : createdBy
  Plan ||--o{ Subscription : ""
  Subscription ||--o{ Entitlement : ""
  Subscription |o--o{ Payment : ""
  Content ||--o{ ContentGenre : ""
  Genre ||--o{ ContentGenre : ""
  Content ||--o{ ContentMetadata : ""
  Content ||--o{ MediaAsset : ""
  MediaAsset ||--o{ Rendition : ""
  MediaAsset ||--o{ ProcessingJob : ""
  Content ||--o{ PlaybackSession : ""
  Device ||--o{ PlaybackSession : ""
  Content ||--o{ ViewingProgress : ""
  Content ||--o{ WatchlistItem : ""
  Playlist ||--o{ PlaylistItem : ""
  Content ||--o{ PlaylistItem : ""
  Incident ||--o{ IncidentEvent : ""
  Subscription {
    string status "ACTIVE|EXPIRED|CANCELED"
    datetime currentPeriodEnd "indexed"
  }
  Entitlement {
    int tier
    int maxDevices
    datetime validUntil
    datetime revokedAt
  }
  PlaybackSession {
    string tokenJti "unique"
    datetime tokenRedeemedAt "one-time claim"
    string status "ACTIVE|ENDED|REVOKED|EXPIRED"
    datetime expiresAt "heartbeat-renewed"
  }
  ProcessingJob {
    string idempotencyKey "unique"
    string status "QUEUED|RUNNING|SUCCEEDED|FAILED|DEAD"
    int attempts
  }
  IdempotencyRecord {
    string key
    string userId
    string route "unique(key,user,route)"
  }
```

| Table | Key columns / constraints | Indexes |
|---|---|---|
| Content | `slug` UK, `status`, `type`, `requiredTier`, `popularity` | `(status,type)`, `publishedAt`, `popularity` |
| Subscription | FK user, plan (RESTRICT) | `(userId,status)`, `currentPeriodEnd` |
| Entitlement | FK subscription (CASCADE) | `(userId,validUntil)` |
| PlaybackSession | `tokenJti` UK | `(userId,status)`, `(status,expiresAt)` |
| ViewingProgress | `(userId,contentId)` UK | `(userId,updatedAt)` |
| ProcessingJob | `idempotencyKey` UK | `status`, `assetId` |
| AuditLog | actor SET NULL | `(entityType,entityId)`, `createdAt` |

# 11. API architecture

Resource-oriented REST under `/api/v1`, grouped into 13 tags (Authentication, Catalog, Content metadata, Media upload & processing, Playback authorization, Subscriptions, Entitlements & support, Playlists & watchlist, Watch history, Recommendations, Analytics, Administration, Incidents). Every operation documents its roles and error responses. The spec and the Postman collection are generated from one Python source, and a Vitest contract test sends each documented operation to the app to prove it is routed. Swagger UI is served at `/api/docs`.

# 12. Authentication architecture

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant D as DB
  B->>A: POST /auth/login
  A->>D: bcrypt.compare · INSERT RefreshToken(hash, familyId)
  A-->>B: accessToken (15 min, memory) + Set-Cookie ss_refresh (httpOnly, path=/api/v1/auth)
  B->>A: POST /auth/refresh (cookie)
  A->>D: find by sha256 · if revoked → revoke family (reuse!) · if expired → 401
  A->>D: UPDATE revokedAt WHERE revokedAt IS NULL (atomic) · INSERT new token same family
  A-->>B: new access token + rotated cookie
```

Revocation triggers: logout, logout-all, password change, admin role or status change. The last three also revoke active playback sessions.

# 13. RBAC architecture

| Router | Roles (ADMIN implied) |
|---|---|
| `/studio/*` | CONTENT_EDITOR |
| `/media/*` (read) | MEDIA_OPS, CONTENT_EDITOR · (write) MEDIA_OPS |
| `/support/*`, `/playback/admin/sessions` | SUBSCRIPTION_SUPPORT |
| `/incidents/*` | MEDIA_OPS (simulate / create: ADMIN) |
| `/admin/*` | ADMIN |
| `/me/*`, `/playback/*` | any authenticated user + **ownership checks** |

Resource-level rules: playlists are owner-only; sessions can be revoked by the owner, support or an admin; drafts are visible only to staff; a playback token is bound to its user; admins cannot modify themselves.

# 14. Playback entitlement architecture

```mermaid
stateDiagram-v2
  [*] --> ACTIVE: authorize (entitled, tier ok, slots free)
  ACTIVE --> ACTIVE: heartbeat (TTL +300 s, entitlement re-checked)
  ACTIVE --> ENDED: end / replaced on same device
  ACTIVE --> REVOKED: user/support/admin revoke · entitlement lost · logout-all
  ACTIVE --> EXPIRED: TTL elapsed without heartbeat
  ENDED --> [*]
  REVOKED --> [*]
  EXPIRED --> [*]
```

Defence in depth:

| Layer | Check | Failure |
|---|---|---|
| Authorize | live entitlement · tier · device slots (row-locked) | 403 / 409 |
| Redeem | JWT `aud=playback`, owner, session active, **atomic one-time claim** | 401 / 403 / 409 replay |
| Stream (every Range request) | HMAC + expiry (timing-safe) · session active · entitlement live | 403 / 410 |
| Heartbeat | session active · entitlement live → otherwise REVOKED | 403 / 410 |

# 15. Media processing pipeline

```mermaid
flowchart LR
  IN[Upload / URL] --> VAL[Size · MIME · magic bytes] --> STO[Storage put + sha256]
  STO --> JOB[(Job QUEUED · unique key)] --> Q[BullMQ attempts=3 exp backoff]
  Q --> CLAIM{claim QUEUED/FAILED→RUNNING}
  CLAIM -->|lost| SKIP[skip duplicate]
  CLAIM --> FA[FastAPI process] --> TX[(tx: asset READY · renditions upsert · job SUCCEEDED)]
  FA -->|error| RETRY{attempts<max}
  RETRY -->|yes| FAILED --> Q
  RETRY -->|no| DEAD --> OPS[ops email · Media Ops retry]
```

Retry safety: the conditional claim (`updateMany … where status in (QUEUED, FAILED)`), rendition upserts on `(assetId,label)`, atomic file renames in FastAPI, and a cached FastAPI result per job. A job interrupted by a restart is marked FAILED on boot.

# 16. Recommendation architecture

Express is the data owner. It gathers history (genres, type, position, duration, completed, updatedAt) and candidates (genres, type, popularity, publishedAt) and calls `POST /v1/recommendations` with a 5 s timeout. FastAPI computes a recency-weighted profile (14-day half-life), scores the candidates, attaches reasons, and returns one of the strategies `personalized`, `cold-start` or `trending-fallback`. If the call fails, Express returns `fallback-trending` with `degraded: true`. Unit tests cover genre preference, recency dominance, cold start, fallback and input validation. The benchmark reports P@10 = 1.00.

# 17. Redis and background jobs

| Mode | When | Behaviour |
|---|---|---|
| BullMQ | `REDIS_URL` set (Compose) | `Queue.add('process', {jobId}, {attempts, backoff: exponential 1 s, removeOnComplete/Fail})`; separate `worker.ts` process with concurrency 2 and graceful `worker.close()` |
| In-process | no Redis (Render Free) | the same `processJob` with an identical attempt/backoff schedule via timers |

The database row is the source of truth for job state in both modes, so the UI, retries and incident diagnostics behave identically.

# 18. Storage and CDN abstraction

- `StorageAdapter` interface: `put`, `stream(range)`, `stat`, `exists`, `absolutePath`, `health`. `LocalStorageAdapter` confines keys to the root (path-traversal guard) and honours the storage-outage fault.
- `cdn.sign(path, ttl)` / `cdn.verify(path, exp, sig)`: HMAC-SHA256 query signatures (CloudFront-style). Also used for internal service-to-service storage URLs.
- Stream origin: local files with full `Range`/`206`/`416` support; public sample sources are **proxied** with Range pass-through so authorization stays per request.
- Production path: S3/R2/GCS adapter plus edge token validation at a real CDN, behind the same interfaces.

# 19. Subscription/payment sandbox

`paymentProvider.charge({amountCents, currency, token, idempotencyKey})` returns `SUCCEEDED` or `DECLINED` with a signed provider reference, or throws `PaymentProviderError` for `tok_sandbox_error`. Checkout charges first (no DB lock held during network I/O), then commits Subscription + Payment + Entitlement atomically and revokes any previous plan. The `Idempotency-Key` prevents double charges on retries. The adapter is named "sandbox-payments (simulated, no real charges)" in `/admin/system`. A real provider would add webhook signature verification.

# 20. Docker architecture

| Image | Base | Notes |
|---|---|---|
| `apps/api/Dockerfile` | node:22-bookworm-slim, multi-stage | `npm ci` for the workspace, Prisma generate, `tsc`; runtime as `node` with `tini`; entrypoint runs `prisma migrate deploy` (PostgreSQL) or `demo-prepare` (SQLite); HEALTHCHECK `/health` |
| `apps/web/Dockerfile` | node:22-bookworm-slim, multi-stage | Next.js `output: standalone`; `API_ORIGIN` build arg; non-root |
| `services/media/Dockerfile` | python:3.12-slim + ffmpeg | uid 10001, uvicorn graceful shutdown |

`docker-compose.yml` runs postgres, redis, media, api, worker and web with health checks, `depends_on: service_healthy`, CPU and memory limits (media 1.5 CPU / 1 GB for FFmpeg), named volumes, required-secret interpolation (`${VAR:?}`) and stop grace periods.

# 21. CI/CD pipeline

```mermaid
flowchart LR
  PR[push / PR] --> W[web: lint · tsc · unit · build]
  PR --> A[api: prisma generate · SQL regen check · migrate deploy + drift · typecheck · tests SQLite+coverage · tests PostgreSQL]
  PR --> M[media: pytest + coverage · benchmark]
  PR --> S[security: gitleaks · npm audit · pip-audit · Trivy · CodeQL]
  W & A & M --> E[e2e: full stack + Playwright]
  W & A & M --> D[docker: compose config · build 3 images]
  E & D --> MAIN{main green?}
  MAIN --> DEP[Deploy workflow: Render hooks · smoke test /health]
```

Secrets are never written in workflows. Deploy hooks are environment secrets, and the deploy job no-ops with a notice when they are missing. Dependabot keeps npm, pip, Actions and Docker updated.

# 22. Deployment architecture

```mermaid
flowchart TB
  U[User] -->|HTTPS| WEB[Render Free: streamsphere-web<br/>Next.js, /api proxy]
  WEB -->|HTTPS| API[Render Free: streamsphere-api<br/>Express · SQLite demo · in-process jobs · local storage]
  U -->|HTTPS signed stream URL| API
  API -->|HTTPS + x-internal-token| MED[Render Free: streamsphere-media<br/>Docker FastAPI + FFmpeg]
  API -->|proxied Range| SAMPLE[(Public sample videos)]
```

Verified platform limits (Render docs, December 2026): Free web services spin down after 15 idle minutes (about 1 minute to wake), have an ephemeral filesystem and no persistent disks, and share 750 instance-hours per workspace per month. Free Render Postgres expires after 30 days and is therefore not used. Demo mode recreates the schema (`demo-prepare.mjs`) and reseeds (`ensureSeeded()`) on every boot. SQLite is selected **only** by an explicit `file:` URL, and Compose/local always use PostgreSQL.

# 23. Security implementation

| Threat | Control |
|---|---|
| Credential theft | bcrypt, generic login errors, rate limiting (configurable `AUTH_RATE_LIMIT`) |
| Token theft / replay | 15-min access JWT in memory, rotating hashed refresh tokens with family revocation, one-time playback tokens |
| Link sharing | short-lived signed URLs **plus** per-request session and entitlement validation |
| Account sharing | per-plan device limits with row locks; same-device replacement |
| Privilege escalation | backend RBAC, ownership checks, admin self-protection, audit log |
| Injection / XSS | Zod, Prisma parameters, URL scheme allowlist, React escaping, helmet CSP, frame denial |
| Malicious uploads | size limit, MIME whitelist, magic-byte sniffing, ffprobe validation, storage confinement |
| Secret leakage | env-only secrets validated at boot, `.env` ignored, gitleaks + Trivy in CI, log redaction |
| Supply chain | npm audit clean, pip-audit, CodeQL, Dependabot, pinned major versions, `effect` override |

# 24. Testing strategy

Tests use **real infrastructure where it matters** (a real database with constraints, locks and transactions; real FFmpeg against an HTTP fixture server) and spies only at external boundaries. The API suite runs unchanged on SQLite and PostgreSQL, which also demonstrates that business rules are preserved across database modes.

| Required scenario | Evidence |
|---|---|
| Expired subscription | 403 at authorize; previously issued URL fails after cancel; E2E |
| Token replay | 409 + audit; cross-user redeem 403 |
| Concurrent devices | 3 parallel authorizations on Basic → exactly one 201 |
| Failed upload | 422 magic bytes, 415 MIME, 400 missing, 503 storage |
| Duplicate job | duplicate enqueue, duplicate delivery (one call to FastAPI), FastAPI cache |
| Progress sync | heartbeat + resume, stale write ignored, completion cap |
| Unauthorized access | 401 matrix, 12-row role matrix, ownership |
| Invalid requests | Zod errors, malformed JSON, SQL-like text, `javascript:` URL |
| Expired refresh | 401 `REFRESH_TOKEN_EXPIRED`, reuse detection |
| Failed integrations | recommendation fallback, analytics 503, payment 402/502, processor DEAD → retry |

Results: API 73/73 on both databases (92.9 % statements, 78.6 % branches), Python 16/16 (92 %), web 13/13, E2E 6/6, benchmark PASS.

# 25. Observability

- **Correlation:** `x-request-id` is generated or accepted, logged by pino-http, returned in errors and stored in audit rows. The media service logs its own request IDs.
- **Health:** `/health` (liveness), `/ready` (database, Redis, storage, media service, CDN p95 → `ok/degraded/down`, HTTP 503 when critical components fail).
- **Metrics:** `/metrics` exposes `streamsphere_http_requests_total`, responses by status class and average duration. Stream latency p50/p95/max feeds incident diagnostics.
- **Business telemetry:** the admin dashboard, job status counts and session end-reason distribution.
- **Audit and notifications:** the audit log UI and the sandbox outbox.

# 26. Failure handling

| Failure | Handling |
|---|---|
| Media service down | recommendations degrade to trending; analytics return 503 with a safe error; jobs retry with backoff and then dead-letter |
| Storage outage | 503 `STORAGE_UNAVAILABLE`, readiness `down`, incident playbook |
| Payment provider outage | 502, nothing charged or persisted; the client may retry with the same key |
| Duplicate requests | idempotency records, unique job keys, atomic claims |
| Concurrency | row lock for device limits; conditional updates for tokens and jobs |
| Process restart | graceful drain; interrupted jobs flagged FAILED; demo DB reseeded |
| Bad input | Zod 400 with details; upload 413/415/422 |
| Unexpected errors | logged with request ID; generic 500 without internals |

# 27. Incident simulation

Five playbooks (`modules/incidents.ts`) each implement `simulate → diagnose → recover → regression`:

| Incident | Injected fault | Diagnosis | Recovery | Regression check |
|---|---|---|---|---|
| Failed transcoding | transcoder fault + probe job | failed/DEAD jobs, last errors | clear fault, retry probe | fault cleared ∧ probe SUCCEEDED |
| Playback interruption | active sessions forced past expiry | zombie sessions, end reasons | expire zombies (client re-authorizes) | no ACTIVE past expiry |
| Entitlement mismatch | lapsed-but-active sub + revoked entitlement | drift probe (3 counts) | `reconcileEntitlements()` tx | drift = 0 |
| High CDN/API latency | +1500 ms origin delay | synthetic probe + rolling p95 | clear fault, reset samples | probe p95 < 500 ms |
| Storage outage | storage adapter unavailable | health + write/read round trip | restore storage | round trip succeeds |

Resolve is rejected with `409 REGRESSION_CHECK_FAILED` until the check passes. Every step creates an `IncidentEvent` and a structured log line. All five lifecycles run in CI.

# 28. Performance and scalability considerations

- Catalogue queries hit composite indexes. Home rows are fetched in parallel. List endpoints are paginated with a hard cap.
- The device-limit lock is per user (no global contention). Token and job claims are lock-free conditional updates.
- The stream origin uses Node streams with Range support, so memory stays flat regardless of file size. A production deployment would offload delivery to a CDN with edge token validation.
- Heavy work (FFmpeg) is isolated in its own container with CPU and memory limits, processed asynchronously and horizontally scalable (more workers or media replicas). `MAX_TRANSCODE_SEC` bounds CPU on free instances.
- The API is stateless apart from fault switches and latency samples, so it scales horizontally behind a load balancer once faults move to Redis.
- Measured locally: metadata + thumbnail for a 5 s clip ≈ 110 ms; 10 s 720p with 360p transcode ≈ 1.0 s; recommendations over 500 candidates ≈ 5 ms; the full API suite (73 tests with reseeding) ≈ 20 s.

# 29. Architectural trade-offs

| Decision | Benefit | Cost / mitigation |
|---|---|---|
| String enums | one schema for PostgreSQL and SQLite | DB-level enum checks replaced by Zod validation at every write |
| Generated init migration | offline, deterministic SQL for both dialects | CI drift check against Prisma's own diff |
| Proxy samples through the API | per-request entitlement enforcement | bandwidth on the API; CDN edge tokens in production |
| In-process runner without Redis | zero-cost hosting | no cross-instance queue; boot-time recovery of interrupted jobs |
| In-memory fault switches | safe, simple drills | per-instance only; documented |
| Immediate cancellation | simple, strict access semantics | no "cancel at period end"; a possible future option |
| Prisma as repository layer | less boilerplate, typed queries | services contain query code; kept small and tested |

# 30. Limitations and future improvements

**Current limitations:** sandbox payments, CDN, storage and email; ephemeral demo hosting; a single 360p rendition without HLS/DASH or DRM; per-instance fault injection; access tokens remain valid for up to 15 minutes after logout (streams are cut immediately); Docker images, Prisma's migrate engine and GitHub Actions could not execute in the authoring sandbox (configured, and run in CI).

**Roadmap:** real payment provider with webhooks and cancel-at-period-end; S3/R2 storage with presigned uploads; HLS ladder packaging and CDN edge authorization (signed cookies); Widevine/FairPlay DRM; Redis-backed fault and rate-limit state; OpenTelemetry tracing across web, API and media; collaborative-filtering recommendations trained offline; profile-level parental controls enforced at playback; multi-region read replicas.
