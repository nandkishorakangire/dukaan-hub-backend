import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * HLS/DASH manifest rewriting for the video CDN.
 *
 * The backend never carries video bytes. It fetches a manifest, rewrites its
 * resource URIs to a CDN origin, embeds a short-lived signed token, and hands
 * the text back to the player. Everything here is pure string work so it can be
 * tested without a network.
 */

export type ManifestKind = 'hls' | 'dash';

export interface ManifestRewriteOptions {
  /** Final URL of the fetched manifest; relative URIs resolve against it. */
  manifestUrl: string;
  /** Replace the upstream origin with this CDN origin, keeping path/query. */
  origin?: string;
  /** Query parameter carrying the signed token. */
  tokenParam?: string;
  /** Signed token embedded into every rewritten resource URI. */
  token?: string;
}

export interface ManifestTokenOptions {
  secret: string;
  /** Path prefix the token authorizes (an ACL). */
  pathPrefix: string;
  /** Expiry as an epoch timestamp in milliseconds. */
  expiresAt: number;
  /** Optional IP binding. */
  clientIp?: string;
  /** Optional viewer binding (audit/attribution). */
  userId?: string;
}

const DEFAULT_TOKEN_PARAM = '__token__';

export function detectManifestKind(
  url: string,
  contentType: string,
  body: string,
): ManifestKind | null {
  const type = (contentType ?? '').toLowerCase();
  const trimmed = body.trimStart();
  if (
    /\.m3u8(?:[?#]|$)/i.test(url) ||
    type.includes('mpegurl') ||
    trimmed.startsWith('#EXTM3U')
  ) {
    return 'hls';
  }
  if (
    /\.mpd(?:[?#]|$)/i.test(url) ||
    type.includes('dash+xml') ||
    (trimmed.startsWith('<') && /<MPD[\s>]/i.test(body))
  ) {
    return 'dash';
  }
  return null;
}

/** Signs `exp~acl~[ip]~[uid]~hmac` with HMAC-SHA256 (base64url). */
export function signManifestToken(options: ManifestTokenOptions): string {
  const parts = [
    `exp=${Math.floor(options.expiresAt / 1000)}`,
    `acl=${encodeURIComponent(options.pathPrefix)}`,
  ];
  if (options.clientIp) parts.push(`ip=${options.clientIp}`);
  if (options.userId) parts.push(`uid=${encodeURIComponent(options.userId)}`);
  const payload = parts.join('~');
  const hmac = createHmac('sha256', options.secret).update(payload).digest('base64url');
  return `${payload}~hmac=${hmac}`;
}

/** Verifies expiry, ACL, optional IP/user binding and the HMAC. */
export function verifyManifestToken(
  token: string,
  options: { secret: string; path: string; now?: number; clientIp?: string; userId?: string },
): boolean {
  const parts = token.split('~');
  const values = new Map<string, string>();
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq > 0) values.set(part.slice(0, eq), part.slice(eq + 1));
  }

  const expires = Number(values.get('exp'));
  if (!Number.isFinite(expires) || expires * 1000 < (options.now ?? Date.now())) return false;

  const acl = values.get('acl');
  if (acl) {
    let prefix: string;
    try {
      prefix = decodeURIComponent(acl);
    } catch {
      return false;
    }
    if (!options.path.startsWith(prefix)) return false;
  }

  const ip = values.get('ip');
  if (ip && ip !== options.clientIp) return false;

  const uid = values.get('uid');
  if (uid) {
    let boundUser: string;
    try {
      boundUser = decodeURIComponent(uid);
    } catch {
      return false;
    }
    if (boundUser !== options.userId) return false;
  }

  const expected = createHmac('sha256', options.secret)
    .update(parts.filter((part) => !part.startsWith('hmac=')).join('~'))
    .digest('base64url');
  const actual = values.get('hmac') ?? '';
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Appends/replaces a raw query parameter without percent-encoding the value. */
function withRawParam(url: string, key: string, value: string): string {
  const hashIndex = url.indexOf('#');
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
  const withoutHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const queryIndex = withoutHash.indexOf('?');
  const base = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const query = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : '';
  const pairs = query
    .split('&')
    .filter(Boolean)
    .filter((pair) => pair.split('=')[0] !== key);
  pairs.push(`${key}=${value}`);
  return `${base}?${pairs.join('&')}${hash}`;
}

function applyOrigin(absolute: string, origin?: string): string {
  if (!origin) return absolute;
  try {
    const url = new URL(absolute);
    const base = new URL(origin);
    return `${base.origin}${url.pathname}${url.search}`;
  } catch {
    return absolute;
  }
}

function rewriteUri(uri: string, options: ManifestRewriteOptions): string {
  const value = uri.trim();
  if (!value || /^(data:|blob:|skd:|urn:|#)/i.test(value)) return uri;

  let resolved: URL;
  let manifest: URL;
  try {
    manifest = new URL(options.manifestUrl);
    resolved = new URL(value, manifest);
  } catch {
    return uri;
  }

  // Leave absolute foreign origins (ad servers, third-party keys) alone.
  if (resolved.origin !== manifest.origin) return uri;

  const absolute = applyOrigin(resolved.toString(), options.origin);
  const token = options.token;
  return token ? withRawParam(absolute, options.tokenParam ?? DEFAULT_TOKEN_PARAM, token) : absolute;
}

export function rewriteHlsManifest(body: string, options: ManifestRewriteOptions): string {
  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (match, uri: string) => {
          const rewritten = rewriteUri(uri, options);
          return rewritten === uri ? match : `URI="${rewritten}"`;
        });
      }
      return rewriteUri(trimmed, options);
    })
    .join('\n');
}

function rewriteDashTemplate(
  template: string,
  baseUrl: string,
  options: ManifestRewriteOptions,
): string {
  // `$Number$` and friends are valid URL path characters, so resolving the
  // template like a normal URI keeps the placeholders intact.
  return rewriteUri(template, { ...options, manifestUrl: baseUrl });
}

export function rewriteDashManifest(body: string, options: ManifestRewriteOptions): string {
  let templateBase = options.manifestUrl;

  let output = body.replace(
    /(<BaseURL[^>]*>)([^<]+)(<\/BaseURL>)/gi,
    (_match, open: string, value: string, close: string) => {
      // BaseURL is a resolution base, not a resource: rewrite the origin but
      // do not embed a token into it.
      const rewritten = rewriteUri(value.trim(), {
        ...options,
        manifestUrl: templateBase,
        token: undefined,
      });
      if (rewritten !== value.trim()) templateBase = rewritten;
      return `${open}${rewritten}${close}`;
    },
  );

  output = output.replace(
    /\b(media|initialization|sourceURL)="([^"]+)"/gi,
    (match, attribute: string, value: string) => {
      const rewritten = rewriteDashTemplate(value, templateBase, options);
      return rewritten === value ? match : `${attribute}="${rewritten}"`;
    },
  );

  return output;
}
