import { publicAssetUrl } from './public-asset-url';

describe('publicAssetUrl', () => {
  it('returns undefined without a public base', () => {
    expect(publicAssetUrl('public/assets/a.svg', {})).toBeUndefined();
  });

  it('joins the legacy S3 base and the asset path', () => {
    expect(
      publicAssetUrl('public/assets/a.svg', {
        STORAGE_S3_BUCKET: 'bucket',
        STORAGE_S3_PUBLIC_BASE_URL: 'https://cdn.test/bucket/',
      }),
    ).toBe('https://cdn.test/bucket/public/assets/a.svg');
  });

  it('uses the active provider block first', () => {
    expect(
      publicAssetUrl('public/assets/a.svg', {
        STORAGE_DRIVER: 'supabase',
        STORAGE_SUPABASE_BUCKET: 'dh',
        STORAGE_SUPABASE_PUBLIC_BASE_URL:
          'https://proj.supabase.co/storage/v1/object/public/dh',
        STORAGE_S3_BUCKET: 'legacy',
        STORAGE_S3_PUBLIC_BASE_URL: 'https://legacy.test/bucket',
      }),
    ).toBe('https://proj.supabase.co/storage/v1/object/public/dh/public/assets/a.svg');
  });

  it('falls back to the S3 block for the active S3-compatible driver', () => {
    expect(
      publicAssetUrl('public/assets/a.svg', {
        STORAGE_DRIVER: 'b2',
        STORAGE_S3_BUCKET: 'legacy',
        STORAGE_S3_PUBLIC_BASE_URL: 'https://legacy.test/bucket',
      }),
    ).toBe('https://legacy.test/bucket/public/assets/a.svg');
  });

  it('does not use an S3 base for non-S3 drivers', () => {
    expect(
      publicAssetUrl('public/assets/a.svg', {
        STORAGE_DRIVER: 'gcs',
        STORAGE_S3_BUCKET: 'legacy',
        STORAGE_S3_PUBLIC_BASE_URL: 'https://legacy.test/bucket',
      }),
    ).toBeUndefined();
  });

  it('uses the first bucket when several are configured', () => {
    expect(
      publicAssetUrl('public/assets/a.svg', {
        STORAGE_DRIVER: 's3',
        STORAGE_S3_BUCKET: 'a,b',
        STORAGE_S3_PUBLIC_BASE_URL: 'https://cdn-a.test/bucket,https://cdn-b.test/bucket',
      }),
    ).toBe('https://cdn-a.test/bucket/public/assets/a.svg');
  });

  it('prefers one CDN base in front of all buckets', () => {
    expect(
      publicAssetUrl('public/assets/a.svg', {
        PUBLIC_ASSETS_CDN_BASE_URL: 'https://cdn.test/assets',
        STORAGE_DRIVER: 's3',
        STORAGE_S3_BUCKET: 'a',
        STORAGE_S3_PUBLIC_BASE_URL: 'https://bucket.test/a',
      }),
    ).toBe('https://cdn.test/assets/public/assets/a.svg');
  });

  it('includes the object prefix when configured', () => {
    expect(
      publicAssetUrl('/public/assets/a.svg', {
        STORAGE_DRIVER: 's3',
        STORAGE_S3_BUCKET: 'bucket',
        STORAGE_S3_PUBLIC_BASE_URL: 'https://cdn.test/bucket',
        STORAGE_S3_PREFIX: '/dukaanhub/',
      }),
    ).toBe('https://cdn.test/bucket/dukaanhub/public/assets/a.svg');
  });
});
