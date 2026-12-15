-- AlterTable
ALTER TABLE "products" ADD COLUMN "listing_type" TEXT NOT NULL DEFAULT 'product';
ALTER TABLE "products" ADD COLUMN "duration_minutes" INTEGER;

-- CreateIndex
CREATE INDEX "products_listing_type_idx" ON "products"("listing_type");
