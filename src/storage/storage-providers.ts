/**
 * S3-compatible storage adapters.
 *
 * Every driver has its own configuration block so R2, B2, Supabase and AWS S3
 * can coexist. Each block may describe one or many buckets: comma-separated
 * values are index-aligned (a single value applies to every bucket), and named
 * sub-blocks (`STORAGE_S3_PRIMARY_*`) are supported too. The legacy
 * single-bucket setup (`STORAGE_S3_*` for whichever driver is selected) is still
 * honoured, but only for the preferred driver.
 */

export type S3Driver = 's3' | 'r2' | 'b2' | 'supabase';

export interface S3StorageConfig {
  /** Stable, human-readable instance name (for status and asset metadata). */
  alias: string;
  bucket: string;
  region: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  publicBaseUrl: string;
  prefix: string;
  setObjectAcl: boolean;
  /** Relative share for weighted bucket selection (default 1). */
  weight: number;
  /** Free-tier/plan cap in bytes; 0 means unlimited. */
  quotaBytes: number;
  /** Monthly request budget; 0 means unlimited. */
  monthlyRequests: number;
  /** Fail over to the next bucket even on 4xx errors (e.g. separate credentials). */
  failoverOnAnyError: boolean;
}

export type S3ConfigMap = Record<S3Driver, S3StorageConfig[]>;

export const S3_DRIVERS: readonly S3Driver[] = ['s3', 'r2', 'b2', 'supabase'];

export const EMPTY_S3_CONFIG: S3StorageConfig = {
  alias: '',
  bucket: '',
  region: '',
  endpoint: '',
  accessKeyId: '',
  secretAccessKey: '',
  forcePathStyle: false,
  publicBaseUrl: '',
  prefix: '',
  setObjectAcl: false,
  weight: 1,
  quotaBytes: 0,
  monthlyRequests: 0,
  failoverOnAnyError: false,
};

export function isS3Driver(driver: string): driver is S3Driver {
  return (S3_DRIVERS as readonly string[]).includes(driver);
}

export function emptyS3ConfigMap(): S3ConfigMap {
  return { s3: [], r2: [], b2: [], supabase: [] };
}

function csv(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseBool(value: string | undefined): boolean {
  return ['true', '1', 'yes', 'y', 'on'].includes((value ?? '').trim().toLowerCase());
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A URL/path-safe alias derived from a bucket name. */
export function bucketAlias(bucket: string): string {
  return bucket
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

/** Reads one block (`PREFIX_*`) as an array of bucket configs. */
function parseBucketBlock(prefix: string, env: NodeJS.ProcessEnv): S3StorageConfig[] {
  const buckets = csv(env[`${prefix}_BUCKET`]);
  if (buckets.length === 0) return [];

  const pick = (field: string): string[] => {
    const values = csv(env[`${prefix}_${field}`]);
    if (values.length === 0) return buckets.map(() => '');
    if (values.length === 1) return buckets.map(() => values[0]);
    if (values.length === buckets.length) return values;
    throw new Error(
      `${prefix}_${field} must contain 1 value or ${buckets.length} comma-separated values to match ${prefix}_BUCKET`,
    );
  };

  const aliases = pick('ALIAS');
  const regions = pick('REGION');
  const endpoints = pick('ENDPOINT');
  const accessKeyIds = pick('ACCESS_KEY_ID');
  const secretAccessKeys = pick('SECRET_ACCESS_KEY');
  const forcePathStyles = pick('FORCE_PATH_STYLE');
  const publicBaseUrls = pick('PUBLIC_BASE_URL');
  const keyPrefixes = pick('PREFIX');
  const setObjectAcls = pick('SET_OBJECT_ACL');
  const failoverOnAnyErrors = pick('FAILOVER_ON_ANY_ERROR');
  const weights = pick('WEIGHT');
  const quotasMb = pick('QUOTA_MB');
  const monthlyRequests = pick('MONTHLY_REQUESTS');

  return buckets.map((bucket, index) => ({
    alias: aliases[index] || bucketAlias(bucket) || `b${index}`,
    bucket,
    region: regions[index],
    endpoint: endpoints[index].replace(/\/$/, ''),
    accessKeyId: accessKeyIds[index],
    secretAccessKey: secretAccessKeys[index],
    forcePathStyle: parseBool(forcePathStyles[index]),
    publicBaseUrl: publicBaseUrls[index].replace(/\/$/, ''),
    prefix: keyPrefixes[index].replace(/^\/+|\/+$/g, ''),
    setObjectAcl: parseBool(setObjectAcls[index]),
    weight: Math.max(1, Math.round(Number(weights[index]) || 1)),
    quotaBytes: Math.max(0, Math.round(Number(quotasMb[index]) || 0)) * 1024 * 1024,
    monthlyRequests: Math.max(0, Math.round(Number(monthlyRequests[index]) || 0)),
    failoverOnAnyError: parseBool(failoverOnAnyErrors[index]),
  }));
}

/** Named sub-blocks such as `STORAGE_S3_PRIMARY_BUCKET`. */
function namedBlockPrefixes(prefix: string, env: NodeJS.ProcessEnv): string[] {
  const pattern = new RegExp(`^${escapeRegExp(prefix)}_([A-Z0-9_]+)_BUCKET$`);
  const names = new Set<string>();
  for (const key of Object.keys(env)) {
    const match = pattern.exec(key);
    if (match?.[1]) names.add(match[1]);
  }
  return [...names].sort();
}

/**
 * Reads one provider family, e.g. `STORAGE_R2_*`.
 *
 * The base block may contain N comma-separated buckets. Named blocks are added
 * after it, sorted by name, with the lowercase name as their alias.
 */
export function s3BlocksFromEnv(
  prefix: string,
  env: NodeJS.ProcessEnv = process.env,
): S3StorageConfig[] {
  const blocks = parseBucketBlock(prefix, env);
  for (const name of namedBlockPrefixes(prefix, env)) {
    const named = parseBucketBlock(`${prefix}_${name}`, env).map((block) => ({
      ...block,
      alias: name.toLowerCase(),
    }));
    blocks.push(...named);
  }
  return blocks;
}

/**
 * Every bucket config for one driver.
 *
 * A driver's own block always wins. The shared `STORAGE_S3_*` block is only a
 * legacy fallback for the selected driver, so one bucket no longer makes every
 * S3-compatible provider look configured.
 */
export function resolveS3Configs(
  blocks: S3ConfigMap,
  preferredDriver: string,
  driver: S3Driver,
): S3StorageConfig[] {
  const own = blocks[driver] ?? [];
  if (own.length > 0) return own;
  if (driver === preferredDriver && (blocks.s3?.length ?? 0) > 0) return blocks.s3;
  return [];
}

/**
 * Drivers that have at least one bucket. In legacy single-bucket mode (the
 * selected driver has no block of its own but `STORAGE_S3_*` is set), the
 * shared bucket belongs to the selected driver rather than to `s3`.
 */
export function configuredS3Drivers(blocks: S3ConfigMap, preferredDriver: string): S3Driver[] {
  const own = S3_DRIVERS.filter((driver) => (blocks[driver]?.length ?? 0) > 0);
  if (
    isS3Driver(preferredDriver) &&
    (blocks[preferredDriver]?.length ?? 0) === 0 &&
    (blocks.s3?.length ?? 0) > 0
  ) {
    return [
      preferredDriver,
      ...own.filter((driver) => driver !== 's3' && driver !== preferredDriver),
    ];
  }
  return own;
}
