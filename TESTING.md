# Testing

## Pyramid
| Level | Tooling | Location | Count |
|---|---|---|---|
| Unit / component | Vitest + React Testing Library + jsdom | `apps/web/tests` | 13 |
| API / integration (real DB) | Vitest + Supertest; runs on SQLite (default) **and** PostgreSQL (`TEST_DATABASE_URL`) | `apps/api/tests` | 73 |
| Service | pytest + HTTPX `TestClient`, real FFmpeg against an HTTP fixture server | `services/media/tests` | 16 |
| Correctness benchmark | ground-truth media + recommender precision | `services/media/scripts/benchmark.py` | 4 media cases + duplicate + P@10 |
| Contract | OpenAPI ↔ Express route check | `apps/api/tests/openapi.test.ts` | 80 operations |
| End-to-end | Playwright (Chrome) against the running stack | `apps/web/e2e` | 6 workflows |

API tests use a real database (reset and reseeded per file), so constraints, transactions and row locks are exercised rather than mocked. External boundaries (FastAPI, payment outage) are exercised through the real adapters pointed at closed ports, or through targeted spies.

## The 10 mandatory scenarios
| # | Scenario | Test(s) |
|---|---|---|
| 1 | Expired subscription | `playback.test.ts` › "expired subscribers cannot start playback", "a previously issued stream URL stops working when the subscription is canceled"; E2E "Expired subscriber is blocked" |
| 2 | Playback token replay | `playback.test.ts` › "issues a one-time playback token; replay is rejected", "token issued to one user cannot be redeemed by another" |
| 3 | Concurrent device limits | `playback.test.ts` › "enforces concurrent device limits under parallel requests", "restarting on the same device replaces…" |
| 4 | Failed upload | `media.test.ts` › bad magic bytes (422), disallowed MIME (415), missing file (400); `integrations.test.ts` › storage outage (503); pytest bad-magic and unreachable source |
| 5 | Duplicate processing job | `media.test.ts` › "duplicate enqueue returns the existing job", "duplicate delivery runs once", duplicate upload reuse; pytest `test_duplicate_job_is_idempotent`; benchmark replay |
| 6 | Watch-progress sync | `playback.test.ts` › heartbeat save + resume, stale timestamp ignored, completion capping; E2E Workflow A/F |
| 7 | Unauthorized content permissions | `permissions.test.ts` (401 matrix, role matrix, playlist ownership, drafts, session revoke, self-demotion); E2E RBAC |
| 8 | Invalid requests | `auth.test.ts` (validation, malformed JSON), `catalog.test.ts` (bad enum, SQL-like text, `javascript:` URL), pytest 422 |
| 9 | Expired refresh tokens | `auth.test.ts` › "rejects an expired refresh token", rotation reuse detection, logout revocation |
| 10 | Failed external integrations | `integrations.test.ts` (recommendation fallback, analytics 503, storage outage), `subscriptions.test.ts` (provider outage 502, decline 402), `media.test.ts` (processor crash → DEAD → retry) |

Additional coverage: incident lifecycle regression tests for all 5 incident types (`incidents.test.ts`), sandbox checkout atomicity and idempotency, catalogue filters and pagination, editor publishing workflow, analytics KPIs.

## Running
```bash
npm test -w apps/api                                       # SQLite
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/streamsphere_test npm test -w apps/api
npm run test:coverage -w apps/api
npm test -w apps/web && npm run lint -w apps/web
cd services/media && python -m pytest -q --cov=app && python scripts/benchmark.py
# E2E: start media service, API and web first, then
CHROME_PATH=/usr/bin/google-chrome npm run e2e -w apps/web   # CI uses Playwright's bundled Chromium
```

## Results
See [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md) for the latest executed run, coverage and benchmark output.
