# Test report

Executed on 2026-12-20 in the authoring environment (Linux, Node.js 22.23, Python 3.13, PostgreSQL 16.15, FFmpeg installed, Chrome for Testing 158). These are the numbers from the actual runs. CI re-runs everything on GitHub-hosted runners.

## Summary
| Suite | Command | Result |
|---|---|---|
| API on SQLite demo mode | `npm run test:coverage -w apps/api` | **73 / 73 passed** (9 files) |
| API on PostgreSQL 16 | `TEST_DATABASE_URL=postgresql://… npm test -w apps/api` | **73 / 73 passed** |
| Frontend unit/component (RTL) | `npm test -w apps/web` | **13 / 13 passed** |
| Frontend lint + typecheck | `npm run lint -w apps/web` | 0 errors, 1 warning (React Compiler skips memoising a react-hook-form `watch()` component) |
| Frontend production build | `next build` | success (25 routes) |
| Python media service | `python -m pytest -q --cov=app` | **16 / 16 passed** |
| Media correctness benchmark | `python scripts/benchmark.py` | **PASS** (4/4 inputs, duplicate replay, P@10 = 1.00) |
| End-to-end (Playwright, full stack, Chrome) | `npm run e2e -w apps/web` | **6 / 6 passed** (3 consecutive green runs) |
| OpenAPI | `openapi-spec-validator` + contract test | valid; 80/80 documented operations served |
| Docker Compose | `docker compose config -q` | valid |
| Dependency audit | `npm audit --omit=dev --audit-level=high` | **0 vulnerabilities** |
| Backup → restore | `scripts/backup.sh` / `restore.sh` on PostgreSQL | deleted rows restored (55 watchlist rows) |

## Coverage
| Component | Statements | Branches | Functions | Lines |
|---|---|---|---|---|
| API (`apps/api/src`, generated client excluded) | 92.85 % | 78.59 % | 92.79 % | 92.85 % |
| Media service (`services/media/app`) | 92 % | — | — | — |
| Web (`apps/web/src`, unit only) | 18.8 % | — | — | — |

Web pages are exercised mainly by the Playwright workflows, which do not report line coverage. The low unit figure reflects that split, not untested features.

## API test files
| File | Tests | Focus |
|---|---|---|
| auth.test.ts | 8 | registration, validation, malformed JSON, enumeration-safe login, rotation and reuse detection, expired refresh, logout revocation, tampered JWT |
| playback.test.ts | 15 | expired/no/canceled subscription, tier gating, token replay, cross-user token, **parallel device-limit race**, same-device replacement, idempotent authorize, expired session, revoked-URL after cancel, forged signatures, HTTP Range, progress sync and stale writes |
| media.test.ts | 11 | magic bytes, MIME whitelist, missing file, RBAC, duplicate upload, duplicate enqueue, duplicate delivery, DEAD + retry recovery, invalid media, dashboards |
| permissions.test.ts | 7 | 401 matrix, 12-row role matrix, playlist ownership, drafts, session revoke, admin self-protection and token revocation, safe 404 |
| subscriptions.test.ts | 8 | sandbox checkout atomicity, duplicate plan, upgrade revocation, decline, provider outage, idempotent retry, support explanation |
| integrations.test.ts | 6 | recommendation fallback, analytics outage, storage outage + readiness, URL signer, sandbox inventory |
| incidents.test.ts | 6 | all five playbooks end to end with early-resolve rejection, plus RBAC |
| catalog.test.ts | 10 | pagination, filters, case-insensitive search, SQL-like input, rows, details, publish workflow, XSS URL rejection, library flows, analytics |
| openapi.test.ts | 2 | spec ↔ routes contract |

## End-to-end workflows
- ✅ Workflow A/F: viewer browses, plays with entitlement check, progress is saved (4.0s)
- ✅ Expired subscriber is blocked by the backend and offered plans (1.2s)
- ✅ Workflow B: new viewer subscribes via sandbox checkout (1.2s)
- ✅ Workflow E: playlist create, add, view (1.9s)
- ✅ RBAC: a viewer cannot open the admin area (885ms)
- ✅ Workflow I: admin simulates, recovers and resolves an incident (1.7s)

## Processing correctness (ground truth from generated inputs)

| Input | Result | Extracted | Median ms (3 runs) |
|---|---|---|---|
| h264_360p_5s.mp4 | PASS | 5.0s 640x360 h264 | 138 |
| h264_720p_10s.mp4 | PASS | 10.0s 1280x720 h264 +360p | 1184 |
| vp9_480p_4s.webm | PASS | 4.008s 854x480 vp9 | 192 |
| corrupt.mp4 | PASS | ffprobe failed: [mov,mp4,m4a,3gp,3g2,mj2 @ 0x55e90c6206c0] m | 52 |

Duplicate job replay: first 122 ms, replay 2.9 ms → PASS (cached, not re-processed)

## Recommendations

Precision@10 for single-genre synthetic users (500 candidates): **1.00** · 5.0 ms per request

**Overall: PASS**

## Not executed in the authoring environment
- **Docker image builds**: Docker Hub was blocked by the sandbox network policy, so images were not built locally. The compose file was validated and the compiled API and web servers were run directly. CI builds all three images.
- **Prisma `migrate deploy` / drift check**: Prisma's schema-engine binary could not be downloaded in the sandbox, so the migration SQL was applied with `psql` and exercised by the PostgreSQL test run. CI runs `prisma migrate deploy` and `migrate diff --exit-code`.
- **GitHub Actions**: workflows are syntax-checked YAML. Their first real run happens on push.
- **Live Render deployment**: requires the owner's Render account (see DEPLOYMENT.md).
