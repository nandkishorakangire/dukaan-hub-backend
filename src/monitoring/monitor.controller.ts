import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import { statfsSync } from 'node:fs';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { MonitorRoles } from '../monitor-auth/monitor-auth.decorators';
import { AuditService } from '../audit/audit.service';
import { IpBlocklistService } from './ip-blocklist.service';
import { CustomPoliciesService } from './custom-policies.service';
import { StorageService } from '../storage/storage.service';
import { DbService } from '../db/db.service';
import { RequestStatsService } from './request-stats.service';
import { AdminPersonalDbContext } from '../admin-personal/admin-personal-db-context';
import { AdminPersonalService } from '../admin-personal/admin-personal.service';
import { TelemetryService } from '../common/telemetry/telemetry.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Public() // bypass main app JWT guard; MonitorAuthGuard enforces monitor auth
@UseGuards(MonitorAuthGuard)
@Controller('monitor')
export class MonitorController {
  constructor(
    private readonly db: DbService,
    private readonly stats: RequestStatsService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly adminPersonalDb: AdminPersonalDbContext,
    private readonly adminPersonalService: AdminPersonalService,
    private readonly ipBlocklist: IpBlocklistService,
    private readonly audit: AuditService,
    private readonly customPolicies: CustomPoliciesService,
    private readonly telemetry: TelemetryService,
  ) {}

  @Get('status')
  async status() {
    let database: 'up' | 'down' = 'down';
    try {
      await this.db.$queryRaw`SELECT 1`;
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

  @Get('errors')
  async errors() {
    return {
      status: 'ok',
      generated_at: new Date().toISOString(),
      ...this.telemetry.snapshot(),
    };
  }

  @Get('activity-logs')
  async activityLogs(
    @Query('page') pageRaw = '1',
    @Query('limit') limitRaw = '20',
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
    @Query('actorId') actorId?: string,
    @Query('actorType') actorType?: string,
    @Query('source') source?: string,
    @Query('action') action?: string,
    @Query('requestId') requestId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    const page = Math.max(1, Number(pageRaw) || 1);
    const limit = Math.min(100, Math.max(1, Number(limitRaw) || 20));
    const where: Record<string, unknown> = {
      ...(entityType ? { entity_type: entityType } : {}),
      ...(entityId ? { entity_id: entityId } : {}),
      ...(actorId ? { actor_id: actorId } : {}),
      ...(actorType ? { actor_type: actorType } : {}),
      ...(source ? { source } : {}),
      ...(action ? { action: { contains: action, mode: 'insensitive' } } : {}),
      ...(requestId ? { request_id: requestId } : {}),
      ...(dateFrom || dateTo
        ? {
            created_at: {
              ...(dateFrom ? { gte: new Date(dateFrom) } : {}),
              ...(dateTo ? { lte: new Date(dateTo) } : {}),
            },
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      this.db.findMany('auditLog', {
        where,
        orderBy: { created_at: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.db.count('auditLog', { where }),
    ]);
    return { data, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  /**
   * Persistent analytics derived from audit_logs (the activity trail), so
   * trends survive restarts/serverless cold starts — unlike the in-memory
   * request stats on /monitor/status.
   */
  @Get('analytics')
  async analytics(@Query('hours') hoursRaw = '24', @Query('bucket') bucketRaw = 'hour') {
    const hours = Math.min(72, Math.max(1, Math.floor(Number(hoursRaw) || 24)));
    const bucket = bucketRaw === 'minute' ? 'minute' : 'hour';
    const generatedAt = new Date().toISOString();
    try {
      const [seriesRows, statusRows, ipRows, failedAuthRows, actorRows, actionRows] = await Promise.all([
        this.db.$queryRawUnsafe<any[]>(
          `SELECT date_trunc('${bucket}', created_at) AS bucket, COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE details->>'outcome' = 'failure')::int AS failures,
             COUNT(*) FILTER (WHERE CASE WHEN details->>'status_code' ~ '^[0-9]+$' THEN (details->>'status_code')::int END >= 500)::int AS server_errors,
             COALESCE(AVG((details->>'duration_ms')::double precision), 0) AS avg_duration_ms
           FROM audit_logs
           WHERE created_at >= now() - (${hours} * interval '1 hour')
             AND details->>'activity_source' = 'http_request'
           GROUP BY 1 ORDER BY 1`,
        ),
        this.db.$queryRawUnsafe<any[]>(
          `SELECT CASE WHEN (details->>'status_code')::int >= 500 THEN '5xx'
                        WHEN (details->>'status_code')::int >= 400 THEN '4xx'
                        WHEN (details->>'status_code')::int >= 300 THEN '3xx'
                        ELSE '2xx' END AS status_class,
             COUNT(*)::int AS total
           FROM audit_logs
           WHERE created_at >= now() - (${hours} * interval '1 hour')
             AND details->>'activity_source' = 'http_request'
           GROUP BY 1 ORDER BY total DESC`,
        ),
        this.db.$queryRawUnsafe<any[]>(
          `SELECT details->>'ip' AS ip, COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE details->>'outcome' = 'failure')::int AS failures
           FROM audit_logs
           WHERE created_at >= now() - (${hours} * interval '1 hour')
             AND details->>'activity_source' = 'http_request'
             AND details->>'ip' IS NOT NULL
           GROUP BY 1 ORDER BY total DESC LIMIT 15`,
        ),
        this.db.$queryRawUnsafe<any[]>(
          `SELECT details->>'ip' AS ip, COUNT(*)::int AS failed_attempts
           FROM audit_logs
           WHERE created_at >= now() - (${hours} * interval '1 hour')
             AND details->>'activity_source' = 'http_request'
             AND action LIKE 'auth.%' AND details->>'outcome' = 'failure'
             AND details->>'ip' IS NOT NULL
           GROUP BY 1 ORDER BY failed_attempts DESC LIMIT 15`,
        ),
        this.db.$queryRawUnsafe<any[]>(
          `SELECT actor_id, actor_name, actor_type, COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE details->>'outcome' = 'failure')::int AS failures
           FROM audit_logs
           WHERE created_at >= now() - (${hours} * interval '1 hour')
             AND details->>'activity_source' = 'http_request'
           GROUP BY actor_id, actor_name, actor_type ORDER BY total DESC LIMIT 15`,
        ),
        this.db.$queryRawUnsafe<any[]>(
          `SELECT action, COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE details->>'outcome' = 'failure')::int AS failures
           FROM audit_logs
           WHERE created_at >= now() - (${hours} * interval '1 hour')
             AND details->>'activity_source' = 'http_request'
           GROUP BY action ORDER BY total DESC LIMIT 15`,
        ),
      ]);

      const series = (seriesRows || []).map((r: any) => ({
        bucket: r.bucket instanceof Date ? r.bucket.toISOString() : String(r.bucket),
        total: Number(r.total ?? 0),
        failures: Number(r.failures ?? 0),
        server_errors: Number(r.server_errors ?? 0),
        avg_duration_ms: Math.round(Number(r.avg_duration_ms ?? 0)),
      }));
      const byStatus = (statusRows || []).map((r: any) => ({ status_class: r.status_class, total: Number(r.total ?? 0) }));
      const topIps = (ipRows || []).map((r: any) => ({ ip: r.ip, total: Number(r.total ?? 0), failures: Number(r.failures ?? 0) }));
      const failedAuthByIp = (failedAuthRows || []).map((r: any) => ({ ip: r.ip, failed_attempts: Number(r.failed_attempts ?? 0) }));
      const topActors = (actorRows || []).map((r: any) => ({
        actor_id: r.actor_id, actor_name: r.actor_name, actor_type: r.actor_type,
        total: Number(r.total ?? 0), failures: Number(r.failures ?? 0),
      }));
      const topActions = (actionRows || []).map((r: any) => ({ action: r.action, total: Number(r.total ?? 0), failures: Number(r.failures ?? 0) }));

      const blockedIps = await this.ipBlocklist.list().catch(() => []);
      const disk = this.appHostDiskPercent();
      const failures1h = series
        .filter((s) => Date.now() - new Date(s.bucket).getTime() <= 60 * 60 * 1000)
        .reduce((sum, s) => sum + s.failures, 0);
      const serverErrors = byStatus.find((s) => s.status_class === '5xx')?.total ?? 0;
      const worstFailedAuth = failedAuthByIp[0]?.failed_attempts ?? 0;

      const alerts: Array<{ level: 'warn' | 'critical'; rule: string; message: string }> = [];
      if (failures1h >= 100) alerts.push({ level: 'critical', rule: 'request_failures_1h', message: `${failures1h} failed requests in the last hour` });
      else if (failures1h >= 25) alerts.push({ level: 'warn', rule: 'request_failures_1h', message: `${failures1h} failed requests in the last hour` });
      if (serverErrors >= 10) alerts.push({ level: 'warn', rule: 'server_errors', message: `${serverErrors} server (5xx) errors in the selected window` });
      if (worstFailedAuth >= 10) alerts.push({ level: 'warn', rule: 'failed_auth_by_ip', message: `${worstFailedAuth} failed auth attempts from one IP in the selected window` });
      if (disk.usedPercent >= 95) alerts.push({ level: 'critical', rule: 'app_host_disk', message: `Application host disk is ${disk.usedPercent}% used` });
      else if (disk.usedPercent >= 85) alerts.push({ level: 'warn', rule: 'app_host_disk', message: `Application host disk is ${disk.usedPercent}% used` });

      return {
        status: 'ok',
        generated_at: generatedAt,
        window_hours: hours,
        bucket,
        source: 'audit_logs (persistent activity trail)',
        series,
        by_status_class: byStatus,
        top_ips: topIps,
        failed_auth_by_ip: failedAuthByIp,
        top_actors: topActors,
        top_actions: topActions,
        blocked_ips: blockedIps,
        alerts,
        rate_limit: {
          window_seconds: Number(this.config.get<number>('throttle.ttl') ?? 60),
          requests_per_window: Number(this.config.get<number>('throttle.limit') ?? 120),
          note: 'Global throttler is environment-configured (restart/redeploy to change). IP blocking below applies immediately at runtime.',
        },
      };
    } catch (e: any) {
      return {
        status: 'degraded',
        generated_at: generatedAt,
        window_hours: hours,
        bucket,
        source: 'audit_logs (persistent activity trail)',
        series: [],
        by_status_class: [],
        top_ips: [],
        failed_auth_by_ip: [],
        top_actors: [],
        top_actions: [],
        blocked_ips: [],
        alerts: [{ level: 'critical', rule: 'analytics_query', message: String(e?.message || e).slice(0, 300) }],
        error: String(e?.message || e).slice(0, 500),
      };
    }
  }

  @Get('security/ip-blocklist')
  async listIpBlocklist() {
    return { blocked: await this.ipBlocklist.list(true) };
  }

  @Post('security/ip-blocklist')
  @MonitorRoles('system_admin')
  async blockIp(@Req() req: any, @Body() body: { ip?: string; reason?: string }) {
    const user = req.monitorUser;
    const blocked = await this.ipBlocklist.block(String(body?.ip || ''), {
      reason: body?.reason,
      blockedBy: user?.email || user?.sub,
    });
    await this.audit
      .log({
        actorId: typeof user?.sub === 'string' && /^[0-9a-f-]{36}$/i.test(user.sub) ? user.sub : null,
        actorName: user?.name,
        actorType: user?.role,
        source: 'api',
        action: 'security.ip_block',
        entityType: 'ip_blocklist',
        entityId: String(body?.ip || ''),
        details: { reason: body?.reason } as any,
      })
      .catch(() => undefined);
    return { blocked };
  }

  @Delete('security/ip-blocklist/:ip')
  @MonitorRoles('system_admin')
  async unblockIp(@Req() req: any, @Param('ip') ip: string) {
    const user = req.monitorUser;
    const target = decodeURIComponent(String(ip || ''));
    const blocked = await this.ipBlocklist.unblock(target);
    await this.audit
      .log({
        actorId: typeof user?.sub === 'string' && /^[0-9a-f-]{36}$/i.test(user.sub) ? user.sub : null,
        actorName: user?.name,
        actorType: user?.role,
        source: 'api',
        action: 'security.ip_unblock',
        entityType: 'ip_blocklist',
        entityId: target,
        details: {} as any,
      })
      .catch(() => undefined);
    return { blocked };
  }

  @Get('policies')
  async listPolicies() {
    return { policies: await this.customPolicies.list(true) };
  }

  @Post('policies')
  @MonitorRoles('system_admin')
  async createPolicy(@Req() req: any, @Body() body: any) {
    const user = req.monitorUser;
    const policy = await this.customPolicies.create(body || {}, user?.email || user?.sub);
    await this.audit
      .log({
        actorId: typeof user?.sub === 'string' && /^[0-9a-f-]{36}$/i.test(user.sub) ? user.sub : null,
        actorName: user?.name,
        actorType: user?.role,
        source: 'api',
        action: 'policy.create',
        entityType: 'custom_policy',
        entityId: policy.id,
        details: { name: policy.name, action_pattern: policy.action_pattern, effect: policy.effect, scope_type: policy.scope_type, scope_ids: policy.scope_ids } as any,
      })
      .catch(() => undefined);
    return { policy };
  }

  @Patch('policies/:id')
  @MonitorRoles('system_admin')
  async updatePolicy(@Req() req: any, @Param('id') id: string, @Body() body: any) {
    const user = req.monitorUser;
    const policy = body && typeof body === 'object' && Object.keys(body).length === 1 && 'enabled' in body
      ? await this.customPolicies.setEnabled(id, body.enabled !== false)
      : await this.customPolicies.update(id, body || {});
    await this.audit
      .log({
        actorId: typeof user?.sub === 'string' && /^[0-9a-f-]{36}$/i.test(user.sub) ? user.sub : null,
        actorName: user?.name,
        actorType: user?.role,
        source: 'api',
        action: 'policy.update',
        entityType: 'custom_policy',
        entityId: policy.id,
        details: { name: policy.name, enabled: policy.enabled, action_pattern: policy.action_pattern, effect: policy.effect, scope_type: policy.scope_type } as any,
      })
      .catch(() => undefined);
    return { policy };
  }

  @Delete('policies/:id')
  @MonitorRoles('system_admin')
  async deletePolicy(@Req() req: any, @Param('id') id: string) {
    const user = req.monitorUser;
    const policies = await this.customPolicies.remove(id);
    await this.audit
      .log({
        actorId: typeof user?.sub === 'string' && /^[0-9a-f-]{36}$/i.test(user.sub) ? user.sub : null,
        actorName: user?.name,
        actorType: user?.role,
        source: 'api',
        action: 'policy.delete',
        entityType: 'custom_policy',
        entityId: id,
        details: {} as any,
      })
      .catch(() => undefined);
    return { policies };
  }

  private appHostDiskPercent(): { usedPercent: number; totalBytes: number; freeBytes: number } {
    try {
      const stats = statfsSync(process.cwd());
      const totalBytes = stats.blocks * stats.bsize;
      const freeBytes = stats.bavail * stats.bsize;
      return {
        usedPercent: totalBytes > 0 ? Math.round(((totalBytes - freeBytes) / totalBytes) * 100) : 0,
        totalBytes,
        freeBytes,
      };
    } catch {
      return { usedPercent: 0, totalBytes: 0, freeBytes: 0 };
    }
  }

  @Get('health')
  async healthCheck() {
    try {
      await this.db.$queryRaw`SELECT 1`;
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
      await this.db.$queryRaw`SELECT 1`;
      latency_ms = Date.now() - pingStart;
      status = 'up';

      const [versionRows, dbRows, sizeRows, migrationRows, tableRows] = await Promise.all([
        this.db.$queryRawUnsafe<any[]>(`SELECT version() as version, current_database() as database, current_schema() as schema, current_user as db_user, now() as server_time, current_setting('TimeZone') as timezone`),
        this.db.$queryRawUnsafe<any[]>(`SELECT inet_server_addr()::text as server_addr, inet_server_port() as server_port`),
        this.db.$queryRawUnsafe<any[]>(`SELECT pg_database_size(current_database())::bigint as bytes, pg_size_pretty(pg_database_size(current_database())) as pretty`),
        this.db.$queryRawUnsafe<any[]>(`SELECT COUNT(*)::int as applied_count, MAX(finished_at) as last_applied_at, MAX(migration_name) as last_migration FROM _prisma_migrations WHERE finished_at IS NOT NULL`).catch(() => []),
        this.db.$queryRawUnsafe<any[]>(`SELECT relname as name, n_live_tup::bigint as rows_estimate FROM pg_stat_user_tables ORDER BY n_live_tup DESC LIMIT 12`).catch(() => []),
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
    const storage = await this.storage.getStatusReport();
    let mediaAssets: any = { status: 'unknown' };
    try {
      const [total, active, deleted, quarantined, missingUrl, byVisibility, byKind] = await Promise.all([
        this.db.count('mediaAsset', ),
        this.db.count('mediaAsset', { where: { status: 'active' } }),
        this.db.count('mediaAsset', { where: { status: 'deleted' } }),
        this.db.count('mediaAsset', { where: { status: 'quarantined' } }),
        this.db.count('mediaAsset', { where: { status: 'active', url: null } }),
        this.db.groupBy('mediaAsset', { by: ['visibility'], _count: { _all: true } }).catch(() => []),
        this.db.groupBy('mediaAsset', { by: ['kind'], _count: { _all: true } }).catch(() => []),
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
