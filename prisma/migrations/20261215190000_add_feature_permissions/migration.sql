-- CreateTable
CREATE TABLE "feature_permissions" (
    "id" UUID NOT NULL,
    "template_key" TEXT NOT NULL,
    "feature_key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feature_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "feature_permissions_template_key_feature_key_key" ON "feature_permissions"("template_key", "feature_key");
CREATE INDEX "feature_permissions_template_key_idx" ON "feature_permissions"("template_key");
