# Database design

PostgreSQL 16 is the system of record. The single source of truth is [`apps/api/prisma/schema.prisma`](apps/api/prisma/schema.prisma) (26 models).

## Entity–relationship diagram

```mermaid
erDiagram
  Role ||--o{ User : "roleName"
  User ||--o{ Profile : has
  User ||--o{ RefreshToken : "rotates (familyId)"
  User ||--o{ Subscription : holds
  User ||--o{ Entitlement : granted
  User ||--o{ Payment : pays
  User ||--o{ Device : owns
  User ||--o{ PlaybackSession : starts
  User ||--o{ ViewingProgress : tracks
  User ||--o{ WatchlistItem : saves
  User ||--o{ Playlist : curates
  User ||--o{ AuditLog : acts
  Plan ||--o{ Subscription : "priced by"
  Subscription ||--o{ Entitlement : grants
  Subscription ||--o{ Payment : "settled by"
  Content ||--o{ ContentGenre : tagged
  Genre ||--o{ ContentGenre : groups
  Content ||--o{ ContentMetadata : describes
  Content ||--o{ MediaAsset : "backed by"
  MediaAsset ||--o{ Rendition : produces
  MediaAsset ||--o{ ProcessingJob : "processed by"
  Content ||--o{ PlaybackSession : streamed
  Device ||--o{ PlaybackSession : "plays on"
  Content ||--o{ ViewingProgress : ""
  Playlist ||--o{ PlaylistItem : contains
  Content ||--o{ PlaylistItem : ""
  Incident ||--o{ IncidentEvent : timeline
  User {
    string id PK
    string email UK
    string passwordHash
    string roleName FK
    string status
  }
  Content {
    string id PK
    string slug UK
    string type
    string status
    int requiredTier
    int popularity
    datetime publishedAt
  }
  MediaAsset {
    string id PK
    string contentId FK
    string sourceUrl
    string storageKey
    string checksum
    string status
  }
  ProcessingJob {
    string id PK
    string assetId FK
    string idempotencyKey UK
    string status
    int attempts
    int maxAttempts
  }
  Subscription {
    string id PK
    string userId FK
    string planId FK
    string status
    datetime currentPeriodEnd
  }
  Entitlement {
    string id PK
    string subscriptionId FK
    int tier
    int maxDevices
    datetime validUntil
    datetime revokedAt
  }
  PlaybackSession {
    string id PK
    string tokenJti UK
    datetime tokenRedeemedAt
    string status
    datetime expiresAt
  }
  ViewingProgress {
    string userId FK
    string contentId FK
    int positionSec
    datetime clientUpdatedAt
  }
```

## Tables
| Domain | Tables |
|---|---|
| Identity | `Role`, `User`, `Profile`, `RefreshToken` |
| Catalogue | `Content`, `Genre`, `ContentGenre`, `ContentMetadata` |
| Media | `MediaAsset`, `Rendition`, `ProcessingJob` |
| Commerce | `Plan`, `Subscription`, `Payment`, `Entitlement` |
| Playback | `Device`, `PlaybackSession`, `ViewingProgress` |
| Library | `WatchlistItem`, `Playlist`, `PlaylistItem` |
| Operations | `AuditLog`, `IdempotencyRecord`, `Notification`, `Incident`, `IncidentEvent` |

## Constraints that enforce business rules
| Constraint | Rule enforced |
|---|---|
| `User.email` unique | one account per email |
| `RefreshToken.tokenHash` unique, `familyId` index | rotation and reuse detection per family |
| `ProcessingJob.idempotencyKey` unique | duplicate submissions or deliveries cannot create duplicate work |
| `PlaybackSession.tokenJti` unique, `tokenRedeemedAt` atomic claim | one-time playback tokens (replay protection) |
| `Device (userId, fingerprint)` unique | stable device identity for concurrent-stream limits |
| `ViewingProgress (userId, contentId)` unique | one progress row per title, upserted |
| `Rendition (assetId, label)` unique | idempotent rendition upserts on retry |
| `PlaylistItem (playlistId, contentId)` PK | no duplicate items (409 `ALREADY_IN_PLAYLIST`) |
| `Playlist (userId, name)` unique | no duplicate playlist names per user |
| `IdempotencyRecord (key, userId, route)` unique | request replay for checkout and authorize |
| `Payment.providerRef` unique | provider reference recorded once |
| FKs with `ON DELETE CASCADE / SET NULL / RESTRICT` | user deletion cascades personal data; `Subscription → Plan` is RESTRICT; authorship links are SET NULL |

## Indexes (query paths)
`Content(status,type)`, `Content(publishedAt)`, `Content(popularity)` for catalogue rows and sorting · `Subscription(userId,status)`, `Subscription(currentPeriodEnd)` for entitlement checks and drift probes · `Entitlement(userId,validUntil)` · `PlaybackSession(userId,status)`, `PlaybackSession(status,expiresAt)` for device-limit counting and expiry sweeps · `ViewingProgress(userId,updatedAt)` for continue watching · `ProcessingJob(status)` for operations dashboards · `AuditLog(entityType,entityId)`, `AuditLog(createdAt)`.

## Transactions and concurrency control
| Operation | Mechanism |
|---|---|
| Playback authorize | interactive transaction + `SELECT … FOR UPDATE` on the user row (PostgreSQL). Concurrent requests for one account serialise, so the device count cannot be raced. Proven by a parallel-request test. |
| Sandbox checkout | the charge happens outside the transaction (with an idempotency key). Then one transaction cancels the previous subscription, revokes its entitlements, and creates the subscription, payment and entitlement. All or nothing. |
| Token redeem / refresh rotation / job claim | conditional `UPDATE … WHERE <state>` and the affected-row count decides the winner (optimistic, lock free) |
| Progress sync | last-write-wins on the client timestamp, so stale tabs cannot rewind progress |
| Studio edits | genre and metadata replacement inside one transaction |
| Job completion | asset metadata, renditions and job status are committed together |

SQLite demo mode serialises writers at the database level, so `lockUser()` takes the write lock by touching the user row. All database-specific code lives in `apps/api/src/db.ts`.

## Migrations and schema versioning
- PostgreSQL: `apps/api/prisma/migrations/<timestamp>_<name>/migration.sql`, applied with `prisma migrate deploy` (Docker entrypoint and CI).
- The initial migration and the SQLite bootstrap (`prisma/sqlite/init.sql`) are generated from the Prisma DMMF by `scripts/gen-sql.mjs`. CI regenerates them and fails if they differ from git. It also runs `prisma migrate diff --from-config-datasource --to-schema --exit-code` against a migrated database to prove there is no drift.
- Change process: edit `schema.prisma`, add a new migration folder (`npx prisma migrate dev --name <change>` against a dev database), regenerate the SQLite bootstrap, and commit everything together. Never edit an applied migration.
- Media metadata schema versioning: processing results are stored as JSON in `ProcessingJob.result` with an `engine` field. Rendition labels are stable keys (`360p`, `<h>p-source`). New fields are additive.

## Data protection
Passwords use bcrypt (cost 12; 10 for seed speed). Refresh tokens are stored only as SHA-256 hashes. Playback JTIs are opaque. No payment card data exists anywhere: the sandbox uses symbolic tokens. All seeded people are fictional and use `@streamsphere.test` addresses.
