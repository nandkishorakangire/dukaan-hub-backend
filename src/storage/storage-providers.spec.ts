import {
  configuredS3Drivers,
  EMPTY_S3_CONFIG,
  emptyS3ConfigMap,
  isS3Driver,
  resolveS3Configs,
  s3BlocksFromEnv,
} from './storage-providers';

const block = (bucket: string, extra: Partial<typeof EMPTY_S3_CONFIG> = {}) => ({
  ...EMPTY_S3_CONFIG,
  bucket,
  ...extra,
});

describe('s3BlocksFromEnv', () => {
  it('returns no blocks without buckets', () => {
    expect(s3BlocksFromEnv('TEST_S3', {})).toEqual([]);
  });

  it('reads a single bucket', () => {
    expect(
      s3BlocksFromEnv('TEST_S3', {
        TEST_S3_BUCKET: 'provider-a',
        TEST_S3_ENDPOINT: 'https://a.test',
        TEST_S3_FORCE_PATH_STYLE: 'true',
      }),
    ).toEqual([
      expect.objectContaining({
        bucket: 'provider-a',
        endpoint: 'https://a.test',
        forcePathStyle: true,
      }),
    ]);
  });

  it('creates one block per comma-separated bucket', () => {
    const blocks = s3BlocksFromEnv('TEST_S3', {
      TEST_S3_BUCKET: 'a, b ,c',
      TEST_S3_REGION: 'r1,r2,r3',
      TEST_S3_ENDPOINT: 'https://s3.test',
      TEST_S3_ACCESS_KEY_ID: 'key',
      TEST_S3_SECRET_ACCESS_KEY: 'secret',
    });
    expect(blocks.map((item) => item.bucket)).toEqual(['a', 'b', 'c']);
    expect(blocks.map((item) => item.region)).toEqual(['r1', 'r2', 'r3']);
    expect(blocks.every((item) => item.endpoint === 'https://s3.test')).toBe(true);
    expect(blocks.every((item) => item.accessKeyId === 'key')).toBe(true);
  });

  it('rejects a field count that matches neither 1 nor the bucket count', () => {
    expect(() =>
      s3BlocksFromEnv('TEST_S3', {
        TEST_S3_BUCKET: 'a,b',
        TEST_S3_REGION: 'r1,r2,r3',
      }),
    ).toThrow(/TEST_S3_REGION/);
  });

  it('reads named instance blocks alongside the base block', () => {
    const blocks = s3BlocksFromEnv('TEST_S3', {
      TEST_S3_BUCKET: 'base',
      TEST_S3_PRIMARY_BUCKET: 'primary',
      TEST_S3_PRIMARY_ENDPOINT: 'https://primary.test',
      TEST_S3_ARCHIVE_BUCKET: 'archive',
    });
    expect(blocks.map((item) => [item.alias, item.bucket])).toEqual([
      ['base', 'base'],
      ['archive', 'archive'],
      ['primary', 'primary'],
    ]);
    expect(blocks.find((item) => item.alias === 'primary')?.endpoint).toBe(
      'https://primary.test',
    );
  });

  it('accepts explicit aliases and the failover opt-in', () => {
    const blocks = s3BlocksFromEnv('TEST_S3', {
      TEST_S3_BUCKET: 'a,b',
      TEST_S3_ALIAS: 'main,backup',
      TEST_S3_FAILOVER_ON_ANY_ERROR: 'false,true',
    });
    expect(blocks.map((item) => item.alias)).toEqual(['main', 'backup']);
    expect(blocks.map((item) => item.failoverOnAnyError)).toEqual([false, true]);
  });
});

describe('resolveS3Configs', () => {
  const blocks = emptyS3ConfigMap();
  blocks.s3 = [block('shared', { endpoint: 'https://s3.test' })];
  blocks.r2 = [block('r2-a', { endpoint: 'https://r2.test' }), block('r2-b')];
  blocks.b2 = [block('b2-a')];

  it('prefers driver-specific blocks', () => {
    expect(resolveS3Configs(blocks, 's3', 'r2').map((item) => item.bucket)).toEqual([
      'r2-a',
      'r2-b',
    ]);
  });

  it('uses the shared block only for the preferred driver', () => {
    expect(resolveS3Configs(blocks, 'supabase', 'supabase')[0].bucket).toBe('shared');
    expect(resolveS3Configs(blocks, 'supabase', 'b2')[0].bucket).toBe('b2-a');
    expect(resolveS3Configs(blocks, 'local', 'supabase')).toEqual([]);
  });

  it('does not leak one driver config into another', () => {
    expect(resolveS3Configs(blocks, 'r2', 'supabase')).toEqual([]);
  });

  it('returns an empty list when nothing is configured', () => {
    expect(resolveS3Configs(emptyS3ConfigMap(), 'local', 's3')).toEqual([]);
  });
});

describe('isS3Driver', () => {
  it('recognises only S3-compatible drivers', () => {
    expect(isS3Driver('r2')).toBe(true);
    expect(isS3Driver('b2')).toBe(true);
    expect(isS3Driver('gcs')).toBe(false);
    expect(isS3Driver('local')).toBe(false);
  });
});

describe('configuredS3Drivers', () => {
  it('treats a lone shared bucket as the selected driver, not as s3', () => {
    const shared = emptyS3ConfigMap();
    shared.s3 = [block('shared')];
    expect(configuredS3Drivers(shared, 'r2')).toEqual(['r2']);
    expect(configuredS3Drivers(shared, 's3')).toEqual(['s3']);
  });

  it('lists every provider with its own bucket', () => {
    const blocks = emptyS3ConfigMap();
    blocks.s3 = [block('s3')];
    blocks.r2 = [block('r2')];
    blocks.b2 = [block('b2')];
    expect(configuredS3Drivers(blocks, 'r2')).toEqual(['s3', 'r2', 'b2']);
  });
});
