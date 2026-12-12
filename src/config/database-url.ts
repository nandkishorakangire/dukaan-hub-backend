/**
 * Resolve database URLs from common provider env names.
 *
 * Supports the classic single DATABASE_URL setup and Vercel Postgres naming:
 * - Vercel/Prisma Postgres: DATABASE_URL (direct) + DATABASE_URL_POOLED (pooled)
 * - Vercel Neon: POSTGRES_PRISMA_URL (pooled) + POSTGRES_URL_NON_POOLING (direct)
 *
 * Canonical outputs:
 * - DATABASE_URL: pooled/runtime URL preferred (Prisma Client / app traffic)
 * - DIRECT_DATABASE_URL: direct URL preferred (migrations / schema ops)
 */
const RUNTIME_DATABASE_URL_ALIASES = [
  'DATABASE_URL_POOLED',
  'POSTGRES_PRISMA_URL',
  'PRISMA_DATABASE_URL',
  'DATABASE_URL',
  // Vercel integration-prefixed names (project/env prefix)
  'DUKAANHUB_DATABASE_URL_POOLED',
  'DUKAANHUB_PRISMA_DATABASE_URL',
  'DUKAANHUB_POSTGRES_URL',
  'DUKAANHUB_DATABASE_URL',
  // Supabase Postgres (standard Postgres connection string)
  'SUPABASE_DATABASE_URL',
  'SUPABASE_DB_URL',
  'SUPABASE_POSTGRES_URL',
  'POSTGRES_URL',
  'POSTGRES_URL_NON_POOLING',
  'DATABASE_URL_UNPOOLED',
] as const;

const DIRECT_DATABASE_URL_ALIASES = [
  'DIRECT_DATABASE_URL',
  'POSTGRES_URL_NON_POOLING',
  'DATABASE_URL_UNPOOLED',
  // Vercel/Prisma Postgres convention: DATABASE_URL is the direct connection.
  'DATABASE_URL',
  'DUKAANHUB_DATABASE_URL',
  'DUKAANHUB_POSTGRES_URL',
  'DUKAANHUB_PRISMA_DATABASE_URL',
  'DUKAANHUB_DATABASE_URL_POOLED',
  'SUPABASE_DATABASE_URL',
  'SUPABASE_DB_URL',
  'SUPABASE_POSTGRES_URL',
  'POSTGRES_URL',
  'POSTGRES_PRISMA_URL',
  'PRISMA_DATABASE_URL',
  'DATABASE_URL_POOLED',
] as const;

function isLocalhostUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return ['localhost', '127.0.0.1', '::1', 'host.docker.internal'].includes(u.hostname);
  } catch {
    return /localhost|127\.0\.0\.1|::1|host\.docker\.internal/i.test(url);
  }
}

function firstNonEmpty(names: readonly string[], options?: { preferNonLocalhost?: boolean }): string {
  let localhostFallback = '';
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (!value) continue;
    if (options?.preferNonLocalhost && isLocalhostUrl(value)) {
      if (!localhostFallback) localhostFallback = value;
      continue;
    }
    return value;
  }
  return localhostFallback;
}

function applyDatabaseNameOverride(url: string): string {
  const dbName = (process.env.DATABASE_NAME || process.env.DB_NAME || '').trim();
  if (!url || !dbName) return url;
  try {
    const u = new URL(url);
    // Only override for postgres/postgresql URLs; keep sqlite/file URLs untouched.
    if (!/^postgres(ql)?:$/i.test(u.protocol)) return url;
    u.pathname = `/${encodeURIComponent(dbName)}`;
    return u.toString();
  } catch {
    return url;
  }
}

function composeDatabaseUrlFromParts(): string {
  const host = (process.env.DB_HOST || process.env.DATABASE_HOST || '').trim();
  const user = (process.env.DB_USER || process.env.DATABASE_USER || '').trim();
  const password = process.env.DB_PASSWORD || process.env.DATABASE_PASSWORD || '';
  const dbName = (process.env.DB_NAME || process.env.DATABASE_NAME || '').trim();
  const port = (process.env.DB_PORT || process.env.DATABASE_PORT || '').trim() || '5432';
  if (!host || !user || !dbName) return '';
  const u = new URL(`postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(dbName)}`);
  const schema = (process.env.DB_SCHEMA || '').trim();
  if (schema) u.searchParams.set('schema', schema);
  const sslmode = (process.env.DB_SSLMODE || '').trim();
  if (sslmode) u.searchParams.set('sslmode', sslmode);
  return u.toString();
}

/** Primary (prefer pooled) connection string for Prisma Client runtime traffic. */
export function resolveDatabaseUrl(): string {
  const resolved = firstNonEmpty(RUNTIME_DATABASE_URL_ALIASES, { preferNonLocalhost: true }) || composeDatabaseUrlFromParts();
  return applyDatabaseNameOverride(resolved);
}

/** Direct (prefer non-pooled) connection string for Prisma migrations/introspection. */
export function resolveDirectDatabaseUrl(): string {
  const resolved = firstNonEmpty(DIRECT_DATABASE_URL_ALIASES, { preferNonLocalhost: true }) || resolveDatabaseUrl() || composeDatabaseUrlFromParts();
  return applyDatabaseNameOverride(resolved);
}

/**
 * Normalize env so Prisma and the app see canonical DATABASE_URL/DIRECT_DATABASE_URL.
 * Safe to call multiple times; does not override an explicitly set canonical value
 * except when the Vercel pooled+direct pair is detected.
 */
export function ensureDatabaseUrlEnv(): { databaseUrl: string; directDatabaseUrl: string } {
  const explicitDatabaseUrl = process.env.DATABASE_URL?.trim() || '';
  const pooled = process.env.DATABASE_URL_POOLED?.trim() || '';
  // Vercel integration-prefixed pair (e.g. DUKAANHUB_DATABASE_URL / DUKAANHUB_DATABASE_URL_POOLED)
  const prefixedDirect = process.env.DUKAANHUB_DATABASE_URL?.trim() || '';
  const prefixedPooled = process.env.DUKAANHUB_DATABASE_URL_POOLED?.trim() || '';

  // Vercel Prisma Postgres convention: DATABASE_URL=direct, DATABASE_URL_POOLED=pooled.
  // Prefer the pooled URL for runtime when both are present.
  if (explicitDatabaseUrl && pooled && explicitDatabaseUrl !== pooled) {
    process.env.DIRECT_DATABASE_URL = process.env.DIRECT_DATABASE_URL?.trim() || explicitDatabaseUrl;
    process.env.DATABASE_URL = pooled;
  } else if (prefixedDirect && prefixedPooled && prefixedDirect !== prefixedPooled) {
    process.env.DIRECT_DATABASE_URL = process.env.DIRECT_DATABASE_URL?.trim() || prefixedDirect;
    process.env.DATABASE_URL = process.env.DATABASE_URL?.trim() || prefixedPooled;
  } else {
    const databaseUrl = resolveDatabaseUrl();
    const current = process.env.DATABASE_URL?.trim() || '';
    // Override localhost placeholder when a real provider alias is available (common on Vercel).
    if (databaseUrl && (!current || (isLocalhostUrl(current) && !isLocalhostUrl(databaseUrl)))) {
      process.env.DATABASE_URL = databaseUrl;
    }
    const directDatabaseUrl = resolveDirectDatabaseUrl();
    const currentDirect = process.env.DIRECT_DATABASE_URL?.trim() || '';
    if (directDatabaseUrl && (!currentDirect || (isLocalhostUrl(currentDirect) && !isLocalhostUrl(directDatabaseUrl)))) {
      process.env.DIRECT_DATABASE_URL = directDatabaseUrl;
    }
  }

  // Final fallback: make sure both are set when either is known.
  if (!process.env.DATABASE_URL?.trim() && process.env.DIRECT_DATABASE_URL?.trim()) {
    process.env.DATABASE_URL = process.env.DIRECT_DATABASE_URL;
  }
  if (!process.env.DIRECT_DATABASE_URL?.trim() && process.env.DATABASE_URL?.trim()) {
    process.env.DIRECT_DATABASE_URL = process.env.DATABASE_URL;
  }

  return {
    databaseUrl: process.env.DATABASE_URL?.trim() || '',
    directDatabaseUrl: process.env.DIRECT_DATABASE_URL?.trim() || '',
  };
}

