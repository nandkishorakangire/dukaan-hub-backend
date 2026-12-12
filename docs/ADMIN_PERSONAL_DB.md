# Admin Personal DB (Separate, Future-Use)

## Purpose
A separate database for **monitor-admin personal data** that is unrelated to DukaanHub business/app data.

This is intended as a small "personal vault/profile" foundation for future features (personal notes, preferences, private admin-only info) without mixing into:
- main DukaanHub Postgres DB (`prisma/schema.prisma`)
- monitor auth DB (`prisma/monitor/monitor.schema.prisma`)

## Current status
- **Backend foundation implemented** (API + schema + module).
- **Monitor UI is NOT connected yet** to these personal endpoints.
- **Monitor auth still uses the existing monitor SQLite DB** (`monitor.db` / `MONITOR_REPLICA_DATABASE_URL`).

## Supported modes
- **Single-store (default):** one DB URL (SQLite or Postgres).
- **Dual-store (primary + replica, both active for CRUD):** managed Postgres as **primary/main DB**, local SQLite as **replica**.
  - **App writes (mirroring):** when an app request creates/updates data, it writes to primary first, then mirrors the same record to replica (best-effort). This is per-write replication on app writes.
  - **Reads:** primary first; if primary read fails, fallback to replica (when enabled).
  - **Sync (two-way merge, no-delete):** on startup, daily 12:00 AM schedule (configurable), optional watcher polling interval, and manual trigger, the service compares both DBs and merges differences both ways.
    - Missing record on one side -> upserted to the other side.
    - Same record changed on both sides -> latest `updated_at` wins.
    - No records are deleted by sync (replica-only records are kept; prevents accidental data loss).
    - Bootstrap-safe: if primary is empty and replica has data, replica data is merged into primary.
    - Reliability/safety: in-process single-flight, retries with backoff, Postgres advisory lock for scheduled runs (multi-instance), manual sync rate limit, status/last-result exposed.
  - Status endpoint reports primary/replica health + last sync result.

The service auto-selects Prisma client by URL:
- `file:` (or non-postgres URL) => SQLite client (`prisma/admin-personal.schema.prisma`)
- `postgres://` / `postgresql://` => Postgres client (`prisma/admin-personal.schema.prisma`)

## Database / schema
- SQLite schema: `prisma/admin-personal.schema.prisma` (client: `.prisma/admin-personal-client`)
- Postgres schema: `prisma/admin-personal.schema.prisma` (client: `.prisma/admin-personal-postgres-client`)
- Default DB (SQLite): `file:./prisma/admin-personal/local/admin-personal.db`
- Env var: `ADMIN_PERSONAL_REPLICA_DATABASE_URL`
- Provider selection: automatic by URL (`file:` = SQLite, `postgresql://` = Postgres)

Models:
- `AdminPersonalProfile` (1 per monitor user; keyed by `monitor_user_id`)
- `AdminPersonalNote` (personal notes/items; keyed by `monitor_user_id`)

## Backend API (monitor-auth protected)
Base: `/api/v1/monitor/personal` (requires monitor auth token; roles: `admin`, `system_admin`)

- `GET /status` — primary/replica DB status + last sync result
- `POST /sync` — manually trigger two-way merge sync (also runs on startup + scheduled interval)
- `GET /profile` — get/create my personal profile
- `PATCH /profile` — update my personal profile
- `GET /notes` — list my personal notes
- `POST /notes` — create personal note
- `PATCH /notes/:id` — update personal note
- `DELETE /notes/:id` — delete personal note

Implementation files:
- `src/admin-personal/admin-personal.module.ts`
- `src/admin-personal/admin-personal.controller.ts`
- `src/admin-personal/admin-personal.service.ts`
- `src/admin-personal/admin-personal-prisma.service.ts`
- Config wiring: `src/config/configuration.ts`, `src/config/env.validation.ts`, `src/app.module.ts`

## Setup / local commands

### A) Single-store SQLite (default, single-instance/persistent local storage)
```powershell
npx prisma generate --schema=prisma/admin-personal.schema.prisma
npx prisma db push --schema=prisma/admin-personal.schema.prisma
```

```env
ADMIN_PERSONAL_REPLICA_DATABASE_URL="file:./prisma/admin-personal/local/admin-personal.db"
```

### B) Single-store Postgres (shared DB server)
```powershell
npx prisma generate --schema=prisma/admin-personal.schema.prisma
npx prisma db push --schema=prisma/admin-personal.schema.prisma
```

```env
ADMIN_PERSONAL_REPLICA_DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/dukaanhub_admin_personal?schema=public"
```

### C) Dual-store (managed Postgres primary + local SQLite replica) — recommended when you want both
Primary = managed Postgres (main). Replica = local SQLite file (local copy/fallback).

```powershell
npx prisma generate --schema=prisma/admin-personal.schema.prisma
npx prisma generate --schema=prisma/admin-personal.schema.prisma
npx prisma db push --schema=prisma/admin-personal.schema.prisma
npx prisma db push --schema=prisma/admin-personal.schema.prisma
```

```env
# Primary (managed Postgres)
ADMIN_PERSONAL_REPLICA_DATABASE_URL="postgresql://USER:PASSWORD@MANAGED_HOST:5432/dukaanhub_admin_personal?schema=public&uselibpqcompat=true&sslmode=require"
# or DATABASE_URL="..." (overrides)

# Local SQLite replica
ADMIN_PERSONAL_REPLICA_ENABLED=true
ADMIN_PERSONAL_REPLICA_DATABASE_URL="file:./prisma/admin-personal/local/admin-personal.db"

# Scheduled sync (enterprise-safe defaults)
ADMIN_PERSONAL_SYNC_DAILY_ENABLED=true
ADMIN_PERSONAL_SYNC_DAILY_HOUR=0
ADMIN_PERSONAL_SYNC_DAILY_MINUTE=0
ADMIN_PERSONAL_SYNC_INTERVAL_MINUTES=1440   # fallback interval when daily scheduler disabled
ADMIN_PERSONAL_SYNC_WATCHER_INTERVAL_SECONDS=0  # optional near-real-time polling watcher (0=off)
ADMIN_PERSONAL_SYNC_MAX_RETRIES=2
ADMIN_PERSONAL_SYNC_RETRY_DELAY_MS=5000
ADMIN_PERSONAL_SYNC_MANUAL_RATE_LIMIT_PER_MINUTE=6
```

## How this fits with existing monitor DBs
- **Main app DB (Postgres):** DukaanHub business data (`prisma/schema.prisma`, `DATABASE_URL`).
- **Monitor auth DB (separate SQLite):** monitor users/sessions (`prisma/monitor/monitor.schema.prisma`, `MONITOR_REPLICA_DATABASE_URL`, default `monitor.db`).
- **Admin personal DB (separate SQLite, this feature):** monitor-admin personal vault data (`prisma/admin-personal.schema.prisma`, `ADMIN_PERSONAL_REPLICA_DATABASE_URL`, default `admin-personal.db`).

## Related references (local DB / Postgres setup plans)
- `docs/plans/postgres-local-ha-plan.md` — local Postgres HA/DR plan (primary/replica/backups/failover) and setup separation.
- `docs/POSTGRES_LOCAL_HA.md` — local Postgres HA/DR runbook.
- `docs/POSTGRES_MANAGED_SETUP.md` — managed Postgres setup reference (separate from local setup).
- `docker-compose.postgres.local-ha.yml` + `.env.postgres.local.example` — local Postgres stack (not used by current SQLite monitor/admin-personal DBs unless explicitly configured).
- `prisma/monitor/monitor.schema.prisma` — existing monitor auth DB schema.

## Future extension ideas
- Monitor UI "My Personal" page (profile + notes).
- Personal encrypted vault items (secrets/keys/notes) with explicit encryption design.
- Per-admin preferences for monitor dashboard.

## Multi-instance / shared SQLite note
- **Preferred for multi-instance:** shared managed Postgres primary (`DATABASE_URL=
ADMIN_PERSONAL_REPLICA_ENABLED=false`).
- **Single shared SQLite file (optional):** mount the **same persistent volume/path** into every instance so all open the same `admin-personal.db` file (do not create per-instance local files).
  - SQLite is single-writer/multi-reader. This is workable only with safe shared locking.
  - Service applies SQLite safety pragmas on connect: `WAL`, `busy_timeout=5000`, `synchronous=NORMAL`, `foreign_keys=ON`.
  - Service retries on `SQLITE_BUSY` / `database is locked` errors (backoff).
  - Use reliable shared storage with proper file locking (local/shared block storage). Avoid risky network filesystems for SQLite.
- **Local per-instance SQLite replica:** not a shared global replica; copies can differ by instance. Use only when you accept per-instance fallback behavior.
