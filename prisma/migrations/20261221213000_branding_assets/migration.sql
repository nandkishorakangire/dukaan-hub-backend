-- CreateEnum
CREATE TYPE "BrandingAssetKind" AS ENUM ('icon', 'splash', 'adaptive_foreground', 'favicon');

-- CreateEnum
CREATE TYPE "BrandingAssetStatus" AS ENUM ('draft', 'published', 'archived');

-- CreateTable
CREATE TABLE "branding_assets" (
    "id" UUID NOT NULL,
    "kind" "BrandingAssetKind" NOT NULL,
    "label" TEXT NOT NULL,
    "festival" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "BrandingAssetStatus" NOT NULL DEFAULT 'draft',
    "asset_id" UUID,
    "url" TEXT,
    "mime_type" TEXT,
    "size" INTEGER,
    "metadata" JSONB,
    "created_by_id" UUID,
    "published_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branding_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_release_branding_assets" (
    "id" UUID NOT NULL,
    "release_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "role" "BrandingAssetKind",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_release_branding_assets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "branding_assets_kind_status_idx" ON "branding_assets"("kind", "status");

-- CreateIndex
CREATE INDEX "branding_assets_festival_idx" ON "branding_assets"("festival");

-- CreateIndex
CREATE INDEX "branding_assets_created_at_idx" ON "branding_assets"("created_at");

-- CreateIndex
CREATE INDEX "app_release_branding_assets_asset_id_idx" ON "app_release_branding_assets"("asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "app_release_branding_assets_release_id_asset_id_key" ON "app_release_branding_assets"("release_id", "asset_id");

-- AddForeignKey
ALTER TABLE "app_release_branding_assets" ADD CONSTRAINT "app_release_branding_assets_release_id_fkey" FOREIGN KEY ("release_id") REFERENCES "app_releases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "app_release_branding_assets" ADD CONSTRAINT "app_release_branding_assets_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "branding_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
