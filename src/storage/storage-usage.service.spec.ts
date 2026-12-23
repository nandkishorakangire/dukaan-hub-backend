import { StorageUsageService } from './storage-usage.service';

describe('StorageUsageService', () => {
  const db = {
    groupBy: jest.fn(async () => [
      { storage_driver: 's3', storage_bucket: 'a', _sum: { size: 100 }, _count: { _all: 2 } },
      { storage_driver: 's3', storage_bucket: 'b', _sum: { size: 50 }, _count: { _all: 1 } },
      { storage_driver: 'local', storage_bucket: '', _sum: { size: 10 }, _count: { _all: 1 } },
      { storage_driver: 'r2', storage_bucket: 'gone', _sum: { size: 5 }, _count: { _all: 1 } },
    ]),
  } as any;
  const storage = {
    getBucketConfigs: jest.fn((driver: string) =>
      driver === 's3' ? [{ bucket: 'a', alias: 'primary', weight: 2 }] : [],
    ),
    getRequestCounters: jest.fn(async () => ({
      month: '2026-12',
      byDriver: { r2: 42 },
      byBucket: { 'r2:0': 42 },
    })),
  } as any;
  const config = {
    get: (key: string) => (key === 'storage.bucketStrategy' ? 'weighted' : undefined),
  } as any;

  it('aggregates media assets per configured and orphaned bucket', async () => {
    const summary = await new StorageUsageService(db, storage, config).summary();

    expect(summary.strategy).toBe('weighted');
    expect(summary.totals).toEqual({ objects: 5, bytes: 165 });

    const s3 = summary.providers.find((provider) => provider.driver === 's3')!;
    expect(s3.buckets[0]).toMatchObject({
      bucket: 'a',
      alias: 'primary',
      weight: 2,
      configured: true,
      objects: 2,
      bytes: 100,
    });
    expect(s3.buckets[1]).toMatchObject({
      bucket: 'b',
      configured: false,
      objects: 1,
      bytes: 50,
    });

    const r2 = summary.providers.find((provider) => provider.driver === 'r2')!;
    expect(r2.buckets[0]).toMatchObject({ bucket: 'gone', configured: false, objects: 1 });

    expect(summary.otherDrivers).toEqual([{ driver: 'local', bucket: '', objects: 1, bytes: 10 }]);
    expect(summary.unconfiguredBuckets).toBe(2);
    expect(summary.monthlyRequests).toEqual({
      month: '2026-12',
      byDriver: { r2: 42 },
      byBucket: { 'r2:0': 42 },
    });
  });
});
