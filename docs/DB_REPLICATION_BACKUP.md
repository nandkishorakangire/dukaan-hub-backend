# DB Replication Backup (Vercel Postgres primary -> Supabase Postgres backup)

This sets up **asynchronous PostgreSQL logical replication** so Supabase Postgres stays in sync as a backup/read copy of the primary Vercel Postgres database.

## What this means

- **Primary (source of truth):** Vercel Postgres (current app database).
- **Backup (subscriber):** Supabase Postgres.
- **Sync mode:** asynchronous logical replication (near-real-time, but not zero-lag).
- **App impact:** no dual-write in app code. The NestJS app continues to write only to the primary DB.

## Important limitations / checks

1. **Provider support:** primary must allow logical replication (`wal_level=logical`) and replication connections. Check Vercel/Neon project settings/plan.
2. **Schema must match:** create the same schema on Supabase before subscription (run Prisma migrations against Supabase).
3. **DDL is not replicated:** table/column changes must be applied to both DBs (run migrations on primary, then on Supabase).
4. **Sequences/identity:** logical replication replicates row data, not sequence positions in the same way as physical replication. If you ever promote Supabase to primary, reset sequences.
5. **Conflicts:** do not write app data to Supabase backup while it is a subscriber (read-only use is safest).
6. **Security:** use a dedicated replication role and strong password; require SSL.

## Env vars (recommended naming)

Keep the app pointed at the primary (Vercel) DB:

- `DATABASE_URL` / `DATABASE_URL_POOLED` / `PRISMA_DATABASE_URL` = primary (Vercel) as already configured
- `DIRECT_DATABASE_URL` = primary direct URL (for migrations)

Store backup DB URL separately (do NOT make it primary):

- `SUPABASE_BACKUP_DATABASE_URL` = Supabase Postgres connection string (backup target)

## Setup steps

### 1. Prepare Supabase schema

Point Prisma to Supabase temporarily (local shell only), then deploy migrations:

```powershell
$env:DATABASE_URL="SUPABASE_DIRECT_CONNECTION_STRING"
$env:DIRECT_DATABASE_URL="SUPABASE_DIRECT_CONNECTION_STRING"
npm run prisma:deploy
```

(Use the direct Supabase Postgres connection string, not a pooled one, for migrations.)

### 2. Configure primary (Vercel) publication

Run SQL in `scripts/db-replication/01-primary-create-publication.sql` on the Vercel primary DB.

### 3. Create Supabase subscription

Run SQL in `scripts/db-replication/02-backup-create-subscription.sql` on the Supabase DB after replacing placeholders.

### 4. Verify

- Primary: `scripts/db-replication/03-primary-check-status.sql`
- Backup: `SELECT * FROM pg_stat_subscription;`

## Operational notes

- Monitor replication lag (`pg_stat_replication` / `pg_stat_subscription`).
- After every Prisma migration, apply migrations to Supabase before/alongside schema-dependent changes.
- For failover/promotion, stop writes to primary, confirm lag is zero, disable subscription, reset sequences, then point app to Supabase.
- Test restore/failover in staging first.

## Files

- `scripts/db-replication/01-primary-create-publication.sql`
- `scripts/db-replication/02-backup-create-subscription.sql`
- `scripts/db-replication/03-primary-check-status.sql`
