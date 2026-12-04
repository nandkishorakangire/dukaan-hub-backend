-- CreateEnum
CREATE TYPE "MediaVisibility" AS ENUM ('public', 'private');

-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('active', 'deleted', 'quarantined');

-- CreateEnum
CREATE TYPE "MediaKind" AS ENUM ('image', 'video', 'document');

-- CreateTable
CREATE TABLE "media_assets" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "filename" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "kind" "MediaKind" NOT NULL,
    "visibility" "MediaVisibility" NOT NULL DEFAULT 'public',
    "status" "MediaStatus" NOT NULL DEFAULT 'active',
    "storage_driver" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "url" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "media_assets_owner_id_created_at_idx" ON "media_assets"("owner_id", "created_at");

-- CreateIndex
CREATE INDEX "media_assets_path_idx" ON "media_assets"("path");

-- CreateIndex
CREATE INDEX "media_assets_visibility_status_idx" ON "media_assets"("visibility", "status");

-- CreateIndex
CREATE UNIQUE INDEX "media_assets_storage_driver_storage_key_key" ON "media_assets"("storage_driver", "storage_key");
