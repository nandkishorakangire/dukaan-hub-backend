-- AlterTable
ALTER TABLE "app_releases"
  ADD COLUMN "download_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "first_downloaded_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "app_releases_download_count_idx" ON "app_releases"("download_count");