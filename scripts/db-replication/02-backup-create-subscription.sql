-- Run on BACKUP (Supabase Postgres / subscriber) as a privileged role.
-- Prerequisites:
-- - Same schema exists on Supabase (run Prisma migrations against Supabase first, or restore schema).
-- - Primary publication exists (01-primary-create-publication.sql).
-- - Primary allows logical replication connections from Supabase.
-- - Replace the connection string below with the PRIMARY (Vercel) direct connection string.

-- 1) Make sure schema is present on Supabase:
--    Set DIRECT_DATABASE_URL / DATABASE_URL to Supabase and run: npx prisma migrate deploy

-- 2) Create subscription:
CREATE SUBSCRIPTION dukaanhub_vercel_primary
  CONNECTION 'host=PRIMARY_HOST port=5432 dbname=PRIMARY_DB user=dukaanhub_replication password=CHANGE_ME_STRONG_PASSWORD sslmode=require'
  PUBLICATION dukaanhub_supabase_backup
  WITH (
    copy_data = true,          -- initial copy existing data
    create_slot = true,
    enabled = true,
    connect = true,
    slot_name = 'dukaanhub_supabase_backup_slot'
  );

-- Verify:
-- SELECT * FROM pg_subscription;
-- SELECT * FROM pg_stat_subscription;
-- SELECT * FROM pg_replication_slots; -- run on primary
