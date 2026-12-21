import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient as SqlitePrismaClient } from '.prisma/monitor-client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { MONITOR_LOCAL_DATABASE_URL, MONITOR_VERCEL_DATABASE_URL } from '../config/db-defaults';

function isPostgresUrl(url: string) {
  return /^postgres(ql)?:\/\//i.test(url);
}

async function loadPostgresMonitorPrismaClient(): Promise<any> {
  // @ts-ignore - generated client (generated in postinstall/prisma:generate:all)
  const mod: any = await import('.prisma/monitor-postgres-client');
  return mod.PrismaClient;
}

@Injectable()
export class MonitorPrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonitorPrismaService.name);
  private client: any = null;
  private cleanup: (() => Promise<void>) | null = null;
  private localClient: any = null;
  private localCleanup: (() => Promise<void>) | null = null;
  private readonly url: string;
  private readonly localUrl: string;
  private initPromise: Promise<void> | null = null;

  // Model delegates (DbAdapter accesses client[model] at call time).
  get monitorUser() { return this.client?.monitorUser; }
  get monitorSession() { return this.client?.monitorSession; }
  get localMonitorUser() { return this.localClient?.monitorUser; }
  get localMonitorSession() { return this.localClient?.monitorSession; }
  get hasLocal() { return !!this.localClient; }

  constructor(config: ConfigService) {
    const configured = (
      config.get<string>('monitor.databaseUrl') ||
      config.get<string>('monitorAuth.databaseUrl') ||
      ''
    ).trim();
    // Vercel/serverless filesystem is read-only except /tmp.
    const fallback = process.env.VERCEL ? MONITOR_VERCEL_DATABASE_URL : MONITOR_LOCAL_DATABASE_URL;
    let url = configured || fallback;
    const isSqliteUrl = !isPostgresUrl(url);
    if (process.env.VERCEL && isSqliteUrl) {
      const isTmp = /^file:\/tmp\/[^/]+$/i.test(url) || /^\/tmp\/[^/]+$/i.test(url);
      if (!isTmp) {
        const raw = url.replace(/^file:/i, '');
        const name = raw.split('/').pop()?.replace(/[^a-zA-Z0-9._-]/g, '_') || 'monitor.db';
        url = `file:/tmp/${name}`;
      }
    }
    this.url = url;

    const localConfigured = (
      config.get<string>('monitorAuth.localDatabaseUrl') ||
      process.env.MONITOR_LOCAL_DATABASE_URL ||
      ''
    ).trim();
    this.localUrl = localConfigured && localConfigured !== url ? localConfigured : '';
  }

  async ensureReady() {
    if (!this.initPromise) this.initPromise = this.init();
    return this.initPromise;
  }

  async onModuleInit() {
    await this.ensureReady();
  }

  private async init() {
    await this.initPrimary();
    await this.initLocal();
  }

  private async initPrimary() {
    if (isPostgresUrl(this.url)) {
      const PostgresPrismaClient = await loadPostgresMonitorPrismaClient();
      const pool = new Pool({ connectionString: this.url });
      const adapter = new PrismaPg(pool);
      this.client = new PostgresPrismaClient({ adapter });
      this.cleanup = async () => { await pool.end().catch(() => undefined); };
      await this.client.$connect();
      await this.ensurePostgresSchema();
      this.logger.log('Monitor DB ready (postgres)');
    } else {
      const adapter = new PrismaBetterSqlite3({ url: this.url });
      this.client = new SqlitePrismaClient({ adapter });
      await this.client.$connect();
      await this.ensureSqliteSchema();
      this.logger.log(`Monitor DB ready (sqlite: ${this.url})`);
    }
  }

  private async initLocal() {
    if (!this.localUrl) return;
    try {
      if (isPostgresUrl(this.localUrl)) {
        const PostgresPrismaClient = await loadPostgresMonitorPrismaClient();
        const pool = new Pool({ connectionString: this.localUrl });
        const adapter = new PrismaPg(pool);
        this.localClient = new PostgresPrismaClient({ adapter });
        this.localCleanup = async () => { await pool.end().catch(() => undefined); };
        await this.localClient.$connect();
        await this.ensurePostgresSchema(this.localClient);
        this.logger.log('Monitor local DB ready (postgres)');
      } else {
        const adapter = new PrismaBetterSqlite3({ url: this.localUrl });
        this.localClient = new SqlitePrismaClient({ adapter });
        await this.localClient.$connect();
        await this.ensureSqliteSchema(this.localClient);
        this.logger.log(`Monitor local DB ready (sqlite: ${this.localUrl})`);
      }
    } catch (e: any) {
      this.logger.warn(`Monitor local DB init failed: ${e?.message || e}`);
      this.localClient = null;
    }
  }

  async onModuleDestroy() {
    if (this.client?.$disconnect) await this.client.$disconnect().catch(() => undefined);
    if (this.cleanup) await this.cleanup().catch(() => undefined);
    if (this.localClient?.$disconnect) await this.localClient.$disconnect().catch(() => undefined);
    if (this.localCleanup) await this.localCleanup().catch(() => undefined);
  }

  private async ensureSqliteSchema(client: any = this.client) {
    // Fresh serverless /tmp DBs have no tables. Keep SQL aligned with prisma/monitor/monitor.schema.prisma.
    await client.$executeRawUnsafe(`PRAGMA journal_mode = WAL;`);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "monitor_users" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "email" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "password_hash" TEXT NOT NULL,
        "role" TEXT NOT NULL DEFAULT 'admin',
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "last_login_at" DATETIME,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "monitor_users_email_key" ON "monitor_users"("email");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "monitor_sessions" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "user_id" TEXT NOT NULL,
        "refresh_hash" TEXT NOT NULL,
        "expires_at" DATETIME NOT NULL,
        "revoked_at" DATETIME,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "ip" TEXT,
        "user_agent" TEXT,
        FOREIGN KEY ("user_id") REFERENCES "monitor_users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "monitor_sessions_user_id_idx" ON "monitor_sessions"("user_id");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "monitor_shell_sessions" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "monitor_user_id" TEXT NOT NULL,
        "shell" TEXT NOT NULL,
        "cwd" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'active',
        "pid" INTEGER,
        "exit_code" INTEGER,
        "signal" TEXT,
        "last_output_seq" INTEGER NOT NULL DEFAULT 0,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "last_activity_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "ended_at" DATETIME
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "monitor_shell_sessions_monitor_user_id_updated_at_idx"
      ON "monitor_shell_sessions"("monitor_user_id", "updated_at");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "monitor_shell_session_outputs" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "session_id" TEXT NOT NULL,
        "seq" INTEGER NOT NULL,
        "data" TEXT NOT NULL,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY ("session_id") REFERENCES "monitor_shell_sessions" ("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "monitor_shell_session_outputs_session_id_seq_idx"
      ON "monitor_shell_session_outputs"("session_id", "seq");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "monitor_managed_services" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "name" TEXT NOT NULL,
        "slug" TEXT NOT NULL,
        "runtime" TEXT NOT NULL,
        "enabled" BOOLEAN NOT NULL DEFAULT true,
        "host" TEXT,
        "working_directory" TEXT,
        "service_name" TEXT,
        "command" TEXT,
        "args_json" TEXT,
        "env_json" TEXT,
        "port" INTEGER,
        "health_url" TEXT,
        "log_command" TEXT,
        "stop_command" TEXT,
        "restart_command" TEXT,
        "start_command" TEXT,
        "kill_command" TEXT,
        "config_json" TEXT,
        "tags_json" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "monitor_managed_services_slug_key" ON "monitor_managed_services"("slug");`);
    await client.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "monitor_managed_services_runtime_enabled_idx" ON "monitor_managed_services"("runtime", "enabled");`);
    await client.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "monitor_service_metric_snapshots" ("id" TEXT NOT NULL PRIMARY KEY, "service_id" TEXT, "host" TEXT, "cpu_load_1" REAL, "mem_used_pct" REAL, "status_ok" BOOLEAN, "payload_json" TEXT, "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);`);
    await client.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "monitor_service_metric_snapshots_service_id_created_at_idx" ON "monitor_service_metric_snapshots"("service_id","created_at");`);
    await client.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "monitor_service_action_approvals" ("id" TEXT NOT NULL PRIMARY KEY, "service_id" TEXT NOT NULL, "action" TEXT NOT NULL, "requested_by" TEXT NOT NULL, "approved_by" TEXT, "status" TEXT NOT NULL DEFAULT 'pending', "reason" TEXT, "payload_json" TEXT, "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP);`);
    await client.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "monitor_service_action_approvals_service_id_status_created_at_idx" ON "monitor_service_action_approvals"("service_id","status","created_at");`);
  }

  private async ensurePostgresSchema(client: any = this.client) {
    // Postgres-safe DDL bootstrap for managed DBs. Keep aligned with prisma/monitor.schema.prisma.
    await client.$executeRawUnsafe(`
      DO $$ BEGIN
        CREATE TYPE "MonitorRole" AS ENUM ('admin', 'system_admin');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "monitor_users" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "email" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "password_hash" TEXT NOT NULL,
        "role" "MonitorRole" NOT NULL DEFAULT 'admin',
        "is_active" BOOLEAN NOT NULL DEFAULT true,
        "last_login_at" TIMESTAMPTZ(6),
        "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "monitor_users_email_key" ON "monitor_users"("email");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "monitor_sessions" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "user_id" TEXT NOT NULL,
        "refresh_hash" TEXT NOT NULL,
        "expires_at" TIMESTAMPTZ(6) NOT NULL,
        "revoked_at" TIMESTAMPTZ(6),
        "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "ip" TEXT,
        "user_agent" TEXT,
        CONSTRAINT "monitor_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "monitor_users"("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "monitor_sessions_user_id_idx" ON "monitor_sessions"("user_id");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "monitor_shell_sessions" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "monitor_user_id" TEXT NOT NULL,
        "shell" TEXT NOT NULL,
        "cwd" TEXT NOT NULL,
        "status" TEXT NOT NULL DEFAULT 'active',
        "pid" INTEGER,
        "exit_code" INTEGER,
        "signal" TEXT,
        "last_output_seq" INTEGER NOT NULL DEFAULT 0,
        "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "last_activity_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "ended_at" TIMESTAMPTZ(6)
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "monitor_shell_sessions_monitor_user_id_updated_at_idx"
      ON "monitor_shell_sessions"("monitor_user_id", "updated_at");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "monitor_shell_session_outputs" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "session_id" TEXT NOT NULL,
        "seq" INTEGER NOT NULL,
        "data" TEXT NOT NULL,
        "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "monitor_shell_session_outputs_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "monitor_shell_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "monitor_shell_session_outputs_session_id_seq_idx"
      ON "monitor_shell_session_outputs"("session_id", "seq");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "monitor_managed_services" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "name" TEXT NOT NULL,
        "slug" TEXT NOT NULL,
        "runtime" TEXT NOT NULL,
        "enabled" BOOLEAN NOT NULL DEFAULT true,
        "host" TEXT,
        "working_directory" TEXT,
        "service_name" TEXT,
        "command" TEXT,
        "args_json" TEXT,
        "env_json" TEXT,
        "port" INTEGER,
        "health_url" TEXT,
        "log_command" TEXT,
        "stop_command" TEXT,
        "restart_command" TEXT,
        "start_command" TEXT,
        "kill_command" TEXT,
        "config_json" TEXT,
        "tags_json" TEXT,
        "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.$executeRawUnsafe(`CREATE UNIQUE INDEX IF NOT EXISTS "monitor_managed_services_slug_key" ON "monitor_managed_services"("slug");`);
    await client.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "monitor_managed_services_runtime_enabled_idx" ON "monitor_managed_services"("runtime", "enabled");`);
    await client.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "monitor_service_metric_snapshots" ("id" TEXT NOT NULL PRIMARY KEY, "service_id" TEXT, "host" TEXT, "cpu_load_1" DOUBLE PRECISION, "mem_used_pct" DOUBLE PRECISION, "status_ok" BOOLEAN, "payload_json" TEXT, "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP);`);
    await client.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "monitor_service_metric_snapshots_service_id_created_at_idx" ON "monitor_service_metric_snapshots"("service_id","created_at");`);
    await client.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "monitor_service_action_approvals" ("id" TEXT NOT NULL PRIMARY KEY, "service_id" TEXT NOT NULL, "action" TEXT NOT NULL, "requested_by" TEXT NOT NULL, "approved_by" TEXT, "status" TEXT NOT NULL DEFAULT 'pending', "reason" TEXT, "payload_json" TEXT, "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP);`);
    await client.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "monitor_service_action_approvals_service_id_status_created_at_idx" ON "monitor_service_action_approvals"("service_id","status","created_at");`);
  }
}
