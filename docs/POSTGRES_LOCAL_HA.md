# Local PostgreSQL HA/DR Runbook

> **Setup separation:** this is the **local/self-hosted** setup. For provider-managed Postgres (RDS/Cloud SQL/Supabase/Neon/etc.), use `.env.postgres.managed.example` and `docs/POSTGRES_MANAGED_SETUP.md` instead. Do not mix local compose config into managed deployments.

This setup provides a local, production-style PostgreSQL stack for DukaanHub:

- `postgres-primary` - main read/write Postgres (default `localhost:5432`)
- `postgres-replica` - streaming replica / hot standby (default `localhost:5433`)
- `postgres-backup` - scheduled logical dumps + physical base backups

Files:
- Compose: `docker-compose.postgres.local-ha.yml`
- Env template: `.env.postgres.local.example`
- Primary init: `scripts/postgres/primary-init/001-replication.sh`
- Replica bootstrap: `scripts/postgres/replica/entrypoint.sh`
- Backup loop: `scripts/postgres/backup/entrypoint.sh`
- On-demand backup: `scripts/postgres/backup/run-once.sh`
- Promote replica: `scripts/postgres/promote-replica.ps1`
- Restore dump: `scripts/postgres/restore-dump.ps1`

## 1) Start

```powershell
cd C:\Users\nandk\my-space\my-apps\DukaanHub-Backend
Copy-Item .env.postgres.local.example .env.postgres.local
# Edit .env.postgres.local and set strong passwords
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local up -d
```

Check status:

```powershell
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local ps
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local logs -f postgres-primary
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local logs -f postgres-replica
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local logs -f postgres-backup
```

## 2) Connection strings

Primary (read/write):

```env
DATABASE_URL="postgresql://dukaanhub:<POSTGRES_APP_PASSWORD>@localhost:5432/dukaanhub?schema=public"
```

Replica (read-only/standby):

```env
DATABASE_URL_REPLICA="postgresql://dukaanhub:<POSTGRES_APP_PASSWORD>@localhost:5433/dukaanhub?schema=public"
```

Monitor DB (if you switch monitor auth schema to Postgres):

```env
MONITOR_REPLICA_DATABASE_URL="postgresql://dukaanhub:<POSTGRES_APP_PASSWORD>@localhost:5432/dukaanhub_monitor?schema=public"
```

> Current monitor auth schema in this repo is SQLite (`prisma/monitor/monitor.schema.prisma`, `provider = "sqlite"`). Use SQLite by default, or switch/create a Postgres monitor schema before pointing `MONITOR_REPLICA_DATABASE_URL` to Postgres.

## 3) Verify replication

```powershell
# Primary: should show replica connected
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local exec postgres-primary psql -U postgres -d postgres -c "SELECT client_addr, state, sync_state FROM pg_stat_replication;"

# Replica: should be in recovery
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local exec postgres-replica psql -U postgres -d postgres -c "SELECT pg_is_in_recovery();"
```

## 4) Backups (dumps + base backups)

Automatic:
- Backup container runs on a loop (default daily): logical dumps + globals dump + physical base backup.
- Files are stored in the `postgres_backups` Docker volume.

On-demand backup:

```powershell
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local exec -T postgres-backup /bin/bash /opt/backup/run-once.sh
```

List backup files:

```powershell
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local exec postgres-backup ls -lah /backups/dumps /backups/base
```

## 5) Restore a logical dump

Copy/identify a `.dump` file in `/backups/dumps`, then:

```powershell
./scripts/postgres/restore-dump.ps1 -DumpFile /backups/dumps/dukaanhub_YYYYMMDDTHHMMSSZ.dump -Database dukaanhub
```

For globals/roles:

```powershell
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local exec -T postgres-primary /bin/bash -lc "PGPASSWORD=\"$POSTGRES_PASSWORD\" psql -U \"$POSTGRES_USER\" -d postgres -f /backups/dumps/globals_YYYYMMDDTHHMMSSZ.sql"
```

## 6) Manual failover (promote replica)

If primary is down/unusable:

```powershell
./scripts/postgres/promote-replica.ps1
```

Then:
1. Point app `DATABASE_URL` to replica (`localhost:5433`).
2. Restart app/services.
3. Rebuild old primary as a new replica (do **not** start old primary as-is after split-brain risk).

## 7) Recreate old primary as replica (after failover)

High-level safe flow:
1. Stop old primary.
2. Move/backup its data volume.
3. Reconfigure it as replica bootstrap (same as replica service) against new primary.
4. Start and verify `pg_is_in_recovery()`.

For local dev, simplest is to recreate volumes/services after taking dumps.

## 8) Production-hardening checklist (server later)

This local stack covers core mechanisms, but for real production also add:
- Primary and replica on different machines/disks/AZs.
- Automatic failover (Patroni/etcd/consul or repmgr).
- Offsite encrypted backup copies (S3/R2/B2/GCS) and restore drills.
- TLS for DB connections.
- Private network/firewall rules (no public DB port).
- Secrets manager (no plain env secrets in shared files).
- Monitoring + alerts (replication lag, disk, backup failures, CPU, connections).
- Connection pooling (PgBouncer) for app scaling.
- Regular Postgres minor version updates.

## 9) Quick health checks

```powershell
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local exec postgres-primary pg_isready -U postgres -d postgres
docker compose -f docker-compose.postgres.local-ha.yml --env-file .env.postgres.local exec postgres-replica pg_isready -U postgres -d postgres
```
