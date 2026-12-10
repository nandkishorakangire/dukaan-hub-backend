import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { StorageService } from '../storage/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { RequestStatsService } from './request-stats.service';
import { AdminPersonalPrismaService } from '../admin-personal/admin-personal-prisma.service';
import { AdminPersonalService } from '../admin-personal/admin-personal.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Public() // bypass main app JWT guard; MonitorAuthGuard enforces monitor auth
@UseGuards(MonitorAuthGuard)
@Controller('monitor')
export class MonitorController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: RequestStatsService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly adminPersonalDb: AdminPersonalPrismaService,
    private readonly adminPersonalService: AdminPersonalService,
  ) {}

  @Get('status')
  async status() {
    let database: 'up' | 'down' = 'down';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      database = 'up';
    } catch {
      database = 'down';
    }

    const analytics = this.stats.snapshot();

    return {
      status: database === 'up' && analytics.failures === 0 ? 'ok' : 'degraded',
      database,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version ?? '1.0.0',
      system: {
        memory: process.memoryUsage(),
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        pid: process.pid,
      },
      analytics,
    };
  }

  @Get('health')
  async healthCheck() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', database: 'up' };
    } catch {
      return { status: 'degraded', database: 'down' };
    }
  }

  @Get('database')
  async databaseStatus() {
    const started = Date.now();
    const redactUrl = (raw?: string) => {
      if (!raw) return null;
      try {
        const u = new URL(raw);
        const db = u.pathname.replace(/^\//, '') || null;
        const schema = u.searchParams.get('schema');
        return {
          provider: 'postgresql',
          host: u.hostname || null,
          port: u.port ? Number(u.port) : null,
          database: db,
          schema: schema || null,
          sslmode: u.searchParams.get('sslmode'),
          user: u.username ? '***' : null,
          pooled_hint: /pooler|pgbouncer|neon\.tech/i.test(u.hostname) || u.searchParams.get('pgbouncer') === 'true',
        };
      } catch {
        return { provider: 'postgresql', host: null, port: null, database: null, schema: null, sslmode: null, user: null, pooled_hint: false };
      }
    };

    const envNameUsed = (names: string[]) => names.find((n) => (process.env[n] || '').trim().length > 0) || null;
    const runtimeAlias = envNameUsed(['DATABASE_URL_POOLED', 'POSTGRES_PRISMA_URL', 'PRISMA_DATABASE_URL', 'DATABASE_URL', 'SUPABASE_DATABASE_URL', 'SUPABASE_DB_URL', 'SUPABASE_POSTGRES_URL', 'POSTGRES_URL', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL_UNPOOLED']);
    const directAlias = envNameUsed(['DIRECT_DATABASE_URL', 'POSTGRES_URL_NON_POOLING', 'DATABASE_URL_UNPOOLED', 'DATABASE_URL', 'SUPABASE_DATABASE_URL', 'SUPABASE_DB_URL', 'SUPABASE_POSTGRES_URL', 'POSTGRES_URL']);
    const backupAlias = envNameUsed(['SUPABASE_BACKUP_DATABASE_URL']);

    const config = {
      runtime_url_configured: !!(process.env.DATABASE_URL || '').trim(),
      direct_url_configured: !!(process.env.DIRECT_DATABASE_URL || '').trim(),
      backup_url_configured: !!backupAlias,
      runtime_env: runtimeAlias,
      direct_env: directAlias,
      backup_env: backupAlias,
      supported_providers: ['postgresql', 'supabase-postgres', 'vercel-postgres-neon', 'vercel-prisma-postgres'],
      orm: { name: 'prisma', version: '6.19.3' },
    };

    let status: 'up' | 'down' = 'down';
    let latency_ms: number | null = null;
    let server: any = null;
    let size: any = null;
    let migrations: any = null;
    let tables: any = null;
    let error: string | null = null;

    try {
      const pingStart = Date.now();
      await this.prisma.$queryRaw`SELECT 1`;
      latency_ms = Date.now() - pingStart;
      status = 'up';

      const [versionRows, dbRows, sizeRows, migrationRows, tableRows] = await Promise.all([
        this.prisma.$queryRawUnsafe<any[]>(`SELECT version() as version, current_database() as database, current_schema() as schema, current_user as db_user, now() as server_time, current_setting('TimeZone') as timezone`),
        this.prisma.$queryRawUnsafe<any[]>(`SELECT inet_server_addr()::text as server_addr, inet_server_port() as server_port`),
        this.prisma.$queryRawUnsafe<any[]>(`SELECT pg_database_size(current_database())::bigint as bytes, pg_size_pretty(pg_database_size(current_database())) as pretty`),
        this.prisma.$queryRawUnsafe<any[]>(`SELECT COUNT(*)::int as applied_count, MAX(finished_at) as last_applied_at, MAX(migration_name) as last_migration FROM _prisma_migrations WHERE finished_at IS NOT NULL`).catch(() => []),
        this.prisma.$queryRawUnsafe<any[]>(`SELECT relname as name, n_live_tup::bigint as rows_estimate FROM pg_stat_user_tables ORDER BY n_live_tup DESC LIMIT 12`).catch(() => []),
      ]);

      const v = versionRows?.[0] || {};
      const d = dbRows?.[0] || {};
      const sz = sizeRows?.[0] || {};
      const m = migrationRows?.[0] || {};
      server = {
        version: v.version || null,
        database: v.database || null,
        schema: v.schema || null,
        server_time: v.server_time || null,
        timezone: v.timezone || null,
        server_addr: d.server_addr || null,
        server_port: d.server_port || null,
      };
      size = { bytes: sz.bytes != null ? Number(sz.bytes) : null, pretty: sz.pretty || null };
      migrations = {
        applied_count: m.applied_count ?? null,
        last_applied_at: m.last_applied_at || null,
        last_migration: m.last_migration || null,
      };
      tables = (tableRows || []).map((t: any) => ({ name: t.name, rows_estimate: Number(t.rows_estimate ?? 0) }));
    } catch (e: any) {
      status = 'down';
      error = e?.message || String(e);
    }

    const runtime = (process.env.DATABASE_URL || '').trim();
    const direct = (process.env.DIRECT_DATABASE_URL || '').trim();

    // Admin personal DB (separate). Supports single-store or primary+replica.
    const adminPersonal: any = {
      primary: { provider: this.adminPersonalDb.primaryProvider, ok: false },
      replica: this.adminPersonalDb.replicaEnabled
        ? { enabled: true, provider: this.adminPersonalDb.replicaProvider, ok: false }
        : { enabled: false },
      strategy: this.adminPersonalDb.replicaEnabled ? 'primary-managed-postgres-with-local-sqlite-replica' : 'single-store',
      sync: {
        enabled: !!(this.adminPersonalDb.replicaEnabled && this.adminPersonalDb.replica),
        intervalMinutes: Number(this.config.get('adminPersonal.syncIntervalMinutes') ?? 1440),
        mode: 'two-way-merge-no-delete (last-updated-wins)',
        lastResult: this.adminPersonalService.getLastSyncResult(),
      },
    };
    try { await (this.adminPersonalDb.primary as any).$queryRaw`SELECT 1`; adminPersonal.primary.ok = true; } catch (e: any) { adminPersonal.primary.error = e?.message || String(e); }
    if (this.adminPersonalDb.replica) {
      try { await (this.adminPersonalDb.replica as any).$queryRaw`SELECT 1`; adminPersonal.replica.ok = true; } catch (e: any) { adminPersonal.replica.error = e?.message || String(e); }
    }

    return {
      status,
      latency_ms,
      checked_at: new Date().toISOString(),
      connection: redactUrl(runtime),
      direct_connection: redactUrl(direct),
      config,
      server,
      size,
      migrations,
      tables,
      replication_backup: {
        configured: !!backupAlias,
        env: backupAlias,
        note: backupAlias ? 'Backup DB URL is configured (env name only). Replication itself is managed at DB level.' : 'No backup DB URL configured. See docs/DB_REPLICATION_BACKUP.md.',
      },
      admin_personal: adminPersonal,
      error,
      took_ms: Date.now() - started,
    };
  }

  @Get('storage')
  async storageStatus() {
    const storage = this.storage.getStatusReport();
    let mediaAssets: any = { status: 'unknown' };
    try {
      const [total, active, deleted, quarantined, missingUrl, byVisibility, byKind] = await Promise.all([
        this.prisma.mediaAsset.count(),
        this.prisma.mediaAsset.count({ where: { status: 'active' } }),
        this.prisma.mediaAsset.count({ where: { status: 'deleted' } }),
        this.prisma.mediaAsset.count({ where: { status: 'quarantined' } }),
        this.prisma.mediaAsset.count({ where: { status: 'active', url: null } }),
        this.prisma.mediaAsset.groupBy({ by: ['visibility'], _count: { _all: true } }).catch(() => []),
        this.prisma.mediaAsset.groupBy({ by: ['kind'], _count: { _all: true } }).catch(() => []),
      ]);
      const alerts: string[] = [];
      if (quarantined > 0) alerts.push(`quarantined_assets:${quarantined}`);
      if (missingUrl > 0) alerts.push(`active_assets_missing_url:${missingUrl}`);
      if (deleted > 100) alerts.push(`deleted_assets_pending_cleanup:${deleted}`);
      mediaAssets = { status: alerts.length ? 'warning' : 'ok', total, active, deleted, quarantined, activeMissingUrl: missingUrl, byVisibility, byKind, alerts };
    } catch (err: any) {
      mediaAssets = { status: 'error', message: err?.message || String(err) };
    }
    return { ...storage, mediaAssets };
  }
}
