import { Controller, Get } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { StorageService } from '../storage/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { RequestStatsService } from './request-stats.service';

@Controller('monitor')
export class MonitorController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stats: RequestStatsService,
    private readonly storage: StorageService,
  ) {}

  @Public()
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

  @Public()
  @Get('health')
  async healthCheck() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { status: 'ok', database: 'up' };
    } catch {
      return { status: 'degraded', database: 'down' };
    }
  }

  @Public()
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