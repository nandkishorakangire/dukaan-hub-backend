# Managed PostgreSQL Setup (Separate from Local Setup)

Use this when Postgres is provided by a managed service (AWS RDS, GCP Cloud SQL, Azure Database for PostgreSQL, Supabase, Neon, Render, etc.).

## Files (separate by setup)
- **Local/self-hosted setup (this repo):** `docker-compose.postgres.local-ha.yml`, `.env.postgres.local.example`, `docs/POSTGRES_LOCAL_HA.md`
- **Managed setup:** `.env.postgres.managed.example` (this doc)

## What you configure in app
Set the provider connection string(s) in your deployment environment:

```env
DATABASE_URL="postgresql://USER:PASSWORD@MANAGED_HOST:5432/dukaanhub?schema=public&uselibpqcompat=true&sslmode=require"
```

Optional read replica endpoint (if your provider exposes one):

```env
DATABASE_URL_REPLICA="postgresql://USER:PASSWORD@MANAGED_REPLICA_HOST:5432/dukaanhub?schema=public&uselibpqcompat=true&sslmode=require"
```

## Managed-provider features to enable (to match the HA/DR checklist)
- Automated backups + point-in-time recovery (PITR)
- Read replica / standby (multi-AZ or multi-zone where available)
- Automatic failover (provider-managed)
- TLS/SSL required
- Private networking (VPC/private endpoint), no public DB exposure
- Least-privilege DB roles
- Connection pooling (PgBouncer/provider pooler)
- Monitoring + alerts (storage, CPU, connections, replication lag, backup failures)
- Maintenance window + minor version patching policy

## DukaanHub notes
- Main app uses Postgres (`prisma/schema.prisma`).
- Monitor auth currently defaults to a separate SQLite DB (`prisma/monitor/monitor.schema.prisma`, `MONITOR_REPLICA_DATABASE_URL=file:./prisma/monitor/local/monitor.db`).
- If you want monitor auth on managed Postgres, handle it as an explicit schema/provider decision (separate migration path) so local SQLite setup remains unaffected.
