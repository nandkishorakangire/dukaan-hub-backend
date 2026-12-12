-- CreateEnum
CREATE TYPE "MonitorRole" AS ENUM ('admin', 'system_admin');

-- CreateTable
CREATE TABLE "monitor_users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "MonitorRole" NOT NULL DEFAULT 'admin',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "monitor_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitor_sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "refresh_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "monitor_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitor_shell_sessions" (
    "id" TEXT NOT NULL,
    "monitor_user_id" TEXT NOT NULL,
    "shell" TEXT NOT NULL,
    "cwd" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "pid" INTEGER,
    "exit_code" INTEGER,
    "signal" TEXT,
    "last_output_seq" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),

    CONSTRAINT "monitor_shell_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitor_shell_session_outputs" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "data" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "monitor_shell_session_outputs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "monitor_users_email_key" ON "monitor_users"("email");

-- CreateIndex
CREATE INDEX "monitor_sessions_user_id_idx" ON "monitor_sessions"("user_id");

-- CreateIndex
CREATE INDEX "monitor_shell_sessions_monitor_user_id_updated_at_idx" ON "monitor_shell_sessions"("monitor_user_id", "updated_at");

-- CreateIndex
CREATE INDEX "monitor_shell_session_outputs_session_id_seq_idx" ON "monitor_shell_session_outputs"("session_id", "seq");

-- AddForeignKey
ALTER TABLE "monitor_sessions" ADD CONSTRAINT "monitor_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "monitor_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitor_shell_session_outputs" ADD CONSTRAINT "monitor_shell_session_outputs_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "monitor_shell_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
