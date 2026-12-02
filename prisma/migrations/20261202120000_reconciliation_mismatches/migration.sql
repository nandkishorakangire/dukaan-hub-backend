-- CreateEnum
CREATE TYPE "ReconciliationMismatchStatus" AS ENUM ('open', 'auto_fixed', 'suggested', 'manual_review', 'resolved', 'ignored');

-- CreateTable
CREATE TABLE "reconciliation_mismatches" (
    "id" UUID NOT NULL,
    "order_id" UUID,
    "payment_id" UUID,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'medium',
    "status" "ReconciliationMismatchStatus" NOT NULL DEFAULT 'open',
    "source_of_truth" TEXT DEFAULT 'db',
    "details" JSONB,
    "resolution_note" TEXT,
    "resolved_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "reconciliation_mismatches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reconciliation_mismatches_status_idx" ON "reconciliation_mismatches"("status");
CREATE INDEX "reconciliation_mismatches_order_id_idx" ON "reconciliation_mismatches"("order_id");
CREATE INDEX "reconciliation_mismatches_payment_id_idx" ON "reconciliation_mismatches"("payment_id");
CREATE INDEX "reconciliation_mismatches_created_at_idx" ON "reconciliation_mismatches"("created_at");
