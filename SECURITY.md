# Security

## Reporting
This is an assessment project. Report issues privately to the repository owner rather than opening a public issue.

## Controls implemented
| Area | Implementation | Evidence |
|---|---|---|
| Password storage | bcrypt cost 12, letter + digit + minimum 8 characters | `modules/auth.ts`, `auth.test.ts` |
| Access tokens | HS256 JWT, `aud=api`, 15 min, algorithm pinned | `http/middleware.ts` |
| Refresh tokens | 48 random bytes, httpOnly `SameSite=Lax` cookie scoped to `/api/v1/auth`, stored as SHA-256, **rotated on every use**; reuse revokes the whole family; expiry enforced | `rotateRefresh`, tests "rotates…", "expired refresh token" |
| Revocation | logout, logout-all, password change, admin role or status change revoke refresh tokens and active streams | `auth.ts`, `admin.ts`, `permissions.test.ts` |
| RBAC | `requireRole` on every staff router (ADMIN implied); the UI hides links but the backend decides | role matrix test |
| Resource-level authorization | playlist ownership, session ownership (support/admin override), drafts visible to staff only, playback token bound to its user | `permissions.test.ts`, `playback.test.ts` |
| Entitlement enforcement | live check at authorize, redeem, every stream request and every heartbeat; expired, canceled or revoked access fails | `assertSessionPlayable`, expired-subscription tests |
| Signed playback | one-time playback JWT (`aud=playback`, 120 s) → HMAC-SHA256 signed stream URL (10 min) with timing-safe comparison | `integrations/signer.ts` |
| Replay protection | atomic `tokenRedeemedAt` claim; replay → 409 plus audit event | replay test |
| Device/session limits | per-plan `maxDevices`, row lock against races, same-device replacement, TTL with heartbeat renewal | concurrency test |
| Idempotency | `Idempotency-Key` on authorize, checkout and process; unique job keys | idempotency tests |
| Input validation | Zod on all bodies and queries; JSON body limit 1 MB; upload size limit, MIME whitelist **and** magic-byte sniffing; https-only remote sources; image URLs restricted to `https://` or site paths (blocks `javascript:`) | `media.test.ts`, `catalog.test.ts` |
| SQL injection | Prisma parameterises every query; the only raw SQL is a tagged-template `FOR UPDATE` with bound parameters | SQL-text search test |
| XSS | React escapes output; no `dangerouslySetInnerHTML`; helmet CSP on the API; `X-Frame-Options: DENY`, `nosniff`, referrer policy on the web | `next.config.ts`, `app.ts` |
| CORS | explicit origin allowlist with credentials; the web proxies `/api` so the browser talks to one origin | `app.ts` |
| Rate limiting | 600 requests/min per IP on `/api`; 30 per 15 min on login and register | `express-rate-limit` |
| Path traversal | storage keys resolved and confined to the storage root; FastAPI output filenames confined to the output directory | `storage.ts`, `test_output_path_traversal_blocked` |
| Service-to-service | FastAPI requires `x-internal-token` (constant-time compare); internal storage URLs are HMAC-signed and short-lived | `services/media/app/main.py` |
| Error handling | central handler; safe messages and codes; no stack traces; `requestId` for correlation | malformed-JSON test |
| Audit | logins, registrations, content lifecycle, uploads, job retries, user changes, token replay, reconciliation, incident actions | `AuditLog` table, admin UI |
| Secrets | environment-only, validated at boot (fails fast if too short); `.env` git-ignored; `.env.example` holds placeholders; Render `generateValue`; CI scans with gitleaks | `config.ts`, `.gitignore`, `ci.yml` |
| Logging | pino JSON with request IDs; authorization headers, cookies and password fields redacted | `logger.ts` |
| Containers | non-root users (`node`, uid 10001), `tini` init, health checks, resource limits | Dockerfiles, compose |

## Security review checklist (use for every PR)
- [ ] New endpoint has `authenticate()` and the minimum `requireRole(...)`. Ownership is checked for user-scoped resources.
- [ ] All input passes through a Zod schema. Lists have `max()`. Strings have `max()`.
- [ ] No string-built SQL. Raw queries use tagged templates only.
- [ ] Errors use `AppError` codes. No internal details in messages.
- [ ] State-changing operations that must be atomic run in `prisma.$transaction`. Duplicate requests are idempotent.
- [ ] Anything that grants playback re-checks `activeEntitlement()`.
- [ ] Audit log entry for privileged or destructive actions.
- [ ] No secrets, tokens, real personal data or production URLs in code, fixtures or logs.
- [ ] Sandbox integrations remain labelled as sandbox in the UI, API and docs.
- [ ] Tests cover success, invalid input, authorization and at least one failure path.

## Dependency posture
`npm audit --omit=dev --audit-level=high` reports **0 vulnerabilities** at this release. An npm `overrides` entry pins `effect` ≥ 3.22.1 (a transitive dependency of `@prisma/config` with a ReDoS advisory). CI also runs pip-audit, Trivy (filesystem vulnerabilities, misconfiguration, secrets), CodeQL and gitleaks. Dependabot is configured for npm, pip, Actions and Docker.

## Known limitations and accepted risks
- Access tokens stay valid until expiry (15 min) after logout. Streams are revoked immediately because stream access re-checks session state.
- Fault-injection switches are admin-only but in-memory. Disable the incident simulator in a real production deployment.
- The SQLite demo mode is for public demos with synthetic data only.
