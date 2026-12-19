# StreamSphere — Video Content, Playback Entitlements & Subscription Platform

StreamSphere is an OTT streaming platform built for the 15-assessment *StreamSphere Learner Project Handbook*. Editors publish a catalogue, media operators upload and process video, viewers subscribe through a **sandbox** checkout and stream through short-lived signed URLs. The backend checks entitlement on every request, support staff troubleshoot access, and administrators run analytics and simulated incident drills.

> **Honesty notice.** Payments, CDN delivery, object storage and email are **sandbox adapters**. No real money moves, no real CDN is used, and no email is delivered. Every account and title is synthetic. Playback uses public open-movie sample clips (Blender Foundation films and Google sample clips), not the fictional titles shown in the catalogue. All of this is labelled in the UI and in the API (`GET /api/v1/admin/system`).

![Home](docs/screenshots/03-home.png)

## Contents
- [Architecture](#architecture) · [Quick start](#quick-start) · [Demo credentials](#demo-credentials) · [Commands](#commands) · [Testing](#testing) · [Deployment](#deployment) · [Known limitations](#known-limitations)
- Deep dives: [ARCHITECTURE.md](ARCHITECTURE.md) · [DATABASE_DESIGN.md](DATABASE_DESIGN.md) · [API_DOCUMENTATION.md](API_DOCUMENTATION.md) · [SECURITY.md](SECURITY.md) · [TESTING.md](TESTING.md) · [DEPLOYMENT.md](DEPLOYMENT.md) · [INCIDENT_RUNBOOK.md](INCIDENT_RUNBOOK.md) · [CHANGELOG.md](CHANGELOG.md) · [CONTRIBUTING.md](CONTRIBUTING.md)
- Submission documents: [`docs/submission/`](docs/submission/) (PDF + editable Markdown)

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>Next.js 16 App Router] -->|/api/* proxied, same-origin cookie| API[Express API<br/>TypeScript]
  B -->|signed stream URL, Range requests| API
  API --> PG[(PostgreSQL<br/>system of record)]
  API -->|BullMQ jobs| R[(Redis)]
  R --> W[Worker<br/>processJob]
  W -->|HTTP + service token| M[FastAPI media service<br/>ffprobe / FFmpeg / recommender]
  API -->|recommendations, analytics| M
  API --> S[[Storage adapter<br/>local FS sandbox]]
  API --> X[[Sandbox adapters<br/>payments · CDN signer · email]]
```

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, TanStack Query, React Hook Form, Zod |
| Core API | Node.js 22, Express 4, TypeScript, Zod validation, Prisma 7 ORM (driver adapters), pino structured logs |
| Media / ML service | Python 3.12, FastAPI, Pydantic, FFmpeg/ffprobe, HTTPX |
| Data | PostgreSQL 16 (primary), SQLite (explicit, isolated demo mode for zero-cost hosting) |
| Jobs | Redis + BullMQ (exponential backoff, dead-letter, manual retry), in-process runner when Redis is absent |
| Testing | Vitest, Supertest, React Testing Library, pytest + HTTPX TestClient, Playwright |
| DevOps | Docker, Docker Compose, GitHub Actions (CI, security scanning, Docker builds, deploy hooks), Render Blueprint |

Service boundaries: **Express owns every business entity** (users, catalogue, subscriptions, sessions, jobs). The FastAPI service is stateless with respect to business data. It receives a source URL or feature vectors, returns results, and never touches the database.

## Quick start

### Option A: Docker Compose (full stack, PostgreSQL + Redis + worker + FFmpeg)
```bash
cp .env.example .env        # then replace every placeholder secret (32+ random chars)
docker compose up --build   # web http://localhost:3000 · API http://localhost:4000 · Swagger http://localhost:4000/api/docs
```
The API applies migrations on start and seeds synthetic demo data when the database is empty (`SEED_ON_START=true`).

### Option B: Local processes
Prerequisites: Node.js 22, Python 3.12, PostgreSQL 16, FFmpeg. Redis is optional.
```bash
npm ci
cp .env.example apps/api/.env                 # edit DATABASE_URL and secrets
npm run db:generate --workspace apps/api       # Prisma clients (PostgreSQL + SQLite demo)
cd apps/api && npx prisma migrate deploy && npm run db:seed && cd ../..
pip install -r services/media/requirements.txt
(cd services/media && INTERNAL_SERVICE_TOKEN=<same as API> uvicorn app.main:app --port 8000) &
npm run dev:api &                              # http://localhost:4000
npm run dev:web                                # http://localhost:3000
```
Without `REDIS_URL` the API runs media jobs in-process with the same retry and idempotency rules. With `REDIS_URL`, start the BullMQ worker: `npm run worker:dev --workspace apps/api`.

### Option C: Zero-cost demo mode (no PostgreSQL available)
```bash
DATABASE_URL=file:./data/demo.db SEED_ON_START=true node apps/api/scripts/demo-prepare.mjs && npm run dev:api
```
SQLite is used **only** when `DATABASE_URL` is a `file:` URL. It is never substituted silently for PostgreSQL.

## Demo credentials
**Synthetic development/demo accounts only. Never reuse these anywhere.** Password for every account: `Demo@12345`

| Role | Email | What to try |
|---|---|---|
| Viewer (Premium, active) | `viewer01@streamsphere.test` | Home rows, play, continue watching, playlists, recommendations |
| Viewer (Standard / Basic) | `viewer02`…`viewer08@streamsphere.test` | Tier limits (`PLAN_UPGRADE_REQUIRED`), device limits |
| Viewer (expired) | `viewer09@`, `viewer10@streamsphere.test` | Playback blocked by the backend: `SUBSCRIPTION_EXPIRED` |
| Viewer (canceled) | `viewer11@streamsphere.test` | Canceled = no access |
| Viewer (never subscribed, no history) | `viewer12@streamsphere.test` | Cold-start recommendations, sandbox checkout |
| Content editor | `editor@streamsphere.test` | Studio: create → metadata → publish (draft "Untitled Heist Project") |
| Media operations | `mediaops@streamsphere.test` | Upload, processing jobs, retry DEAD job, incidents (investigate/recover) |
| Subscription support | `support@streamsphere.test` | Subscriber lookup, entitlement inspection, playback troubleshooting |
| Administrator | `admin@streamsphere.test` | Dashboard, users & roles, audit log, system health, incident simulation |

Sandbox payment tokens: `tok_sandbox_success`, `tok_sandbox_decline` (→ 402), `tok_sandbox_error` (provider outage → 502).

## Demo dataset
The seed is deterministic: 32 movies, 10 series, 5 documentaries and 1 draft across 10 genres; 3 plans; 16 users (12 viewers plus 4 staff); active, expired and canceled subscriptions with entitlements and sandbox payments; watch progress, watchlists, playlists, about 110 historical playback sessions, processing jobs (including one FAILED and one DEAD job for the recovery demo), incidents, audit logs and notifications. Poster art is generated offline by `scripts/generate_posters.py`.

## Commands
| Task | Command |
|---|---|
| API dev / build / start | `npm run dev:api` · `npm run build -w apps/api` · `npm start -w apps/api` |
| Worker (BullMQ) | `npm run worker -w apps/api` |
| Web dev / build | `npm run dev:web` · `npm run build -w apps/web` |
| Prisma clients | `npm run db:generate -w apps/api` |
| Migrations | `npx prisma migrate deploy` (in `apps/api`) · regenerate SQL after schema edits: `npm run db:sql -w apps/api` |
| Seed (reset + reseed) | `npm run db:seed -w apps/api` |
| OpenAPI + Postman | `python3 apps/api/scripts/gen_openapi.py` |
| Backup / restore | `scripts/backup.sh` · `scripts/restore.sh <db-file> [media.tar.gz]` |
| Media benchmark | `cd services/media && python scripts/benchmark.py` |

## Testing
```bash
npm test -w apps/api                                   # 73 API tests on SQLite
TEST_DATABASE_URL=postgresql://... npm test -w apps/api # same suite on PostgreSQL
npm test -w apps/web && npm run lint -w apps/web       # 13 RTL/unit tests, ESLint + tsc
cd services/media && python -m pytest -q               # 16 pytest tests
CHROME_PATH=... npm run e2e -w apps/web                # 6 Playwright workflows (full stack running)
```
Latest local results and coverage are in [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md).

## API
- Swagger UI: `http://localhost:4000/api/docs` · raw spec: `/api/openapi.json` · source: [`apps/api/openapi.yaml`](apps/api/openapi.yaml)
- Postman: [`postman/`](postman/) (collection plus local and Render environments)
- Health: `/health` (liveness) · `/ready` (readiness with component status) · `/metrics` (Prometheus text)

## Deployment
The zero-cost target is three **Render Free web services**: Next.js, Express in SQLite demo mode with an in-process worker, and the FastAPI/FFmpeg container. No paid database, no Redis add-on, no credit card. See [DEPLOYMENT.md](DEPLOYMENT.md) and [`render.yaml`](render.yaml).

## Known limitations
- The sandbox payment, CDN, storage and email adapters are labelled as such. Production adapters plug into the same interfaces later (`apps/api/src/integrations/*`).
- Demo mode on Render Free is **ephemeral**. Every restart or spin-down (after 15 idle minutes) wipes the SQLite file and uploads, then reseeds automatically. The first request after idling takes about a minute.
- Fault injection for incident drills is per-process. With several API instances it would need to move to Redis.
- Transcoding produces a single 360p rendition, capped by `MAX_TRANSCODE_SEC` to bound CPU on free instances. Adaptive HLS/DASH packaging is future work.
- Playback of remote samples is proxied through the API, so per-request authorization holds. A real CDN would use edge token validation instead.
- Docker images and the GitHub Actions pipeline are defined and the compose file is validated, but images could not be built in the authoring sandbox (Docker Hub was blocked there). CI builds them.
