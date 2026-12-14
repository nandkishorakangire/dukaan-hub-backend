-- AlterTable
ALTER TABLE "ads" ADD COLUMN     "category" TEXT,
ADD COLUMN     "placement" TEXT;

-- CreateIndex
CREATE INDEX "ads_category_placement_idx" ON "ads"("category", "placement");
