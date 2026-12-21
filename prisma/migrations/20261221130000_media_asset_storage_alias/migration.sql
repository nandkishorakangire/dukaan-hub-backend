-- Keep the stable bucket alias alongside the bucket so status and support
-- tooling do not have to re-derive it from configuration.
ALTER TABLE "media_assets" ADD COLUMN IF NOT EXISTS "storage_alias" TEXT NOT NULL DEFAULT '';
