import { s3BlocksFromEnv, type S3StorageConfig } from '../storage/storage-providers';

/**
 * Resolves a backend public asset (for example
 * `public/assets/grocery-demo-banner.svg`) to its object-storage URL.
 *
 * Public assets are uploaded by `npm run sync:public-assets` to the
 * S3-compatible bucket (Supabase Storage in production). When several buckets
 * are configured, the first bucket's public base is used. When no public base
 * is configured we return undefined so callers can keep the local served path
 * for development.
 */
const S3_DRIVERS = new Set(['s3', 'r2', 'b2', 'supabase']);

function activeS3Block(env: NodeJS.ProcessEnv): S3StorageConfig | undefined {
  const configuredDriver = (env.STORAGE_DRIVER ?? '').trim().toLowerCase();
  // Legacy callers only set STORAGE_S3_*; keep that working when no driver is set.
  const driver = configuredDriver || (env.STORAGE_S3_BUCKET ? 's3' : 'local');
  if (!S3_DRIVERS.has(driver)) return undefined;

  const own = s3BlocksFromEnv(`STORAGE_${driver.toUpperCase()}`, env);
  if (own.length > 0) return own[0];
  // Mirrors StorageService: STORAGE_S3_* is the fallback for the active driver.
  return s3BlocksFromEnv('STORAGE_S3', env)[0];
}

export function publicAssetUrl(
  path: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const key = path.replace(/^\/+/, '');
  // One stable CDN hostname in front of every bucket is preferable to picking
  // a single bucket's public base.
  const cdnBase = (env.PUBLIC_ASSETS_CDN_BASE_URL ?? '').trim().replace(/\/$/, '');
  if (cdnBase) return `${cdnBase}/${key}`;

  const block = activeS3Block(env);
  if (!block?.publicBaseUrl) return undefined;

  const objectKey = [block.prefix, key].filter(Boolean).join('/');
  return `${block.publicBaseUrl.replace(/\/$/, '')}/${objectKey}`;
}
