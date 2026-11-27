-- Bind local accounts to verified Firebase identities and support one-time social nonces.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "firebase_uid" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "users_firebase_uid_key" ON "users"("firebase_uid");

CREATE TABLE IF NOT EXISTS "social_auth_challenges" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "nonce_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "social_auth_challenges_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "social_auth_challenges_nonce_hash_key" ON "social_auth_challenges"("nonce_hash");
CREATE INDEX IF NOT EXISTS "social_auth_challenges_expires_at_idx" ON "social_auth_challenges"("expires_at");
