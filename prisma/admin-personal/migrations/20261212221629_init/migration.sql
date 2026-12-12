-- CreateTable
CREATE TABLE "admin_personal_profiles" (
    "id" TEXT NOT NULL,
    "monitor_user_id" TEXT NOT NULL,
    "display_name" TEXT,
    "bio" TEXT,
    "timezone" TEXT,
    "avatar_url" TEXT,
    "preferences_json" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_personal_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_personal_notes" (
    "id" TEXT NOT NULL,
    "monitor_user_id" TEXT NOT NULL,
    "profile_id" TEXT,
    "title" TEXT NOT NULL,
    "content" TEXT,
    "is_pinned" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_personal_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "admin_personal_profiles_monitor_user_id_key" ON "admin_personal_profiles"("monitor_user_id");

-- CreateIndex
CREATE INDEX "admin_personal_notes_monitor_user_id_idx" ON "admin_personal_notes"("monitor_user_id");

-- AddForeignKey
ALTER TABLE "admin_personal_notes" ADD CONSTRAINT "admin_personal_notes_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "admin_personal_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;
