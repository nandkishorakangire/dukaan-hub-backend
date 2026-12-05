-- CreateTable
CREATE TABLE "pre_app_ads" (
    "id" UUID NOT NULL,
    "title" TEXT,
    "media_url" TEXT NOT NULL,
    "media_type" TEXT NOT NULL DEFAULT 'image',
    "sponsor_name" TEXT,
    "link_url" TEXT,
    "skip_after_ms" INTEGER,
    "frequency" TEXT NOT NULL DEFAULT 'every-cold-start',
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pre_app_ads_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pre_app_ads_is_active_sort_order_idx" ON "pre_app_ads"("is_active", "sort_order");

-- CreateIndex
CREATE INDEX "pre_app_ads_starts_at_ends_at_idx" ON "pre_app_ads"("starts_at", "ends_at");
