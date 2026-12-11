import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient as SqlitePrismaClient } from '.prisma/monitor-client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

function isPostgresUrl(url: string) {
  return /^postgres(ql)?:\/\//i.test(url);
}

async function loadPostgresMonitorPrismaClient(): Promise<any> {
  // Dynamic import so non-postgres deployments don't need the generated postgres client.
  const moduleName = '.prisma/monitor-postgres-client';
  const mod: any = await import(moduleName);
  return mod.PrismaClient;
}

@Injectable()
export class MonitorPrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonitorPrismaService.name);
  private client: any = null;
  private cleanup: (() => Promise<void>) | null = null;
  private readonly url: string;
  private initPromise: Promise<void> | null = null;

  // Model delegates (DbAdapter accesses client[model] at call time).
  get monitorUser() { return this.client?.monitorUser; }
  get monitorSession() { return this.client?.monitorSession; }

  constructor(config: ConfigService) {
    const configured = (
      config.get<string>('monitor.databaseUrl') ||
      config.get<string>('monitorAuth.databaseUrl') ||
      ''
    ).trim();
    // Vercel/serverless filesystem is read-only except /tmp.
    const fallback = process.env.VERCEL ? 'file:/tmp/monitor.db' : 'file:./monitor.db';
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
  }

  async ensureReady() {
    if (!this.initPromise) this.initPromise = this.init();
    return this.initPromise;
  }

  async onModuleInit() {
    await this.ensureReady();
  }

  private async init() {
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

  async onModuleDestroy() {
    if (this.client?.$disconnect) await this.client.$disconnect().catch(() => undefined);
    if (this.cleanup) await this.cleanup().catch(() => undefined);
  }

  private async ensureSqliteSchema() {
    // Fresh serverless /tmp DBs have no tables. Keep SQL aligned with prisma/monitor.schema.prisma.
    await this.client.$executeRawUnsafe(`PRAGMA journal_mode = WAL;`);
    await this.client.$executeRawUnsafe(`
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
    await this.client.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "monitor_users_email_key" ON "monitor_users"("email");
    `);
    await this.client.$executeRawUnsafe(`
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
    await this.client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "monitor_sessions_user_id_idx" ON "monitor_sessions"("user_id");
    `);
  }

  private async ensurePostgresSchema() {
    // Postgres-safe DDL bootstrap for managed DBs. Keep aligned with prisma/monitor.postgres.schema.prisma.
    await this.client.$executeRawUnsafe(`
      DO $$ BEGIN
        CREATE TYPE "MonitorRole" AS ENUM ('admin', 'system_admin');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);
    await this.client.$executeRawUnsafe(`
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
    await this.client.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "monitor_users_email_key" ON "monitor_users"("email");
    `);
    await this.client.$executeRawUnsafe(`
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
    await this.client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "monitor_sessions_user_id_idx" ON "monitor_sessions"("user_id");
    `);
  }
}
