-- AlterTable
ALTER TABLE "media_assets" ALTER COLUMN "owner_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "users" ADD COLUMN "avatar_asset_id" UUID;

-- AlterTable
ALTER TABLE "marketplaces" ADD COLUMN "logo_asset_id" UUID,
ADD COLUMN "banner_asset_id" UUID,
ADD COLUMN "payment_qr_asset_id" UUID;

-- AlterTable
ALTER TABLE "products" ADD COLUMN "image_asset_id" UUID;

-- AlterTable
ALTER TABLE "categories" ADD COLUMN "image_asset_id" UUID;

-- AlterTable
ALTER TABLE "ads" ADD COLUMN "poster_asset_id" UUID;

-- CreateIndex
CREATE INDEX "users_avatar_asset_id_idx" ON "users"("avatar_asset_id");
CREATE INDEX "marketplaces_logo_asset_id_idx" ON "marketplaces"("logo_asset_id");
CREATE INDEX "marketplaces_banner_asset_id_idx" ON "marketplaces"("banner_asset_id");
CREATE INDEX "marketplaces_payment_qr_asset_id_idx" ON "marketplaces"("payment_qr_asset_id");
CREATE INDEX "products_image_asset_id_idx" ON "products"("image_asset_id");
CREATE INDEX "categories_image_asset_id_idx" ON "categories"("image_asset_id");
CREATE INDEX "ads_poster_asset_id_idx" ON "ads"("poster_asset_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_avatar_asset_id_fkey" FOREIGN KEY ("avatar_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "marketplaces" ADD CONSTRAINT "marketplaces_logo_asset_id_fkey" FOREIGN KEY ("logo_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "marketplaces" ADD CONSTRAINT "marketplaces_banner_asset_id_fkey" FOREIGN KEY ("banner_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "marketplaces" ADD CONSTRAINT "marketplaces_payment_qr_asset_id_fkey" FOREIGN KEY ("payment_qr_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "products" ADD CONSTRAINT "products_image_asset_id_fkey" FOREIGN KEY ("image_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "categories" ADD CONSTRAINT "categories_image_asset_id_fkey" FOREIGN KEY ("image_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ads" ADD CONSTRAINT "ads_poster_asset_id_fkey" FOREIGN KEY ("poster_asset_id") REFERENCES "media_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
