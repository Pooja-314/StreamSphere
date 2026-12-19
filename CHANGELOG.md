# Changelog
All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versioning: [SemVer](https://semver.org/).

## [1.0.0] — 2026-12-20
### Added
- **Frontend (A01):** Next.js 16 OTT experience with landing, home rows (featured, trending, recently added, per-genre, continue watching, recommendations), movie, series and documentary pages, genres, search and filters, details, secure player with resume and heartbeat, watchlist, playlists, history with analytics, plans and sandbox checkout, account (profile, subscription, devices, password). Staff areas: Studio, Media Ops, Support, Admin, Incident Center.
- **API (A02):** 80 REST operations under `/api/v1` with Zod validation, RBAC, pagination, filtering, sorting, request IDs and standardized errors.
- **Database (A03):** 26-table PostgreSQL schema with FKs, unique constraints, indexes and transactions; generated SQLite demo-mode bootstrap.
- **Security (A04, A07):** refresh-token rotation with reuse detection, one-time playback tokens, HMAC-signed stream URLs re-validated per request, device limits with row locking, replay protection, idempotency keys, audit logging.
- **Media processing (A05):** FastAPI service with magic-byte validation, ffprobe metadata, thumbnails, 360p FFmpeg transcode, idempotent job cache; benchmark with ground-truth checks.
- **Recommendations (A06):** recency-weighted genre and type affinity, cold-start and trending fallbacks, watch-history analytics; graceful degradation in the API.
- **Integrations (A08):** adapter ports for storage, CDN signing, transcoding, payments (sandbox tokens) and email (outbox), all labelled SANDBOX.
- **Infrastructure (A09, A11, A14):** Dockerfiles, Compose stack with health checks and limits, GitHub Actions CI (lint, unit, API on SQLite and PostgreSQL, pytest, E2E, security scans, Docker builds), deploy workflow, Render Free blueprint, backup and restore scripts.
- **Testing (A12):** 73 API, 16 Python and 13 frontend tests, 6 Playwright workflows, OpenAPI contract test.
- **Docs (A10, A13):** OpenAPI 3 plus Swagger UI, Postman collection, architecture, database, security, testing, deployment, runbook and contributing guides, two submission PDFs.
- **Incidents (A15):** simulation, investigation, recovery and regression-verified resolution for five incident types.

### Security
- Production dependency audit clean (`npm audit --omit=dev`): Next 16.5.3, Zod 4, `effect` override.
