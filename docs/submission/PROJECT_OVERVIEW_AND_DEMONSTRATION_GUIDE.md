---
title: "StreamSphere — Project Overview & Demonstration Guide"
subtitle: "Video Content, Playback Entitlements & Subscription Platform · Project 14 · Orion LMS assessment handbook v1.0"
author: "Pooja Singh"
date: "20 December 2026 · Release 1.0.0"
---

# 1. Project introduction

StreamSphere is a working OTT (over-the-top) streaming platform. Editors publish a catalogue of movies, series and documentaries. Media operators upload and process video files. Viewers subscribe through a sandbox checkout and watch content through short-lived, signed playback URLs that the backend re-authorizes on every request. Support staff explain why someone can or cannot watch. Administrators monitor the business, manage users and run simulated incident drills.

The project covers all 15 mandatory assessments of the StreamSphere handbook. The system has four deployable parts:

| Part | Technology | Responsibility |
|---|---|---|
| Web app (`apps/web`) | Next.js 16, React 19, TypeScript, Tailwind CSS 4, TanStack Query, React Hook Form + Zod | All viewer and staff interfaces |
| Core API (`apps/api`) | Node.js 22, Express, TypeScript, Prisma 7, Zod, pino | Business rules, security, data ownership |
| Media service (`services/media`) | Python, FastAPI, Pydantic, FFmpeg/ffprobe | Validation, metadata, thumbnails, transcoding, recommendations, watch analytics |
| Data and jobs | PostgreSQL 16, Redis 7 + BullMQ | System of record, background processing |

> **What is real and what is simulated.** Authentication, authorization, entitlement checks, sessions, device limits, uploads, FFmpeg processing, recommendations, analytics and incident recovery are real, executing code. **Payments, CDN delivery, object storage and email are sandbox adapters**: no money moves, no CDN is used, no email is sent, and the UI and API label them as such. All people and titles are fictional. Playback uses public open-movie sample clips.

# 2. Business problem

A streaming business must make sure that **only paying customers watch protected content**, on a **limited number of devices**, at the **quality and catalogue tier they paid for**, and that access stops **the moment a subscription ends**, including for links that were issued earlier. At the same time it has to run an efficient content pipeline (ingest, validate, process, publish), keep viewers engaged with relevant recommendations, give support staff the tools to resolve "why can't I watch?" tickets, and recover quickly from operational incidents.

Typical failure modes StreamSphere is designed against:

- Expired or canceled subscribers continuing to stream through cached URLs.
- Account sharing beyond the purchased number of screens.
- Replayed or stolen playback tokens.
- Duplicate or stuck media-processing jobs.
- Billing and access getting out of sync.
- A single dependency outage (recommendations, storage, payments) taking the whole product down.

# 3. Project objectives

1. Deliver a polished, responsive streaming UI for every handbook role.
2. Enforce every business rule **on the server**: entitlement, plan tier, device limits, ownership and role permissions.
3. Model the domain relationally with constraints, indexes, transactions and versioned migrations.
4. Run media processing and recommendations in a bounded FastAPI service with retry-safe, idempotent jobs.
5. Integrate external capabilities through adapters with clearly labelled sandbox implementations.
6. Prove correctness with unit, API, integration, contract, end-to-end and failure-path tests.
7. Containerise the system, automate CI/CD, and document a deployment that costs nothing and needs no payment details.
8. Simulate, diagnose and recover from realistic production incidents.

# 4. Platform overview

![Landing page](../screenshots/01-landing.png)

![Viewer home with continue watching and personalised rows](../screenshots/03-home.png)

The viewer experience follows a dark, cinematic design: a large featured hero, horizontally scrolling rows, generated poster artwork and clear loading, empty, error and success states on every page. Staff areas share the design system and add dense operational tables and dashboards.

# 5. User roles

| Role | Demo account | Can do | Cannot do |
|---|---|---|---|
| Viewer | `viewer01…12@streamsphere.test` | browse, search, watch (if entitled), watchlist, playlists, history, subscribe, manage devices and profile | any staff area |
| Content editor | `editor@streamsphere.test` | create and edit titles, metadata, genres, thumbnails, publish and unpublish | user management, media uploads, support data |
| Media operations | `mediaops@streamsphere.test` | upload, register sources, monitor and retry jobs, investigate and recover incidents | simulate incidents, admin |
| Subscription support | `support@streamsphere.test` | look up subscribers, inspect entitlements, troubleshoot playback, reconcile, revoke sessions | studio, admin |
| Administrator | `admin@streamsphere.test` | everything, plus analytics, users and roles, audit log, system health, incident simulation | change own role or status |

RBAC is enforced by the API (`requireRole`). The frontend hides links and shows an "Access denied" page, but this is only a convenience: a 12-row role-matrix test proves the backend decision.

# 6. Functional modules

| Module | Purpose | Main screens |
|---|---|---|
| Catalog | discovery, search, filters, genres, details | Home, Movies, Series, Documentaries, Genres, Search, Details |
| Metadata | editor workflow and content lifecycle | Studio list, Studio editor |
| Media assets and upload | validated ingest (file or https URL), storage, primary asset | Media Ops → Submit media, Media assets |
| Transcoding jobs and thumbnails | FFmpeg processing, retries, dead-letter, recovery | Media Ops → Processing jobs |
| Playback sessions | authorization, one-time tokens, signed URLs, heartbeats, revocation | Player, Account → Devices |
| Watch progress | resume, continue watching, history, analytics | Home row, History |
| Playlists and watchlist | personal collections | My List, Playlists |
| Subscriptions | plans, sandbox checkout, cancel, history | Plans, Account |
| Entitlements | live access decisions, reconciliation | Support |
| Analytics | KPIs, plays per day, top titles, plan mix, catalogue | Admin dashboard, History stats |
| Recommendations | personalised rows with fallbacks | Home "Recommended for you" |
| Operations | audit log, sandbox outbox, system health, incidents | Admin, Incident Center |

# 7. Complete feature descriptions

## 7.1 Viewer features
- **Home:** featured hero, Continue Watching (with progress bars), Recommended for you (FastAPI), Trending, Featured, Recently Added, and one row per genre.
- **Category pages:** Movies, Series and Documentaries with genre filter, sort (popular, newest, year, A–Z) and pagination.
- **Search:** case-insensitive title and synopsis search combined with type, genre and sort filters.
- **Details:** synopsis, metadata (director, cast, studio, language), plan badge, play or resume, add to My List, add to playlist, "More like this".
- **Player:** authorize → redeem → signed stream, resume from saved position, heartbeat every 15 s and on pause, graceful errors (subscription needed, plan upgrade, device limit) with next-step buttons, automatic re-authorization when a session expires.
- **My List, Playlists, History:** add, remove, rename, delete; history with completion state and personal stats (watch minutes, completion rate, top genre).
- **Plans and checkout:** plan comparison, sandbox payment simulator (approve, decline, provider outage), idempotent submit.
- **Account:** profile (name, maturity limit, language), subscription and entitlement summary, sandbox payment history, devices and sessions with "Stop stream", password change, sign out everywhere.

![Title details](../screenshots/08-title-details.png)

![Player with resume and signed stream](../screenshots/09-player.png)

## 7.2 Staff features
- **Studio:** status filters, search, publish and unpublish from the list, genre management, a full editor with genre checkboxes, dynamic metadata fields, poster preview, plan tier, featured flag, and generated thumbnails that can become the backdrop.
- **Media Ops:** job status counters (dead-letter included), file upload with client and server validation, remote sample registration, job table with engine and metadata details, Retry for FAILED/DEAD jobs, an asset table with thumbnails, and Reprocess or Simulate failure.
- **Support:** subscriber search, a playback-access verdict with each check explained, an optional per-title check, subscription and entitlement history, sandbox payments, recent sessions with Revoke, and Reconcile entitlements.
- **Admin:** KPIs (users, active and expired subscriptions, sandbox MRR and revenue, plays, open incidents), charts, users and roles (role change and suspend, which revoke the user's sessions), subscriptions, audit log, sandbox email outbox, and system health with the integration inventory.
- **Incident Center:** five simulation buttons, incident list, diagnostics, structured log timeline, investigate, recover, and resolve guarded by a regression check.

![Content studio](../screenshots/16-studio.png)

![Media operations — processing jobs](../screenshots/18-media-ops-jobs.png)

# 8. Major user workflows

All nine required workflows run through the real application:

| ID | Workflow | How to demonstrate | Automated proof |
|---|---|---|---|
| A | Register → login → browse → details → play → entitlement check → session → playback → progress sync | Register, subscribe (B), open any title, Play | E2E "Workflow A/F", `playback.test.ts` |
| B | Plans → select → sandbox checkout → payment simulation → subscription → entitlement | `/plans`, choose Standard, Approve | E2E "Workflow B", `subscriptions.test.ts` |
| C | Editor creates content → metadata → publish → visible in catalogue | Studio → New title → Save → Publish → search for it | `catalog.test.ts` publishing workflow |
| D | Media operator submits media → validation → job → metadata/thumbnail → status | Media Ops → Upload → watch the job turn SUCCEEDED | `media.test.ts`, E2E global setup |
| E | Playlist create → add → remove → view | Playlists → Create → details → Add to playlist | E2E "Workflow E", `catalog.test.ts` |
| F | Watch → save progress → return → continue watching | Play, pause, leave, reopen ("Resuming from …") | E2E "Workflow A/F", progress tests |
| G | Admin views analytics → users → subscriptions → system health | Admin tabs | `catalog.test.ts` analytics, screenshots |
| H | Media operator inspects failed job → retry → verify recovery | Media Ops → DEAD job "Neon Horizon" → Retry → SUCCEEDED | `media.test.ts` DEAD → retry |
| I | Admin simulates incident → logs → root cause → resolve → regression test | Incident Center → Entitlement mismatch → Investigate → Recover → Resolve | E2E "Workflow I", `incidents.test.ts` |

```mermaid
flowchart LR
  R[Register / Login] --> P{Active entitlement?}
  P -- no --> PL[Plans → sandbox checkout] --> E[Subscription + entitlement created]
  E --> P
  P -- yes --> B[Browse / Search] --> D[Details] --> A[Authorize playback]
  A -->|device limit / tier / expired| X[Clear error + next step]
  A --> T[Redeem one-time token] --> S[Signed stream URL] --> V[Video plays]
  V --> H[Heartbeat: renew session + save progress] --> C[Continue watching]
```

# 9. Demo accounts

**All credentials are synthetic and for development/demo only.** Password for every account: `Demo@12345`. The login page offers one-click buttons that fill these in.

| Account | Scenario it demonstrates |
|---|---|
| `viewer01@streamsphere.test` | Premium, 4 devices, all titles, rich history: personalised recommendations |
| `viewer02`, `viewer05`, `viewer07` | Standard (tier 2, 2 devices): Premium titles show `PLAN_UPGRADE_REQUIRED` |
| `viewer03`, `viewer06` | Basic (tier 1, 1 device): open two devices to see `DEVICE_LIMIT_REACHED` |
| `viewer04`, `viewer08` | further active Premium/Standard viewers |
| `viewer09`, `viewer10` | **expired** subscriptions: playback is blocked by the backend |
| `viewer11` | canceled subscription |
| `viewer12` | never subscribed, no history: cold-start recommendations, checkout demo |
| `editor@`, `mediaops@`, `support@`, `admin@streamsphere.test` | staff roles |

Sandbox payment tokens: `tok_sandbox_success`, `tok_sandbox_decline` (HTTP 402), `tok_sandbox_error` (simulated provider outage, HTTP 502).

# 10. Demo dataset

A deterministic seed (`apps/api/prisma/seed.ts`, same output on every run) ensures that no screen opens empty:

| Data | Volume |
|---|---|
| Titles | 32 movies, 10 series, 5 documentaries (all published) + 1 draft |
| Genres | 10 (Action, Drama, Comedy, Sci-Fi, Thriller, Romance, Animation, Crime, Adventure, Nature) |
| Metadata | director, cast, studio, language and a sample-media notice for every title |
| Posters | 96 generated images (poster + backdrop per title), produced offline |
| Media | one READY asset per title pointing at a public sample clip, with 2 reference renditions and a SUCCEEDED job; plus 1 FAILED and 1 DEAD job for recovery demos |
| Plans | Basic $7.99 (1 screen, 720p), Standard $12.99 (2, 1080p), Premium $19.99 (4, 4K) |
| Users | 12 viewers + 4 staff |
| Subscriptions | 8 active, 2 expired, 1 canceled, 1 none; entitlements and sandbox payments to match |
| Behaviour | 3–8 progress rows per viewer favouring two genres, watchlists, 6 playlists, ~110 historical sessions over 14 days |
| Operations | 2 incidents (1 resolved with timeline, 1 investigating), audit entries, a sandbox notification |

# 11. Subscription and entitlement workflow

```mermaid
sequenceDiagram
  participant V as Viewer
  participant W as Web
  participant A as API
  participant P as Sandbox payment adapter
  participant D as PostgreSQL
  V->>W: Choose plan + test token
  W->>A: POST /subscriptions/checkout (Idempotency-Key)
  A->>P: charge(amount, token, key)
  alt declined
    A->>D: Payment DECLINED
    A-->>W: 402 PAYMENT_DECLINED
  else provider outage
    A-->>W: 502 PAYMENT_PROVIDER_UNAVAILABLE (not charged)
  else approved
    A->>D: BEGIN · cancel old sub · revoke old entitlements · create Subscription + Payment + Entitlement · COMMIT
    A-->>W: 201 (receipt also in sandbox outbox)
  end
```

An entitlement is valid only while the subscription is `ACTIVE`, its period has not ended, and the entitlement is not revoked. This is computed **live** on every playback decision rather than cached in tokens. Cancellation revokes entitlements and active streams immediately. Support can run *reconcile* to repair drift between billing and access.

# 12. Playback workflow

1. **Authorize** (`POST /playback/authorize`): the content must be published, the user must have a live entitlement, the plan tier must cover the title, and the number of active sessions must be below the plan's device limit. The request runs in a transaction with a row lock on the user, so simultaneous requests cannot exceed the limit. Restarting on the same device replaces that device's session.
2. **Redeem** (`POST /playback/redeem`): the one-time playback token (120 s) is exchanged for a signed stream URL (HMAC, 10 min). A second use returns `409 PLAYBACK_TOKEN_REPLAYED` and is audited.
3. **Stream** (`GET /api/v1/stream/:sid?exp&sig`): each Range request re-checks the signature, the session and the current entitlement. A URL issued before a cancellation stops working.
4. **Heartbeat** (every 15 s and on pause): renews the session, re-checks entitlement and saves progress. Last write wins on the client timestamp, so an old tab cannot rewind progress.
5. **End or revoke:** the session ends with the final position saved. Viewers can stop streams on other devices. Support and admins can revoke any session.

![Expired subscriber blocked by the backend](../screenshots/15-expired-subscription-blocked.png)

# 13. Media-processing workflow

1. Upload (multipart) or https URL registration. The server checks size, the MIME whitelist and the container signature (magic bytes), so a renamed text file is rejected with `422 MEDIA_INVALID`.
2. The file is stored through the storage adapter (SHA-256 checksum). An identical re-upload reuses the existing asset and job (idempotency).
3. A `ProcessingJob` is created with a unique idempotency key and dispatched to BullMQ (3 attempts, exponential backoff), or to the in-process runner when Redis is absent.
4. The worker atomically claims the job, so a duplicate delivery is skipped, and calls FastAPI with a short-lived signed URL.
5. FastAPI validates the file, extracts metadata with ffprobe, generates a JPEG thumbnail (falling back to accurate seek for non-seekable sources) and transcodes a 360p H.264 rendition.
6. Results are committed in one transaction. Failures move the job to FAILED (retried automatically) and finally DEAD (dead-letter plus an ops notification). Media Ops can then retry it.

Benchmark (`services/media/benchmarks/RESULTS.md`): H.264 360p, H.264 720p (with transcode) and VP9 WebM inputs all match ground truth for duration (±0.1 s), resolution and codec. A corrupt file is rejected, and a duplicate job replays from cache in about 3 ms instead of about 110 ms.

# 14. Recommendation functionality

Recommendations come from real backend logic in FastAPI, not from static arrays:

- **Profile:** for each watched title, engagement = completion ratio (+0.5 if finished), weighted by recency with a 14-day half-life, accumulated per genre and per content type.
- **Ranking:** `0.65 × genre affinity + 0.15 × type affinity + 0.2 × popularity`, excluding titles already finished or in progress. Each item carries a reason, for example "Because you watch Sci-Fi".
- **Cold start:** users with no history get popularity plus freshness ("Popular picks to get you started").
- **Trending fallback:** used when nothing matches the profile, and to top up short lists.
- **Resilience:** if the service is down, the API serves trending titles with `degraded: true` and the home page keeps working (tested).
- **Benchmark:** precision@10 = 1.00 for synthetic single-genre users over 500 candidates, about 5 ms per request.

# 15. Analytics functionality

- **Admin dashboard:** users, active and expired subscriptions, sandbox MRR and revenue, plays in the last 14 days, open incidents, a plays-per-day chart, top titles, active subscriptions by plan, catalogue by genre, and job status counts.
- **Viewer analytics (FastAPI):** total watch minutes, titles started and completed, completion rate, average progress, top genres, breakdown by type.
- **Operational metrics:** `/metrics` (request counts by status class, average latency), stream latency p50/p95, job and session status distributions.

![Admin dashboard](../screenshots/21-admin-dashboard.png)

# 16. Security features

Password hashing (bcrypt); short-lived JWT access tokens; refresh-token rotation with reuse detection and family revocation; RBAC plus resource-level ownership checks; live entitlement checks; one-time playback tokens; HMAC-signed, expiring stream URLs re-validated per request; device limits with row locks; replay protection; idempotency keys; Zod validation everywhere; upload size, MIME and magic-byte validation; parameterised queries; XSS-safe rendering and URL allowlists; helmet security headers; CORS allowlist; rate limiting; path-traversal guards; service-to-service tokens; central safe error handling with request IDs; audit logging; secrets only in environment variables (validated at boot); gitleaks, CodeQL, Trivy, npm audit and pip-audit in CI. Details are in `SECURITY.md`.

# 17. Testing evidence

| Suite | Result (executed) |
|---|---|
| API: Vitest + Supertest on SQLite | 73 / 73 passed · 92.9 % statements |
| API: same suite on PostgreSQL 16 | 73 / 73 passed |
| Python media service: pytest | 16 / 16 passed · 92 % coverage |
| Frontend: RTL / unit | 13 / 13 passed · lint 0 errors |
| End-to-end: Playwright (full stack) | 6 / 6 passed, 3 consecutive runs |
| Media benchmark | PASS |
| OpenAPI contract | 80 / 80 operations served |
| Production dependency audit | 0 vulnerabilities |

All ten mandatory scenarios (expired subscription, token replay, device limits, failed upload, duplicate job, progress sync, unauthorized access, invalid requests, expired refresh tokens, failed integrations) map to named tests in `TESTING.md`. The full report is in `docs/TEST_REPORT.md`.

# 18. Demonstration instructions

**Start:** `docker compose up --build` (or follow the README local steps). Open <http://localhost:3000>. Swagger is at <http://localhost:4000/api/docs>.

Suggested 15-minute tour:

1. **Viewer:** sign in as `viewer01`. Home rows → open *The Quiet Harbor* → Play → pause → back to Home: it appears in Continue Watching. Add a title to My List and to a playlist.
2. **Entitlement:** sign in as `viewer09` → Play anything → "Subscription needed / SUBSCRIPTION_EXPIRED". Go to Plans → Standard → Approve → Play again: it works.
3. **Device limit:** as `viewer03` (Basic), start playback in two different browsers → the second shows "Too many devices". Account → Stop stream frees the slot.
4. **Replay:** follow the curl walkthrough in `API_DOCUMENTATION.md`. The second redeem returns `PLAYBACK_TOKEN_REPLAYED`.
5. **Editor:** `editor` → Studio → "Untitled Heist Project" → Publish → search for it as a viewer.
6. **Media Ops:** `mediaops` → upload any small MP4 to a title → job turns SUCCEEDED with metadata and a thumbnail → retry the seeded DEAD job.
7. **Support:** `support` → search "viewer09" → the verdict explains the missing entitlement → Reconcile.
8. **Admin:** `admin` → dashboard, users and roles (suspend a viewer and their sessions end), audit log, system health with SANDBOX labels.
9. **Incident:** Incident Center → *High CDN/API latency* → Investigate (p95 ≈ 1.5 s) → Run recovery → Resolve → regression passed.

![Incident investigation](../screenshots/24-incident-investigation.png)

# 19. Screenshots

All screenshots were captured from the running application with Playwright (`apps/web/e2e/capture-screenshots.ts`) and are stored in `docs/screenshots/` (29 images).

![Search and filters](../screenshots/07-search.png)

![Subscription plans and sandbox checkout](../screenshots/13-plans.png)

![Watch history with FastAPI analytics](../screenshots/12-history.png)

![Support entitlement inspection](../screenshots/20-support-lookup.png)

![Admin — users and roles](../screenshots/22-admin-users.png)

![Admin — system health and sandbox inventory](../screenshots/22b-admin-health.png)

![Mobile layout](../screenshots/26-mobile-home.png){width=35%}

# 20. Known limitations

- **Sandbox integrations:** payments, CDN, object storage and email are simulated, behind interfaces ready for real providers (Stripe/Razorpay, CloudFront/Cloudflare, S3/R2, SES/SMTP).
- **Zero-cost hosting:** Render Free services sleep after 15 idle minutes (first request about 1 minute) and have an ephemeral disk. The demo database and uploads reset on every restart and are reseeded automatically.
- **Media:** a single 360p rendition, transcoding capped by duration on free instances, no HLS/DASH packaging or DRM. Seeded titles all play public sample clips.
- **Incident fault injection** is per API instance (in memory).
- **Verification gaps in the authoring environment:** Docker images, Prisma's migrate engine and the GitHub Actions run could not execute there because of network restrictions. They are configured, and they run in CI on the first push.
