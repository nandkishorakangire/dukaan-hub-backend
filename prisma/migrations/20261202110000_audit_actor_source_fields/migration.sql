-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "actor_type" TEXT DEFAULT 'admin';
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "source" TEXT DEFAULT 'api';
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "request_id" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "audit_logs_action_idx" ON "audit_logs"("action");
CREATE INDEX IF NOT EXISTS "audit_logs_actor_type_idx" ON "audit_logs"("actor_type");
