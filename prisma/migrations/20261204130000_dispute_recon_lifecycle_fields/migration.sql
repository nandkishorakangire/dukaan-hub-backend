-- AlterEnum
ALTER TYPE "DisputeStatus" ADD VALUE IF NOT EXISTS 'recovery_pending';
ALTER TYPE "DisputeStatus" ADD VALUE IF NOT EXISTS 'recovery_in_progress';
ALTER TYPE "DisputeStatus" ADD VALUE IF NOT EXISTS 'recovered';

-- AlterEnum
ALTER TYPE "ReconciliationMismatchStatus" ADD VALUE IF NOT EXISTS 'investigating';
ALTER TYPE "ReconciliationMismatchStatus" ADD VALUE IF NOT EXISTS 'hold';
ALTER TYPE "ReconciliationMismatchStatus" ADD VALUE IF NOT EXISTS 'rejected';

-- AlterTable disputes
ALTER TABLE "disputes" ADD COLUMN IF NOT EXISTS "penalty_amount" DECIMAL(12,2);
ALTER TABLE "disputes" ADD COLUMN IF NOT EXISTS "recovery_amount" DECIMAL(12,2);
ALTER TABLE "disputes" ADD COLUMN IF NOT EXISTS "recovery_status" TEXT;
ALTER TABLE "disputes" ADD COLUMN IF NOT EXISTS "manual_refund_link" TEXT;
ALTER TABLE "disputes" ADD COLUMN IF NOT EXISTS "assigned_to_id" UUID;
ALTER TABLE "disputes" ADD COLUMN IF NOT EXISTS "notes" TEXT;
CREATE INDEX IF NOT EXISTS "disputes_assigned_to_id_idx" ON "disputes"("assigned_to_id");

-- AlterTable reconciliation_mismatches
ALTER TABLE "reconciliation_mismatches" ADD COLUMN IF NOT EXISTS "notes" TEXT;
ALTER TABLE "reconciliation_mismatches" ADD COLUMN IF NOT EXISTS "action_note" TEXT;
ALTER TABLE "reconciliation_mismatches" ADD COLUMN IF NOT EXISTS "assigned_to_id" UUID;
ALTER TABLE "reconciliation_mismatches" ADD COLUMN IF NOT EXISTS "is_hold" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "reconciliation_mismatches" ADD COLUMN IF NOT EXISTS "flag" TEXT;
CREATE INDEX IF NOT EXISTS "reconciliation_mismatches_assigned_to_id_idx" ON "reconciliation_mismatches"("assigned_to_id");
