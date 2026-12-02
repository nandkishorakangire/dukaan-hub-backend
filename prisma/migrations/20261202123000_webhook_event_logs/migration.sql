-- CreateTable
CREATE TABLE "webhook_event_logs" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_type" TEXT,
    "payload_hash" TEXT,
    "status" TEXT NOT NULL DEFAULT 'received',
    "error" TEXT,
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_event_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "webhook_event_logs_provider_event_id_key" ON "webhook_event_logs"("provider", "event_id");
CREATE INDEX "webhook_event_logs_provider_created_at_idx" ON "webhook_event_logs"("provider", "created_at");
