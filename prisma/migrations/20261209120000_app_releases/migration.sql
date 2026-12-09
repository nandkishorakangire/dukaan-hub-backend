-- CreateEnum
CREATE TYPE "AppReleasePlatform" AS ENUM ('android', 'ios');

-- CreateEnum
CREATE TYPE "AppReleaseStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "AppReleaseTrack" AS ENUM ('internal', 'beta', 'production');

-- CreateTable
CREATE TABLE "app_releases" (
    "id" UUID NOT NULL,
    "platform" "AppReleasePlatform" NOT NULL,
    "version_name" TEXT NOT NULL,
    "version_code" INTEGER NOT NULL,
    "track" "AppReleaseTrack" NOT NULL DEFAULT 'production',
    "status" "AppReleaseStatus" NOT NULL DEFAULT 'draft',
    "title" TEXT,
    "release_notes" TEXT,
    "download_url" TEXT,
    "file_asset_id" UUID,
    "file_name" TEXT,
    "file_size" INTEGER,
    "mime_type" TEXT,
    "checksum_sha256" TEXT,
    "min_supported_build" INTEGER,
    "is_mandatory" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "app_releases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "app_releases_platform_status_published_at_idx" ON "app_releases"("platform", "status", "published_at");

-- CreateIndex
CREATE INDEX "app_releases_platform_track_status_idx" ON "app_releases"("platform", "track", "status");

-- CreateIndex
CREATE INDEX "app_releases_version_code_idx" ON "app_releases"("version_code");
