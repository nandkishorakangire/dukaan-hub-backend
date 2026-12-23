import {
  applyRuntimeOverrides,
  decodeRuntimeValues,
  decryptRuntimeSecret,
  encryptRuntimeSecret,
  normalizeRuntimeValue,
  RUNTIME_STORAGE_KEYS,
  runtimeStorageKey,
} from './runtime-config';
import { EMPTY_S3_CONFIG, emptyS3ConfigMap } from './storage-providers';

describe('runtime storage allowlist', () => {
  it('exposes endpoint and credential fields', () => {
    const keys = RUNTIME_STORAGE_KEYS.map((item) => item.key);
    expect(keys).toContain('STORAGE_S3_BUCKET');
    expect(keys).toContain('STORAGE_R2_SECRET_ACCESS_KEY');
    expect(keys).toContain('STORAGE_SUPABASE_PUBLIC_BASE_URL');
  });

  it('does not expose security-sensitive switches', () => {
    const keys = RUNTIME_STORAGE_KEYS.map((item) => item.key);
    expect(keys).not.toContain('STORAGE_S3_FORCE_PATH_STYLE');
    expect(keys).not.toContain('CDN_ALLOW_PRIVATE_HOSTS');
    expect(keys).not.toContain('STORAGE_DRIVER');
    expect(keys).not.toContain('STORAGE_REPLICATE_TO');
  });

  it('marks credentials as secret', () => {
    expect(runtimeStorageKey('STORAGE_S3_ACCESS_KEY_ID')?.secret).toBe(true);
    expect(runtimeStorageKey('STORAGE_S3_BUCKET')?.secret).toBe(false);
  });

  it('includes the global limit keys', () => {
    const keys = RUNTIME_STORAGE_KEYS.map((item) => item.key);
    expect(keys).toContain('STORAGE_BUCKET_STRATEGY');
    expect(keys).toContain('STORAGE_QUOTA_POLICY');
    expect(keys).toContain('STORAGE_ROUTE_IMAGE');
  });
});

describe('normalizeRuntimeValue', () => {
  const meta = (key: string) => runtimeStorageKey(key)!;

  it('accepts bucket lists and URLs', () => {
    expect(normalizeRuntimeValue(meta('STORAGE_S3_BUCKET'), ' a , b ')).toBe('a , b');
    expect(normalizeRuntimeValue(meta('STORAGE_S3_ENDPOINT'), 'https://s3.test')).toBe(
      'https://s3.test',
    );
  });

  it('rejects invalid values', () => {
    expect(() => normalizeRuntimeValue(meta('STORAGE_S3_BUCKET'), 'bad bucket!')).toThrow();
    expect(() => normalizeRuntimeValue(meta('STORAGE_S3_ENDPOINT'), 'ftp://x')).toThrow();
    expect(() => normalizeRuntimeValue(meta('STORAGE_S3_PREFIX'), '../secret')).toThrow();
    expect(() => normalizeRuntimeValue(meta('STORAGE_S3_ACCESS_KEY_ID'), '  ')).toThrow();
    expect(() => normalizeRuntimeValue(meta('STORAGE_S3_SECRET_ACCESS_KEY'), 'a\nb')).toThrow();
  });

  it('validates global limit values', () => {
    expect(normalizeRuntimeValue(meta('STORAGE_BUCKET_STRATEGY'), 'weighted')).toBe('weighted');
    expect(normalizeRuntimeValue(meta('STORAGE_QUOTA_POLICY'), 'overflow')).toBe('overflow');
    expect(() => normalizeRuntimeValue(meta('STORAGE_BUCKET_STRATEGY'), 'random')).toThrow();
    expect(() => normalizeRuntimeValue(meta('STORAGE_QUOTA_POLICY'), 'ignore')).toThrow();
  });
});

describe('secret encryption', () => {
  it('round-trips and hides the plaintext', () => {
    const encrypted = encryptRuntimeSecret('super-secret', 'master-key');
    expect(encrypted).not.toContain('super-secret');
    expect(encrypted.startsWith('enc:v1:')).toBe(true);
    expect(decryptRuntimeSecret(encrypted, 'master-key')).toBe('super-secret');
  });

  it('fails with the wrong key', () => {
    const encrypted = encryptRuntimeSecret('super-secret', 'master-key');
    expect(() => decryptRuntimeSecret(encrypted, 'other-key')).toThrow();
  });
});

describe('decodeRuntimeValues', () => {
  it('decrypts secrets and keeps non-secrets, ignoring unknown keys', () => {
    const raw = JSON.stringify({
      values: {
        STORAGE_S3_BUCKET: 'bucket-a',
        STORAGE_S3_SECRET_ACCESS_KEY: encryptRuntimeSecret('secret', 'master-key'),
        NOT_ALLOWED: 'ignored',
      },
    });
    expect(decodeRuntimeValues(raw, 'master-key')).toEqual({
      STORAGE_S3_BUCKET: 'bucket-a',
      STORAGE_S3_SECRET_ACCESS_KEY: 'secret',
    });
  });
});

describe('applyRuntimeOverrides', () => {
  const base = emptyS3ConfigMap();
  base.s3 = [{ ...EMPTY_S3_CONFIG, bucket: 'a', region: 'r0' }];
  base.r2 = [{ ...EMPTY_S3_CONFIG, bucket: 'r2-a' }];

  it('returns the base config when there are no overrides', () => {
    expect(applyRuntimeOverrides(base, {})).toEqual(base);
  });

  it('uses a bucket override for the instance count and matches fields by index', () => {
    const next = applyRuntimeOverrides(base, {
      STORAGE_S3_BUCKET: 'b,c',
      STORAGE_S3_REGION: 'r1,r2',
      STORAGE_S3_ENDPOINT: 'https://s3.test',
    });
    expect(next.s3.map((item) => item.bucket)).toEqual(['b', 'c']);
    expect(next.s3.map((item) => item.region)).toEqual(['r1', 'r2']);
    expect(next.s3.every((item) => item.endpoint === 'https://s3.test')).toBe(true);
  });

  it('does not leak an override into another driver', () => {
    const next = applyRuntimeOverrides(base, { STORAGE_S3_BUCKET: 'b' });
    expect(next.r2[0].bucket).toBe('r2-a');
  });
});
