# Architecture

## 1. System context

```mermaid
flowchart TB
  subgraph Client
    V[Viewer browser]:::c
    S[Staff browser<br/>editor · media ops · support · admin]:::c
  end
  subgraph Web["apps/web — Next.js 16"]
    UI[App Router pages<br/>TanStack Query, RHF+Zod]
    RW[/api/* rewrite proxy/]
  end
  subgraph Core["apps/api — Express (system of record owner)"]
    MW[requestId → pino → helmet → CORS → rate limit → auth/RBAC → zod]
    MOD[Modules: auth · catalog/studio · media · playback · stream · library · subscriptions/support · recommendations · admin · incidents]
    INT[Integration ports: storage · CDN signer · payments · email · media client]
    Q[Job dispatch: BullMQ or in-process]
  end
  subgraph Proc["services/media — FastAPI"]
    PR[/v1/process: validate → ffprobe → thumbnail → 360p transcode/]
    RC[/v1/recommendations · /v1/analytics/]
  end
  DB[(PostgreSQL 16)]
  RD[(Redis 7)]
  WK[Worker process]
  FS[[Local storage volume]]
  V & S --> UI --> RW --> MW --> MOD
  V -. signed stream URL .-> MOD
  MOD --> DB
  MOD --> INT --> FS
  MOD --> Q --> RD --> WK --> PR
  WK --> DB
  MOD --> RC
  classDef c fill:#222,stroke:#e50914,color:#fff
```

### Service ownership
| Entity group | Owner | Notes |
|---|---|---|
| Users, roles, profiles, refresh tokens | Express | bcrypt hashes, hashed refresh tokens |
| Catalogue (content, genres, metadata) | Express | editor workflows, publish preconditions |
| Media assets, renditions, processing jobs | Express | FastAPI returns results; the worker persists them |
| Plans, subscriptions, payments, entitlements | Express | sandbox payment adapter, all-or-nothing transaction |
| Devices, playback sessions, progress | Express | live entitlement checks, device limits |
| Recommendations and watch analytics | Computed by FastAPI from features Express sends | no duplicated authoritative data |
| Incidents and audit logs | Express | fault injection is per process |

## 2. Request lifecycle and conventions
- Every request gets an `x-request-id` (accepted from the client when well formed). It appears in pino logs, error bodies and audit logs.
- Responses: `{ success: true, data, meta? }` or `{ success: false, error: { code, message, details? }, requestId }`. Stack traces never leave the process.
- Validation: Zod at every trust boundary (body, query, params). Errors map to `VALIDATION_ERROR`.
- Versioning: all business routes live under `/api/v1`.
- Pagination: `page`/`pageSize` (max 100) with `meta.total` and `meta.totalPages`. Filtering and sorting through whitelisted query parameters.
- Idempotency: the `Idempotency-Key` header on `POST /playback/authorize`, `POST /subscriptions/checkout` and `POST /media/assets/:id/process` stores the first response per `(key, user, route)` and replays it.

## 3. Playback authorization (the security core)

```mermaid
sequenceDiagram
  autonumber
  participant P as Player (browser)
  participant A as Express API
  participant D as PostgreSQL
  P->>A: POST /playback/authorize {contentId, deviceFingerprint} + Idempotency-Key
  A->>D: BEGIN · SELECT user FOR UPDATE (serialises this account)
  A->>D: live entitlement? (sub ACTIVE ∧ period not ended ∧ not revoked) · tier ≥ content.requiredTier
  A->>D: expire stale sessions · replace same-device session · count ACTIVE vs plan.maxDevices
  A->>D: INSERT PlaybackSession(jti) · COMMIT
  A-->>P: 201 {sessionId, playbackToken (JWT aud=playback, 120 s), resumePositionSec}
  P->>A: POST /playback/redeem {token}
  A->>D: UPDATE session SET tokenRedeemedAt WHERE tokenRedeemedAt IS NULL (atomic claim)
  A-->>P: {streamUrl = /api/v1/stream/:sid?exp&sig (HMAC, 10 min)}
  loop every <video> Range request
    P->>A: GET /api/v1/stream/:sid?exp&sig
    A->>A: verify HMAC + expiry (timing-safe)
    A->>D: session ACTIVE ∧ not expired ∧ entitlement still live
    A-->>P: 206 Partial Content (local file or proxied sample)
  end
  loop every 15 s while playing
    P->>A: POST /sessions/:id/heartbeat {positionSec, clientTimestamp}
    A->>D: re-check entitlement · extend TTL · upsert progress (last-write-wins by client time)
  end
```

Why a previously issued URL cannot bypass a cancellation: the signature only proves that StreamSphere issued the URL. Authorization is re-evaluated against the database on **every** byte-range request, and a lost entitlement flips the session to `REVOKED` (`apps/api/src/modules/playback.ts → assertSessionPlayable`).

## 4. Media processing pipeline

```mermaid
flowchart LR
  U[Upload or https URL] --> V{Validate<br/>size · MIME whitelist · magic bytes}
  V -- invalid --> X[415 / 422 / 413]
  V -- ok --> ST[Store via storage adapter<br/>sha256 checksum]
  ST --> J[(ProcessingJob QUEUED<br/>idempotencyKey = pipeline:asset:checksum)]
  J --> D[dispatch: BullMQ attempts=3, exponential backoff<br/>or in-process runner]
  D --> C{atomic claim<br/>QUEUED/FAILED → RUNNING}
  C -- already claimed --> SK[skipped: duplicate delivery]
  C --> F[FastAPI /v1/process<br/>signed internal source URL]
  F --> R[metadata · JPEG thumbnail · 360p rendition]
  R --> T[(Transaction: asset READY + renditions + job SUCCEEDED)]
  F -- error --> E{attempts < max?}
  E -- yes --> FL[FAILED → retried with backoff]
  E -- no --> DL[DEAD (dead-letter) + ops email]
  DL --> RT[Media Ops: POST /media/jobs/:id/retry<br/>attempts reset, audited]
  RT --> D
```

FastAPI caches results by `job_id`, so a retried request for a finished job replays the cached result. A crash removes the entry so the job can be retried cleanly. Transcoded output is written to a `.part` file and renamed atomically.

## 5. Recommendations
1. Express builds features: the user's progress rows (genres, type, completion, recency) and all published candidates (genres, popularity, publish date).
2. FastAPI builds a profile in which each title's engagement (completion ratio, plus 0.5 if finished) is weighted by recency with a 14-day half-life. It then scores each candidate: `0.65·genre affinity + 0.15·type affinity + 0.2·normalised popularity`.
3. Strategies: `personalized` and `cold-start` (no history: popularity + freshness). `trending-fallback` applies when no candidate shares a genre. Short lists are topped up with trending titles.
4. If the service is unreachable, Express degrades to `fallback-trending` (`degraded: true`), so the home page still renders.

## 6. Deployment topologies

```mermaid
flowchart TB
  subgraph Compose["Docker Compose (full)"]
    w1[web :3000] --> a1[api :4000]
    a1 --> pg[(postgres)]
    a1 --> rd[(redis)] --> wk[worker]
    wk & a1 --> md[media + FFmpeg]
    a1 & wk --- vol[(mediastore volume)]
  end
  subgraph Render["Render Free (zero cost)"]
    w2[streamsphere-web<br/>Node] -->|/api proxy| a2[streamsphere-api<br/>Node · SQLite demo · in-process jobs]
    a2 -->|HTTPS + service token| m2[streamsphere-media<br/>Docker + FFmpeg]
  end
```

## 7. Key trade-offs
| Decision | Why | Cost |
|---|---|---|
| Prisma 7 with driver adapters (`pg`, `better-sqlite3`) | one schema generates both clients, no Rust query engine at runtime | migrations for SQLite are generated SQL rather than `prisma migrate` |
| String columns instead of DB enums | the same schema works on SQLite; values validated by Zod | the DB does not reject invalid enum values on its own |
| Proxying sample media through the API | per-request entitlement enforcement | API bandwidth; a real CDN would validate tokens at the edge |
| In-process job runner when Redis is absent | zero-cost hosting without a Redis add-on | jobs are lost if the instance dies mid-run (recovered on boot as FAILED) |
| Fault injection in memory | simple, safe, admin-only | per-instance only |
| Services/routes without a separate repository layer | Prisma already is the data-access layer; fewer indirections | business logic and queries live side by side in service modules |
