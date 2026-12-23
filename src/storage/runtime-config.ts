import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  EMPTY_S3_CONFIG,
  type S3ConfigMap,
  type S3Driver,
  type S3StorageConfig,
} from './storage-providers';

/**
 * Runtime-editable storage settings.
 *
 * Only endpoint/credential-style fields are exposed. Security-sensitive knobs
 * (driver selection, private-host allowance, ACLs, shared state) stay env-only.
 * Secrets are encrypted before they reach the settings table and are never
 * returned by the API.
 */

const DRIVERS: S3Driver[] = ['s3', 'r2', 'b2', 'supabase'];
const ENC_PREFIX = 'enc:v1:';

type FieldSpec = {
  suffix: string;
  field: keyof S3StorageConfig;
  secret: boolean;
  label: string;
};

const FIELDS: FieldSpec[] = [
  { suffix: 'BUCKET', field: 'bucket', secret: false, label: 'Bucket(s)' },
  { suffix: 'ENDPOINT', field: 'endpoint', secret: false, label: 'Endpoint' },
  { suffix: 'REGION', field: 'region', secret: false, label: 'Region' },
  { suffix: 'ACCESS_KEY_ID', field: 'accessKeyId', secret: true, label: 'Access key ID' },
  { suffix: 'SECRET_ACCESS_KEY', field: 'secretAccessKey', secret: true, label: 'Secret access key' },
  { suffix: 'PUBLIC_BASE_URL', field: 'publicBaseUrl', secret: false, label: 'Public base URL' },
  { suffix: 'PREFIX', field: 'prefix', secret: false, label: 'Object prefix' },
  { suffix: 'WEIGHT', field: 'weight', secret: false, label: 'Selection weight' },
];

export interface RuntimeStorageKey {
  key: string;
  driver?: S3Driver;
  field?: keyof S3StorageConfig;
  secret: boolean;
  label: string;
}

const BUCKET_KEYS: RuntimeStorageKey[] = DRIVERS.flatMap((driver) =>
  FIELDS.map((spec) => ({
    key: `STORAGE_${driver.toUpperCase()}_${spec.suffix}`,
    driver,
    field: spec.field,
    secret: spec.secret,
    label: `${driver.toUpperCase()} ${spec.label}`,
  })),
);

const GLOBAL_KEYS: RuntimeStorageKey[] = [
  { key: 'STORAGE_BUCKET_STRATEGY', secret: false, label: 'Bucket strategy' },
  { key: 'STORAGE_QUOTA_POLICY', secret: false, label: 'Quota policy' },
  { key: 'STORAGE_ROUTE_IMAGE', secret: false, label: 'Image driver route' },
  { key: 'STORAGE_ROUTE_VIDEO', secret: false, label: 'Video driver route' },
  { key: 'STORAGE_ROUTE_DOCUMENT', secret: false, label: 'Document driver route' },
];

export const RUNTIME_STORAGE_KEYS: RuntimeStorageKey[] = [...BUCKET_KEYS, ...GLOBAL_KEYS];

export function runtimeStorageKey(key: string): RuntimeStorageKey | undefined {
  return RUNTIME_STORAGE_KEYS.find((item) => item.key === key);
}

/** Validates one input value; returns the normalized value. */
export function normalizeRuntimeValue(meta: RuntimeStorageKey, raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (/[\r\n]/.test(value)) throw new Error('Value must be a single line');

  if (!meta.field) {
    if (meta.key === 'STORAGE_BUCKET_STRATEGY' && !['ordered', 'round-robin', 'weighted'].includes(value)) {
      throw new Error('Strategy must be ordered, round-robin or weighted');
    }
    if (meta.key === 'STORAGE_QUOTA_POLICY' && !['fail', 'overflow'].includes(value)) {
      throw new Error('Quota policy must be fail or overflow');
    }
    if (meta.key.startsWith('STORAGE_ROUTE_') && value && !/^[a-z0-9_.,:-]+$/i.test(value)) {
      throw new Error('Route must be a comma-separated list of drivers or driver:alias');
    }
    return value;
  }

  if (meta.field === 'bucket' && value) {
    for (const bucket of value.split(',').map((item) => item.trim())) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/.test(bucket)) {
        throw new Error(`Invalid bucket name "${bucket}"`);
      }
    }
  }
  if ((meta.field === 'endpoint' || meta.field === 'publicBaseUrl') && value) {
    try {
      const url = new URL(value.split(',')[0].trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('bad protocol');
    } catch {
      throw new Error('Must be an http(s) URL');
    }
  }
  if (meta.field === 'prefix' && value.includes('..')) {
    throw new Error('Prefix must not contain ".."');
  }
  if (meta.field === 'weight' && value && !/^\d+(,\d+)*$/.test(value)) {
    throw new Error('Weight must be a positive integer (or comma-separated list)');
  }
  if ((meta.field === 'accessKeyId' || meta.field === 'secretAccessKey') && !value) {
    throw new Error('Credential value cannot be empty');
  }
  return value;
}

function keyFrom(secret: string): Buffer {
  return createHash('sha256').update(secret).digest();
}

export function isEncryptedRuntimeValue(value: string): boolean {
  return value.startsWith(ENC_PREFIX);
}

export function encryptRuntimeSecret(value: string, secret: string): string {
  if (!secret) throw new Error('STORAGE_RUNTIME_SECRET is required to store credentials');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(secret), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `${ENC_PREFIX}${iv.toString('base64url')}.${encrypted.toString(
    'base64url',
  )}.${cipher.getAuthTag().toString('base64url')}`;
}

export function decryptRuntimeSecret(value: string, secret: string): string {
  if (!isEncryptedRuntimeValue(value)) return value;
  if (!secret) throw new Error('STORAGE_RUNTIME_SECRET is required to read credentials');
  const [iv, data, tag] = value.slice(ENC_PREFIX.length).split('.');
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(secret), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/** Decrypts the stored override map, ignoring unknown keys. */
export function decodeRuntimeValues(
  raw: string | null | undefined,
  secret: string,
): Record<string, string> {
  if (!raw) return {};
  const parsed = JSON.parse(raw) as { values?: Record<string, string> };
  const values: Record<string, string> = {};
  for (const [key, stored] of Object.entries(parsed.values ?? {})) {
    if (!runtimeStorageKey(key)) continue;
    const text = String(stored);
    values[key] = isEncryptedRuntimeValue(text) ? decryptRuntimeSecret(text, secret) : text;
  }
  return values;
}

/**
 * Applies runtime overrides on top of the startup config without touching
 * `process.env`. Bucket overrides determine the instance count; every other
 * field accepts one value (all buckets) or N index-aligned values.
 */
export function applyRuntimeOverrides(
  base: S3ConfigMap,
  overrides: Record<string, string>,
): S3ConfigMap {
  const next: S3ConfigMap = {
    s3: [...(base.s3 ?? [])],
    r2: [...(base.r2 ?? [])],
    b2: [...(base.b2 ?? [])],
    supabase: [...(base.supabase ?? [])],
  };

  for (const driver of DRIVERS) {
    const prefix = `STORAGE_${driver.toUpperCase()}_`;
    const relevant = Object.entries(overrides).filter(
      ([key]) => key.startsWith(prefix) && runtimeStorageKey(key)?.driver === driver,
    );
    if (relevant.length === 0) continue;

    const existing = base[driver] ?? [];
    const bucketOverride = relevant.find(([key]) => key === `${prefix}BUCKET`)?.[1];
    const buckets = bucketOverride
      ? bucketOverride.split(',').map((item) => item.trim()).filter(Boolean)
      : existing.map((config) => config.bucket);

    next[driver] = buckets.map((bucket, index) => {
      const block: S3StorageConfig = {
        ...(existing[index] ?? EMPTY_S3_CONFIG),
        bucket,
      };
      for (const [key, raw] of relevant) {
        const meta = runtimeStorageKey(key);
        if (!meta?.field || meta.field === 'bucket') continue;
        const values = String(raw).split(',').map((item) => item.trim());
        const value = values.length === 1 ? values[0] : (values[index] ?? '');
        if (meta.field === 'forcePathStyle' || meta.field === 'setObjectAcl') {
          (block[meta.field] as boolean) = ['true', '1', 'yes'].includes(value.toLowerCase());
        } else if (meta.field === 'weight') {
          block.weight = Math.max(1, Math.round(Number(value) || 1));
        } else if (meta.field === 'quotaBytes') {
          block.quotaBytes = Math.max(0, Math.round(Number(value) || 0)) * 1024 * 1024;
        } else if (meta.field === 'monthlyRequests') {
          block.monthlyRequests = Math.max(0, Math.round(Number(value) || 0));
        } else {
          (block[meta.field] as string) = value;
        }
      }
      return block;
    });
  }

  return next;
}
