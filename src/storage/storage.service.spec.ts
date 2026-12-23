import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StorageService } from './storage.service';
import * as shared from './storage-shared';
import { EMPTY_S3_CONFIG, emptyS3ConfigMap, type S3ConfigMap } from './storage-providers';

const block = (bucket: string) => ({ ...EMPTY_S3_CONFIG, bucket });

describe('StorageService provider selection', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'storage-test-'));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  function create(
    driver: string,
    blocks: S3ConfigMap,
    extra: Record<string, unknown> = {},
  ): StorageService {
    const values: Record<string, unknown> = {
      'storage.driver': driver,
      'storage.localRoot': root,
      'storage.privateAccessTtlSeconds': 300,
      'storage.s3Compatible': blocks,
      'storage.unknownBucketPolicy': 'fail',
      'storage.replicateTo': [],
      publicBaseUrl: 'https://api.test',
      ...extra,
    };
    const config = { get: (key: string) => values[key] } as any;
    return new StorageService(config);
  }

  it('treats one shared S3 bucket as the selected driver only', () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [block('shared')];
    expect(create('r2', blocks).getConfiguredProviders()).toEqual(['r2', 'local']);
  });

  it('supports several independently configured storages at once', () => {
    const blocks = emptyS3ConfigMap();
    blocks.r2 = [block('r2-bucket')];
    blocks.b2 = [block('b2-bucket')];
    expect(create('r2', blocks).getConfiguredProviders()).toEqual(['r2', 'b2', 'local']);
  });

  it('keeps a non-S3 driver independent from S3 configuration', () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [block('shared')];
    expect(create('gcs', blocks).getConfiguredProviders()).toEqual(['s3', 'local']);
  });

  it('falls through buckets of the same driver on write', async () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [block('down'), block('up')];
    const service = create('s3', blocks);
    const send = jest
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('upstream unavailable'), {
          $metadata: { httpStatusCode: 503 },
        }),
      )
      .mockResolvedValueOnce({});
    jest
      .spyOn(service as any, 'getS3Client')
      .mockResolvedValue({ _PutObjectCommand: class {}, send });

    const stored = await (service as any).saveToS3Compatible(
      's3',
      { buffer: Buffer.from('x'), mimetype: 'image/png', originalname: 'x.png', size: 1 },
      'public/media/image/x.png',
      'x.png',
      'public',
    );

    expect(send).toHaveBeenCalledTimes(2);
    expect(stored.bucket).toBe('up');

    const s3Status = (await service.getStatusReport()).providers.find(
      (provider: any) => provider.driver === 's3',
    ) as any;
    expect(s3Status.instances.map((instance: any) => instance.bucket)).toEqual(['down', 'up']);
    expect(s3Status.instances[0]).toMatchObject({ failures: 1, available: false });
    expect(s3Status.instances[1]).toMatchObject({ successes: 1, available: true });
  });

  const file = {
    buffer: Buffer.from('x'),
    mimetype: 'image/png',
    originalname: 'x.png',
    size: 1,
  } as any;

  it('stops on a non-retryable bucket error by default', async () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [block('a'), block('b')];
    const service = create('s3', blocks);
    const send = jest
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('denied'), { $metadata: { httpStatusCode: 403 } }),
      );
    jest
      .spyOn(service as any, 'getS3Client')
      .mockResolvedValue({ _PutObjectCommand: class {}, send });

    await expect(
      (service as any).saveToS3Compatible(
        's3',
        file,
        'public/media/image/x.png',
        'x.png',
        'public',
      ),
    ).rejects.toThrow('denied');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('fails over on a 4xx when the bucket opts in', async () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [{ ...block('a'), failoverOnAnyError: true }, block('b')];
    const service = create('s3', blocks);
    const send = jest
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('denied'), { $metadata: { httpStatusCode: 403 } }),
      )
      .mockResolvedValueOnce({});
    jest
      .spyOn(service as any, 'getS3Client')
      .mockResolvedValue({ _PutObjectCommand: class {}, send });

    const stored = await (service as any).saveToS3Compatible(
      's3',
      file,
      'public/media/image/x.png',
      'x.png',
      'public',
    );
    expect(send).toHaveBeenCalledTimes(2);
    expect(stored.bucket).toBe('b');
  });

  it('maps a stored public URL back to its bucket', () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [
      { ...EMPTY_S3_CONFIG, bucket: 'a', publicBaseUrl: 'https://cdn.test/a' },
      { ...EMPTY_S3_CONFIG, bucket: 'b', publicBaseUrl: 'https://cdn.test/b' },
    ];
    const service = create('s3', blocks);
    expect(service.bucketFromUrl('https://cdn.test/b/public/media/x.png')).toBe('b');
    expect(service.bucketFromUrl('https://other.test/x.png')).toBe('');
  });

  it('fails loudly on an unknown persisted bucket by default', () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [block('a')];
    const service = create('s3', blocks);
    expect(() => (service as any).s3Index('s3', 'missing')).toThrow();
  });

  it('can fall back to bucket 0 with a warning', () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [block('a')];
    const service = create('s3', blocks, { 'storage.unknownBucketPolicy': 'warn' });
    expect((service as any).s3Index('s3', 'missing')).toBe(0);
  });

  const baseStored = {
    filename: 'x.png',
    original_name: 'x.png',
    mime_type: 'image/png',
    size: 1,
    url: null,
    path: '/public/media/image/x.png',
    key: 'public/media/image/x.png',
    driver: 's3',
    visibility: 'public',
  } as any;

  it('replicates to configured targets without failing the primary write', async () => {
    const blocks = emptyS3ConfigMap();
    blocks.r2 = [block('primary')];
    blocks.b2 = [block('replica')];
    const service = create('r2', blocks, { 'storage.replicateTo': ['b2'] });
    jest
      .spyOn(service as any, 'saveToDriver')
      .mockResolvedValue({ ...baseStored, driver: 'r2', bucket: 'primary' });
    const saveTarget = jest
      .spyOn(service as any, 'saveToTarget')
      .mockResolvedValue({ ...baseStored, driver: 'b2', bucket: 'replica' });

    const stored = await service.saveMedia(file, 'image', { creatorId: 'user-1' });

    expect(stored.replicas).toEqual([
      expect.objectContaining({ driver: 'b2', bucket: 'replica', status: 'ok' }),
    ]);
    expect(saveTarget).toHaveBeenCalledWith(
      'b2',
      0,
      expect.anything(),
      expect.any(String),
      expect.any(String),
      'public',
    );
  });

  it('caps outer retries when a driver has several buckets', async () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [block('a'), block('b')];
    const service = create('s3', blocks);
    const save = jest
      .spyOn(service as any, 'saveToDriver')
      .mockRejectedValue(
        Object.assign(new Error('down'), { $metadata: { httpStatusCode: 503 } }),
      );

    await expect(service.saveMedia(file, 'image', { creatorId: 'user-1' })).rejects.toThrow();
    expect(save.mock.calls.filter(([driver]) => driver === 's3')).toHaveLength(2);
  });

  it('resolves a replica alias and reports replica failures', async () => {
    const blocks = emptyS3ConfigMap();
    blocks.r2 = [block('primary'), { ...block('archive'), alias: 'archive' }];
    blocks.b2 = [block('replica')];
    const service = create('b2', blocks, { 'storage.replicateTo': ['r2:archive'] });
    jest
      .spyOn(service as any, 'saveToDriver')
      .mockResolvedValue({ ...baseStored, driver: 'b2', bucket: 'replica' });
    const saveTarget = jest
      .spyOn(service as any, 'saveToTarget')
      .mockRejectedValue(new Error('down'));

    const stored = await service.saveMedia(file, 'image', { creatorId: 'user-1' });

    expect(saveTarget).toHaveBeenCalledWith(
      'r2',
      1,
      expect.anything(),
      expect.any(String),
      expect.any(String),
      'public',
    );
    expect(stored.replicas?.[0]).toMatchObject({
      driver: 'r2',
      bucket: 'archive',
      status: 'failed',
    });
  });

  it('fails closed when Redis is unreachable by default', async () => {
    jest.spyOn(shared, 'createRedisSharedState').mockRejectedValueOnce(new Error('redis down'));
    const service = create('s3', emptyS3ConfigMap(), {
      'storage.sharedState': 'redis',
      'storage.redisUrl': 'redis://127.0.0.1:6379',
    });
    await expect(service.onModuleInit()).rejects.toThrow('redis down');
  });

  it('falls back to memory when fail-open is enabled', async () => {
    jest.spyOn(shared, 'createRedisSharedState').mockRejectedValueOnce(new Error('redis down'));
    const service = create('s3', emptyS3ConfigMap(), {
      'storage.sharedState': 'redis',
      'storage.redisUrl': 'redis://127.0.0.1:6379',
      'storage.sharedStateFailOpen': true,
    });
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    await expect(service.getStatusReport()).resolves.toMatchObject({
      preferredDriver: 's3',
    });
  });

  it('applies global limit overrides at runtime', async () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [block('a')];
    const service = create('s3', blocks);

    service.reloadRuntimeConfig({
      STORAGE_BUCKET_STRATEGY: 'round-robin',
      STORAGE_QUOTA_POLICY: 'overflow',
      STORAGE_ROUTE_IMAGE: 'b2',
    });

    const report = await service.getStatusReport(true);
    expect(report.strategy).toBe('round-robin');
    expect(report.quotaPolicy).toBe('overflow');
    expect(report.routes.image).toEqual(['b2']);
  });

  it('caches the detailed status snapshot', async () => {
    const service = create('s3', emptyS3ConfigMap());
    const snapshot = jest.spyOn((service as any).statusStore, 'snapshot');

    await service.getStatusReport();
    await service.getStatusReport();
    expect(snapshot).toHaveBeenCalledTimes(1);

    await service.getStatusReport(true);
    expect(snapshot).toHaveBeenCalledTimes(2);
  });

  it('blocks writes when a bucket monthly request budget is exhausted', async () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [{ ...block('a'), monthlyRequests: 1 }];
    const service = create('s3', blocks);
    const send = jest.fn().mockResolvedValue({});
    jest
      .spyOn(service as any, 'getS3Client')
      .mockResolvedValue({ _PutObjectCommand: class {}, send });

    await (service as any).saveToS3Compatible(
      's3',
      file,
      'public/media/image/x.png',
      'x.png',
      'public',
    );
    await expect(
      (service as any).saveToS3Compatible(
        's3',
        file,
        'public/media/image/x.png',
        'x.png',
        'public',
      ),
    ).rejects.toThrow(/Monthly request limit/);
  });
});
