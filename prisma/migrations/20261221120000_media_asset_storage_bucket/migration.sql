-- Persist the bucket alongside the driver so objects written to any of a
-- driver's N buckets can be read, signed, deleted and cleaned up later.
ALTER TABLE "media_assets" ADD COLUMN IF NOT EXISTS "storage_bucket" TEXT NOT NULL DEFAULT '';

DROP INDEX IF EXISTS "media_assets_storage_driver_storage_key_key";

CREATE UNIQUE INDEX IF NOT EXISTS "media_assets_storage_driver_storage_bucket_storage_key_key" ON "media_assets"("storage_driver", "storage_bucket", "storage_key");
