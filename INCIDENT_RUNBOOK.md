# Incident runbook

The incident module (`/admin/incidents`, API `/api/v1/incidents`) gives each scenario a playbook with four parts: **simulate** (admin only, injects a real fault), **investigate** (diagnostics and a root-cause hypothesis), **recover** (executes the remediation) and **resolve** (blocked until an automated regression check passes). Every step writes an `IncidentEvent` and a structured log line carrying `incidentId`.

## Severity
| Level | Meaning | Example |
|---|---|---|
| SEV1 | Revenue or access correctness broken for many users | entitlement mismatch, storage outage |
| SEV2 | Core feature degraded | failed transcoding, playback interruptions |
| SEV3 | Performance or minor degradation | high latency |
| SEV4 | Cosmetic / informational | — |

## Lifecycle
`OPEN → INVESTIGATING → MITIGATED → RESOLVED`. Resolve requires resolution notes of at least 10 characters and a passing regression check. A failing check returns `409 REGRESSION_CHECK_FAILED` and records `regressionPass=false`.

## Playbooks

### 1. Failed transcoding (`FAILED_TRANSCODING`)
- **Signal:** jobs moving to `FAILED`/`DEAD`, the Media Ops dead-letter counter rising, ops notification "moved to dead-letter".
- **Diagnose:** Media Ops → filter `DEAD`; inspect `lastError`. Check the media service at `/health` (shows `ffmpeg: true/false`). The incident diagnostics list failed jobs and whether the transcoder fault is active.
- **Simulated fault:** `faults.transcodeFailure = true`, plus a probe job on a READY asset.
- **Recover:** fix the transcoder (the simulation clears the fault), then retry: `POST /media/jobs/:id/retry` resets attempts and re-queues (audited).
- **Regression check:** fault cleared **and** the probe job reaches `SUCCEEDED`. This needs the media service running; otherwise the check fails honestly.

### 2. Playback interruption (`PLAYBACK_INTERRUPTION`)
- **Signal:** viewers report stops; stream requests return `410 SESSION_EXPIRED`.
- **Diagnose:** diagnostics list sessions still `ACTIVE` whose `expiresAt` has passed (heartbeats stopped) and end reasons for the last hour. Admin and support can view live sessions (`GET /playback/admin/sessions`).
- **Recover:** mark zombie sessions `EXPIRED` (`HEARTBEAT_TIMEOUT`). The player re-authorizes automatically on 410 and resumes from saved progress.
- **Regression check:** zero `ACTIVE` sessions past expiry.

### 3. Entitlement mismatch (`ENTITLEMENT_MISMATCH`)
- **Signal:** paying users denied, or lapsed users still watching. Support's access checks disagree with billing.
- **Diagnose:** the drift probe counts (a) `ACTIVE` subscriptions past period end, (b) active subscriptions without a live entitlement, (c) live entitlements on non-active subscriptions.
- **Recover:** `reconcileEntitlements()` runs in one transaction: it expires lapsed subscriptions, revokes orphaned entitlements and recreates missing ones. Support can run it per user (`POST /support/users/:id/reconcile`).
- **Regression check:** drift total = 0.

### 4. High CDN/API latency (`HIGH_LATENCY`)
- **Signal:** slow starts; `/ready` CDN component reports p95 over the SLO.
- **Diagnose:** a synthetic origin probe follows the same path as stream requests, alongside rolling p50/p95/max over recent stream requests.
- **Simulated fault:** `faults.cdnLatencyMs = 1500` (added before every origin read).
- **Recover:** fail over or clear the degraded edge (the fault is reset and latency samples cleared).
- **Regression check:** 5-sample probe p95 < 500 ms. It stops early if the SLO is still breached.

### 5. Media storage outage (`STORAGE_OUTAGE`)
- **Signal:** uploads and local-media streams return `503 STORAGE_UNAVAILABLE`; `/ready` goes `down` (storage is critical).
- **Diagnose:** storage health plus a write/read round-trip probe.
- **Recover:** restore the storage endpoint or fail over (the fault is cleared).
- **Regression check:** write/read round-trip succeeds.

## Communication template
```
[SEV#] <title> — status <INVESTIGATING|MITIGATED|RESOLVED>
Impact: <who/what is affected>
Started: <time UTC>   Request IDs / incident id: <...>
Current action: <...>   Next update: <time>
```

## Post-incident
Record the root cause and resolution notes in the incident. Add or extend an automated test reproducing the failure. `apps/api/tests/incidents.test.ts` runs every playbook end to end in CI (simulate → investigate → early resolve rejected → recover → resolve with regression pass).
