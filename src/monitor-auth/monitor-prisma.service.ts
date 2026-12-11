import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '.prisma/monitor-client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';

@Injectable()
export class MonitorPrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(config: ConfigService) {
    const configured = (
      config.get<string>('monitor.databaseUrl') ||
      config.get<string>('monitorAuth.databaseUrl') ||
      ''
    ).trim();
    // Vercel/serverless filesystem is read-only except /tmp.
    const fallback = process.env.VERCEL ? 'file:/tmp/monitor.db' : 'file:./monitor.db';
    let url = configured || fallback;
    if (process.env.VERCEL && /^file:\.?\/?(?!\/tmp\/)/i.test(url)) {
      const name = url.split('/').pop()?.replace(/[^a-zA-Z0-9._-]/g, '_') || 'monitor.db';
      url = `file:/tmp/${name}`;
    }
    const adapter = new PrismaBetterSqlite3({ url });
    super({ adapter });
  }

  async onModuleInit() {
    await this.$connect();
    await this.ensureSqliteSchema();
  }

  async onModuleDestroy() { await this.$disconnect(); }

  private async ensureSqliteSchema() {
    // Fresh serverless /tmp DBs have no tables. Keep SQL aligned with prisma/monitor.schema.prisma.
    await this.$executeRawUnsafe(`PRAGMA journal_mode = WAL;`);
    await this.$executeRawUnsafe(`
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
    await this.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "monitor_users_email_key" ON "monitor_users"("email");
    `);
    await this.$executeRawUnsafe(`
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
    await this.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "monitor_sessions_user_id_idx" ON "monitor_sessions"("user_id");
    `);
  }
}
