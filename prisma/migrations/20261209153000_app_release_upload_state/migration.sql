-- AlterTable
ALTER TABLE "app_releases"
  ADD COLUMN "upload_status" TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN "upload_error" TEXT;

-- CreateIndex
CREATE INDEX "app_releases_upload_status_updated_at_idx" ON "app_releases"("upload_status", "updated_at");
-- AlterTable
ALTER TABLE "app_releases"
  ALTER COLUMN "platform" DROP NOT NULL,
  ALTER COLUMN "version_name" DROP NOT NULL,
  ALTER COLUMN "version_code" DROP NOT NULL;