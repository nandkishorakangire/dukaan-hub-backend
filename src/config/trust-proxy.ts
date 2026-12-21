/**
 * Parses TRUST_PROXY for Express `app.set('trust proxy', ...)`.
 *
 * - empty / false / 0  -> do not trust X-Forwarded-For (direct connections)
 * - true              -> trust every hop (only when the app is unreachable directly)
 * - 1, 2, ...         -> trust that many proxy hops (1 on Vercel-style deployments)
 * - other values      -> passed through (e.g. "loopback" or a comma-separated subnet list)
 */
export type TrustProxySetting = boolean | number | string;

export function parseTrustProxy(value: string | undefined): TrustProxySetting {
  const raw = (value ?? '').trim();
  if (!raw || raw === '0' || raw.toLowerCase() === 'false') return false;
  if (raw.toLowerCase() === 'true') return true;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}
