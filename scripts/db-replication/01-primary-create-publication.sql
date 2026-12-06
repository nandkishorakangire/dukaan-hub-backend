-- Run on PRIMARY (Vercel Postgres / source) as a privileged role.
-- This creates a publication for all tables in public schema.
-- Review table list before running in production.

-- 1) Ensure logical replication is enabled on the provider (Vercel/Neon project settings).
-- 2) Create a replication role (name/password as you choose):

-- CREATE ROLE dukaanhub_replication WITH REPLICATION LOGIN PASSWORD 'CHANGE_ME_STRONG_PASSWORD';
-- GRANT CONNECT ON DATABASE your_database_name TO dukaanhub_replication;
-- GRANT USAGE ON SCHEMA public TO dukaanhub_replication;
-- GRANT SELECT ON ALL TABLES IN SCHEMA public TO dukaanhub_replication;
-- ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO dukaanhub_replication;

-- 3) Create publication (all current/future public tables):
CREATE PUBLICATION dukaanhub_supabase_backup FOR ALL TABLES;

-- Optional: verify
-- SELECT * FROM pg_publication;
-- SELECT * FROM pg_publication_tables WHERE pubname = 'dukaanhub_supabase_backup';
