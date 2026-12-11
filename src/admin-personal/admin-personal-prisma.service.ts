import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient as SqlitePrismaClient } from '.prisma/admin-personal-client';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

type AdminPersonalClient = SqlitePrismaClient;

function isPostgresUrl(url: string) {
  return /^postgres(ql)?:\/\//i.test(url);
}

function resolveSqliteUrlForRuntime(url: string) {
  // Vercel/serverless filesystem is read-only except /tmp.
  if (process.env.VERCEL && !isPostgresUrl(url)) {
    const isTmp = /^file:\/tmp\/[^/]+$/i.test(url) || /^\/tmp\/[^/]+$/i.test(url);
    if (!isTmp) {
      const raw = url.replace(/^file:/i, '');
      const name = raw.split('/').pop()?.replace(/[^a-zA-Z0-9._-]/g, '_') || 'admin-personal.db';
      return `file:/tmp/${name}`;
    }
  }
  return url;
}

async function loadPostgresPrismaClient(): Promise<any> {
  // Dynamic import so CI/builds that don't use managed Postgres don't need the generated postgres client.
  const moduleName = '.prisma/admin-personal-postgres-client';
  const mod: any = await import(moduleName);
  return mod.PrismaClient;
}

@Injectable()
export class AdminPersonalPrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AdminPersonalPrismaService.name);

  public enabled = false;
  /** Primary store (source of truth). Null when ADMIN_PERSONAL_DATABASE_URL is not configured. */
  public primary: AdminPersonalClient | null = null;
  /** Optional local replica (e.g. SQLite file). Used for read fallback / local copy. */
  public replica: AdminPersonalClient | null = null;
  public primaryDb: any = null;
  public replicaDb: any = null;

  public primaryProvider: 'sqlite' | 'postgresql' | null = null;
  public replicaProvider: 'sqlite' | 'postgresql' | null = null;
  public replicaEnabled = false;

  private readonly cleanupFns: Array<() => Promise<void>> = [];
  private readonly primaryUrl: string;
  private readonly replicaUrl: string;

  constructor(config: ConfigService) {
    this.primaryUrl = (config.get<string>('adminPersonal.databaseUrl') || '').trim();
    this.replicaUrl = (config.get<string>('adminPersonal.replicaDatabaseUrl') || '').trim();
  }

  private async makeClient(url: string): Promise<{ client: AdminPersonalClient; cleanup: () => Promise<void> }> {
    if (isPostgresUrl(url)) {
      const PostgresPrismaClient = await loadPostgresPrismaClient();
      const pool = new Pool({ connectionString: url });
      const adapter = new PrismaPg(pool);
      const client = new PostgresPrismaClient({ adapter }) as unknown as AdminPersonalClient;
      return { client, cleanup: async () => { await pool.end().catch(() => undefined); } };
    }
    const sqliteUrl = resolveSqliteUrlForRuntime(url);
    const adapter = new PrismaBetterSqlite3({ url: sqliteUrl });
    const client = new SqlitePrismaClient({ adapter }) as unknown as AdminPersonalClient;
    return { client, cleanup: async () => undefined };
  }

  async onModuleInit() {
    const primaryUrl = this.primaryUrl;
    const replicaUrl = this.replicaUrl;

    if (!primaryUrl) {
      this.enabled = false;
      this.logger.log('Admin-personal DB disabled (ADMIN_PERSONAL_DATABASE_URL not set)');
      return;
    }

    const primary = await this.makeClient(primaryUrl);
    this.enabled = true;
    this.primary = primary.client;
    this.cleanupFns.push(primary.cleanup);
    this.primaryProvider = isPostgresUrl(primaryUrl) ? 'postgresql' : 'sqlite';

    // Prevent duplicate work/connections when someone points replica to the same DB as primary.
    if (replicaUrl && replicaUrl !== primaryUrl) {
      const replica = await this.makeClient(replicaUrl);
      this.replica = replica.client;
      this.cleanupFns.push(replica.cleanup);
      this.replicaProvider = isPostgresUrl(replicaUrl) ? 'postgresql' : 'sqlite';
      this.replicaEnabled = true;
    } else {
      this.replica = null;
      this.replicaProvider = null;
      this.replicaEnabled = false;
    }

    await this.primary.$connect();
    if (this.replica) await this.replica.$connect();

    // Important: do NOT use P2021 table-exists probing on Postgres.
    // In a failed transaction, that error poisons the transaction and causes
    // "current transaction is aborted..." for subsequent commands.
    if (this.primaryProvider === 'sqlite') {
      await this.ensureSqliteSchema(this.primary);
    } else {
      await this.ensurePostgresSchema(this.primary);
    }

    if (this.replica) {
      if (this.replicaProvider === 'sqlite') {
        await this.ensureSqliteSchema(this.replica);
      } else {
        await this.ensurePostgresSchema(this.replica);
      }
    }

    this.logger.log(`Admin-personal DB ready (primary=${this.primaryProvider}${this.replica ? `, replica=${this.replicaProvider}` : ', replica=disabled'})`);
  }

  async onModuleDestroy() {
    if (this.primary) await this.primary.$disconnect().catch(() => undefined);
    if (this.replica) await this.replica.$disconnect().catch(() => undefined);
    await Promise.all(this.cleanupFns.map((fn) => fn().catch(() => undefined)));
  }

  private async ensureSqliteSchema(client: AdminPersonalClient) {
    // Ensure schema exists even when `prisma db push` was not run for this DB.
    // Keep SQL aligned with prisma/admin-personal.schema.prisma.
    await client.$executeRawUnsafe(`PRAGMA journal_mode = WAL;`);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "admin_personal_profiles" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "monitor_user_id" TEXT NOT NULL,
        "display_name" TEXT,
        "bio" TEXT,
        "timezone" TEXT,
        "avatar_url" TEXT,
        "preferences_json" TEXT,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "admin_personal_profiles_monitor_user_id_key"
      ON "admin_personal_profiles"("monitor_user_id");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "admin_personal_notes" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "monitor_user_id" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "body" TEXT,
        "tags_json" TEXT,
        "pinned" BOOLEAN NOT NULL DEFAULT false,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "admin_personal_notes_monitor_user_id_updated_at_idx"
      ON "admin_personal_notes"("monitor_user_id", "updated_at");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "admin_personal_vault_meta" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "monitor_user_id" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "cipher_hint" TEXT,
        "metadata_json" TEXT,
        "last_rotated_at" DATETIME,
        "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" DATETIME NOT NULL
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "admin_personal_vault_meta_monitor_user_id_updated_at_idx"
      ON "admin_personal_vault_meta"("monitor_user_id", "updated_at");
    `);
  }

  private async ensurePostgresSchema(client: AdminPersonalClient) {
    // Postgres-safe DDL bootstrap for fresh managed DBs.
    // Keep table/column names aligned with prisma/admin-personal.postgres.schema.prisma.
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "admin_personal_profiles" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "monitor_user_id" TEXT NOT NULL,
        "display_name" TEXT,
        "bio" TEXT,
        "timezone" TEXT,
        "avatar_url" TEXT,
        "preferences_json" JSONB,
        "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE UNIQUE INDEX IF NOT EXISTS "admin_personal_profiles_monitor_user_id_key"
      ON "admin_personal_profiles"("monitor_user_id");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "admin_personal_notes" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "monitor_user_id" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "body" TEXT,
        "tags_json" JSONB,
        "pinned" BOOLEAN NOT NULL DEFAULT false,
        "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "admin_personal_notes_monitor_user_id_updated_at_idx"
      ON "admin_personal_notes"("monitor_user_id", "updated_at");
    `);
    await client.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "admin_personal_vault_meta" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "monitor_user_id" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "cipher_hint" TEXT,
        "metadata_json" JSONB,
        "last_rotated_at" TIMESTAMPTZ(6),
        "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await client.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "admin_personal_vault_meta_monitor_user_id_updated_at_idx"
      ON "admin_personal_vault_meta"("monitor_user_id", "updated_at");
    `);
  }
}
