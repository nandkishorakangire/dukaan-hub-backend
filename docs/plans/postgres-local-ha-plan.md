# Plan: Local PostgreSQL Server (Managed-Like HA/DR)

## Setup separation
- **Local setup (implemented here):** `docker-compose.postgres.local-ha.yml` + `.env.postgres.local.example` + `scripts/postgres/*`
- **Managed setup (separate):** `.env.postgres.managed.example` + `docs/POSTGRES_MANAGED_SETUP.md` (provider-managed DB; no local compose)

## Goal
Provide a local PostgreSQL setup for DukaanHub that includes the core "managed Postgres" reliability mechanisms: separate DB service, network access, roles, concurrency-safe Postgres engine, replication, backups/dumps, restore flow, and manual failover. This can be used locally now and adapted for a real server later.

## Scope (implemented)
- **Primary Postgres** (`postgres-primary`, port `5432` by default)
  - Postgres 16, persistent volume
  - WAL archiving enabled (`archive_mode=on`, archive to shared volume)
  - Replication settings (`wal_level=replica`, replication slot, `pg_hba` rule)
  - App DB + monitor DB created on first init
- **Streaming replica** (`postgres-replica`, port `5433` by default)
  - Bootstraps via `pg_basebackup -R` from primary
  - Uses physical replication slot (`replica_slot_1`)
  - Hot standby/read-ready
- **Backup service** (`postgres-backup`)
  - Scheduled logical dumps (`pg_dump -Fc`) for app DB and monitor DB
  - Scheduled `pg_dumpall --globals-only` (roles/globals)
  - Scheduled physical base backups (`pg_basebackup`) + compressed tar
  - Retention pruning
  - On-demand backup script (`scripts/postgres/backup/run-once.sh`)
- **Failover / recovery ops**
  - Manual replica promotion script (`scripts/postgres/promote-replica.ps1`)
  - Dump restore script (`scripts/postgres/restore-dump.ps1`)
  - Runbook (`docs/POSTGRES_LOCAL_HA.md`)
- **Config**
  - `.env.postgres.local.example` for local secrets/ports/schedule
  - Dedicated compose: `docker-compose.postgres.local-ha.yml`

## How this maps to managed-Postgres mechanisms
| Managed mechanism | Local implementation | Notes |
|---|---|---|
| Separate DB service | `postgres-primary` container/service | Independent lifecycle from app |
| Network access | exposed ports + Docker network DNS | Use `localhost:5432` (host) or `postgres-primary:5432` (Docker network) |
| Concurrency/transactions | PostgreSQL engine (MVCC/WAL/ACID) | Same core engine behavior |
| Roles/permissions | superuser + app role + replication role | Least privilege can be tightened further |
| Backups/dumps | `pg_dump` + `pg_dumpall --globals-only` | Logical backups for restore/migration |
| Physical backup / PITR base | `pg_basebackup` + WAL archive volume | Local WAL archive supports recovery workflows |
| Replication | streaming physical replica + slot | Readable standby; manual promotion |
| Failover | promote replica script | Manual failover now; automatic orchestration can be added later (Patroni/repmgr) |
| Monitoring/ops | healthchecks + logs + runbook | Add metrics/alerts (Prometheus/Grafana) for production |

## Not the same as fully managed Postgres (yet)
To be truly "managed-like" in production, also add:
- Multi-host placement (primary/replica on different machines/AZs)
- Automatic failover orchestrator (Patroni + etcd/consul, or repmgr)
- Offsite/encrypted backup storage (S3/B2/GCS) + backup integrity checks
- Point-in-time recovery drills and automated restore tests
- TLS, secrets manager, strict pg_hba/firewall, audit logging
- Monitoring/alerts (replication lag, disk, failed backups, connections)
- Connection pooling (PgBouncer)

## Local usage
1. `cp .env.postgres.local.example .env.postgres.local`
2. Set strong passwords in `.env.postgres.local`
3. `docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local up -d`
4. Point app DB URL to primary: `postgresql://dukaanhub:<password>@localhost:5432/dukaanhub?schema=public`
5. (Optional monitor DB on Postgres) `MONITOR_REPLICA_DATABASE_URL=postgresql://dukaanhub:<password>@localhost:5432/dukaanhub_monitor?schema=public` (requires monitor schema/provider decision)

## Server-later configuration checklist
- Move secrets to server secret manager/env.
- Put DB data/backup volumes on reliable SSD disks.
- Expose DB only to private network; enable TLS.
- Configure offsite backup copy and restore tests.
- Add automatic failover manager and health probes.
- Set alerting for replication lag, backup failures, disk usage.
