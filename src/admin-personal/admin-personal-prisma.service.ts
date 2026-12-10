import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient as SqlitePrismaClient } from '.prisma/admin-personal-client';
import { PrismaClient as PostgresPrismaClient } from '.prisma/admin-personal-postgres-client';

type AdminPersonalClient = SqlitePrismaClient;

function isPostgresUrl(url: string) {
  return /^postgres(ql)?:\/\//i.test(url);
}

function makeClient(url: string): AdminPersonalClient {
  return (
    isPostgresUrl(url)
      ? new PostgresPrismaClient({ datasources: { db: { url } } })
      : new SqlitePrismaClient({ datasources: { db: { url } } })
  ) as unknown as AdminPersonalClient;
}

@Injectable()
export class AdminPersonalPrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AdminPersonalPrismaService.name);

  /** Primary store (source of truth). Prefer managed Postgres in multi-instance deployments. */
  public readonly primary: AdminPersonalClient;
  /** Optional local replica (e.g. SQLite file). Used for read fallback / local copy. */
  public readonly replica: AdminPersonalClient | null;

  public readonly primaryProvider: 'sqlite' | 'postgresql';
  public readonly replicaProvider: 'sqlite' | 'postgresql' | null;
  public readonly replicaEnabled: boolean;

  constructor(config: ConfigService) {
    const primaryUrl = config.get<string>('adminPersonal.primaryDatabaseUrl') || config.get<string>('adminPersonal.databaseUrl') || 'file:./admin-personal.db';
    const replicaUrl = (config.get<string>('adminPersonal.replicaDatabaseUrl') || '').trim();
    const replicaEnabled = !!config.get<boolean>('adminPersonal.replicaEnabled') && !!replicaUrl && replicaUrl !== primaryUrl;

    this.primaryProvider = isPostgresUrl(primaryUrl) ? 'postgresql' : 'sqlite';
    this.primary = makeClient(primaryUrl);

    this.replicaEnabled = replicaEnabled;
    this.replicaProvider = replicaEnabled ? (isPostgresUrl(replicaUrl) ? 'postgresql' : 'sqlite') : null;
    this.replica = replicaEnabled ? makeClient(replicaUrl) : null;
  }

  /** Backward compat: primary client. */
  get client() {
    return this.primary;
  }

  get provider() {
    return this.primaryProvider;
  }

  private async configureSqlite(client: AdminPersonalClient, label: string) {
    // Shared-volume SQLite safety: WAL improves reader/writer concurrency; busy_timeout reduces lock errors.
    // Use $queryRawUnsafe because some PRAGMA statements return rows in SQLite.
    try {
      await (client as any).$queryRawUnsafe(`PRAGMA journal_mode=WAL;`);
      await (client as any).$queryRawUnsafe(`PRAGMA synchronous=NORMAL;`);
      await (client as any).$queryRawUnsafe(`PRAGMA busy_timeout=5000;`);
      await (client as any).$queryRawUnsafe(`PRAGMA foreign_keys=ON;`);
    } catch (e: any) {
      this.logger.warn(`SQLite pragma setup failed for ${label}: ${e?.message || e}`);
    }
  }

  async onModuleInit() {
    await (this.primary as any).$connect();
    if (this.primaryProvider === 'sqlite') await this.configureSqlite(this.primary, 'primary');

    if (this.replica) {
      try {
        await (this.replica as any).$connect();
        if (this.replicaProvider === 'sqlite') await this.configureSqlite(this.replica, 'replica');
      } catch (e: any) {
        // Replica is optional; primary remains source of truth.
        this.logger.warn(`Admin personal replica DB connect failed (continuing with primary only): ${e?.message || e}`);
      }
    }
  }

  async onModuleDestroy() {
    await (this.primary as any).$disconnect().catch(() => undefined);
    if (this.replica) await (this.replica as any).$disconnect().catch(() => undefined);
  }
}
