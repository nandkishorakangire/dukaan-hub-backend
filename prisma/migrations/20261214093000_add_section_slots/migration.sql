-- CreateTable
CREATE TABLE "section_slots" (
    "id" UUID NOT NULL,
    "category" TEXT,
    "slot" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "section_slots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "section_slots_category_enabled_sort_order_idx" ON "section_slots"("category", "enabled", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "section_slots_category_slot_key" ON "section_slots"("category", "slot");
