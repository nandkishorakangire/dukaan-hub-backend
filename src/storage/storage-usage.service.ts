import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DbService } from '../db/db.service';
import { S3_DRIVERS } from './storage-providers';
import { StorageService } from './storage.service';

interface UsageRow {
  storage_driver?: string;
  storage_bucket?: string;
  _sum?: { size?: number | null };
  _count?: { _all?: number };
}

/**
 * Per-bucket usage for managed media assets.
 *
 * Counts non-deleted `media_assets` rows grouped by driver + bucket. This is
 * what the app wrote; it does not include objects created outside the app or
 * provider-side replicas. Compare the totals with each provider's free tier.
 */
@Injectable()
export class StorageUsageService {
  constructor(
    private readonly db: DbService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  async summary() {
    const rows = (await this.db.groupBy('mediaAsset', {
      by: ['storage_driver', 'storage_bucket'],
      where: { status: { not: 'deleted' } },
      _sum: { size: true },
      _count: { _all: true },
    })) as UsageRow[];

    const usage = new Map<string, { objects: number; bytes: number }>();
    for (const row of rows) {
      const key = `${row.storage_driver ?? ''}:${row.storage_bucket ?? ''}`;
      const current = usage.get(key) ?? { objects: 0, bytes: 0 };
      current.objects += Number(row._count?._all ?? 0);
      current.bytes += Number(row._sum?.size ?? 0);
      usage.set(key, current);
    }

    const strategy = this.config.get<string>('storage.bucketStrategy') ?? 'ordered';
    const providers = S3_DRIVERS.map((driver) => {
      const buckets = this.storage.getBucketConfigs(driver).map((config) => ({
        ...config,
        configured: true,
        ...(usage.get(`${driver}:${config.bucket}`) ?? { objects: 0, bytes: 0 }),
      }));

      // Keep usage visible even if a bucket was removed from config.
      for (const [key, used] of usage) {
        if (!key.startsWith(`${driver}:`)) continue;
        const bucket = key.slice(driver.length + 1);
        if (buckets.some((item) => item.bucket === bucket)) continue;
        buckets.push({ bucket, alias: '', weight: 0, configured: false, ...used });
      }

      return { driver, strategy, buckets };
    });

    const s3Keys = new Set(
      S3_DRIVERS.flatMap((driver) =>
        this.storage.getBucketConfigs(driver).map((config) => `${driver}:${config.bucket}`),
      ),
    );
    const otherDrivers = [...usage.entries()]
      .filter(([key]) => !key.startsWith('s3:') && !key.startsWith('r2:') && !key.startsWith('b2:') && !key.startsWith('supabase:'))
      .map(([key, used]) => ({ driver: key.split(':')[0], bucket: key.slice(key.indexOf(':') + 1), ...used }));

    const totals = [...usage.values()].reduce(
      (sum, item) => ({ objects: sum.objects + item.objects, bytes: sum.bytes + item.bytes }),
      { objects: 0, bytes: 0 },
    );

    return {
      generatedAt: new Date().toISOString(),
      strategy,
      providers,
      otherDrivers,
      unconfiguredBuckets: [...usage.keys()].filter((key) => {
        const driver = key.split(':')[0];
        return (
          ['s3', 'r2', 'b2', 'supabase'].includes(driver) && !s3Keys.has(key)
        );
      }).length,
      monthlyRequests: await this.storage.getRequestCounters(),
      totals,
    };
  }
}
