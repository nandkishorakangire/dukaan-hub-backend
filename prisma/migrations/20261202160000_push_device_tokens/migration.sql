-- CreateTable
CREATE TABLE "push_device_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'expo',
    "device_id" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "push_device_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "push_device_tokens_user_id_token_key" ON "push_device_tokens"("user_id", "token");

-- CreateIndex
CREATE INDEX "push_device_tokens_user_id_enabled_idx" ON "push_device_tokens"("user_id", "enabled");

-- CreateIndex
CREATE INDEX "push_device_tokens_token_idx" ON "push_device_tokens"("token");
