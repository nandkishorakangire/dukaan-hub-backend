import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import { extname, resolve, sep } from 'node:path';

export interface RemoteFetchLimits {
  allowedHosts: string[];
  maxBytes: number;
  timeoutMs: number;
  allowPrivateHosts?: boolean;
  maxRedirects?: number;
}

export interface LoadedImage {
  buffer: Buffer;
  contentType: string;
  origin: 'local' | 'remote';
}

const MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
};

export function isRemoteSource(source: string): boolean {
  return /^https?:\/\//i.test(source);
}

/** Pathname when `source` belongs to our own public host, otherwise null. */
export function selfUrlPath(source: string, publicBaseUrl: string): string | null {
  if (!publicBaseUrl || !isRemoteSource(source)) return null;
  try {
    const url = new URL(source);
    const base = new URL(publicBaseUrl);
    return url.host === base.host ? url.pathname : null;
  } catch {
    return null;
  }
}

/**
 * Distinguishes our own public media (`local`) from outside-domain public
 * URLs (`remote`). Relative paths are always local.
 */
export function sourceKind(source: string, publicBaseUrl: string): 'local' | 'remote' {
  if (!isRemoteSource(source)) return 'local';
  return selfUrlPath(source, publicBaseUrl) === null ? 'remote' : 'local';
}

/** Exact host, subdomain (`cdn` matches `a.cdn.com`) or `*` wildcard. */
export function isHostAllowed(hostname: string, allowedHosts: string[]): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return allowedHosts.some((entry) => {
    const rule = entry.trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!rule) return false;
    if (rule === '*') return true;
    return host === rule || host.endsWith(`.${rule}`);
  });
}

/**
 * Rejects loopback, private, link-local, CGNAT, multicast and reserved
 * addresses so a crafted `src` cannot reach the host network or cloud
 * metadata. Unknown/unparsable values fail closed.
 */
export function isPrivateAddress(address: string): boolean {
  const value = address.trim().toLowerCase();
  const version = isIP(value);
  if (version === 4) {
    const [a, b] = value.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local + metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    if (a >= 224) return true; // multicast + reserved
    return false;
  }
  if (version === 6) {
    if (value === '::' || value === '::1') return true;
    if (value.startsWith('fe80') || value.startsWith('fc') || value.startsWith('fd')) return true;
    if (value.startsWith('2001:db8')) return true; // documentation
    if (value.startsWith('64:ff9b')) return true; // NAT64
    if (value.startsWith('::ffff:')) {
      const mapped = value.slice('::ffff:'.length);
      return isIP(mapped) === 4 ? isPrivateAddress(mapped) : true;
    }
    return false;
  }
  return true;
}

export async function assertSafeRemoteUrl(raw: string, limits: RemoteFetchLimits): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new BadRequestException('"src" must be an absolute http(s) URL or a /public path');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BadRequestException('"src" must use http or https');
  }
  if (url.username || url.password) {
    throw new BadRequestException('"src" must not contain credentials');
  }

  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!isHostAllowed(host, limits.allowedHosts)) {
    throw new ForbiddenException(`Image host "${host}" is not on the CDN allowlist`);
  }

  if (!limits.allowPrivateHosts) {
    const addresses = await lookup(host, { all: true }).catch(() => []);
    if (addresses.length === 0) {
      throw new BadGatewayException(`Could not resolve image host "${host}"`);
    }
    if (addresses.some((entry) => isPrivateAddress(entry.address))) {
      throw new ForbiddenException(`Image host "${host}" resolves to a private address`);
    }
  }

  return url;
}

async function readCappedBody(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) return Buffer.from(await response.arrayBuffer());

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new PayloadTooLargeException(`Image exceeds the ${maxBytes} byte limit`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

interface RemoteResponse {
  buffer: Buffer;
  contentType: string;
  finalUrl: string;
}

/** Shared redirect/host/address/size-checked fetch for images and manifests. */
async function fetchRemote(
  source: string,
  limits: RemoteFetchLimits,
  accept: string,
): Promise<RemoteResponse> {
  let current = source;
  const maxRedirects = limits.maxRedirects ?? 3;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const url = await assertSafeRemoteUrl(current, limits);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limits.timeoutMs);

    try {
      const response = await fetch(url, {
        redirect: 'manual',
        signal: controller.signal,
        headers: { accept, 'user-agent': 'DukaanHub-CDN/1.0' },
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => undefined);
        if (!location) throw new BadGatewayException('Upstream redirect had no location');
        current = new URL(location, url).toString();
        continue;
      }

      if (!response.ok) {
        throw new BadGatewayException(`Upstream source responded with ${response.status}`);
      }

      const contentType = (response.headers.get('content-type') ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase();

      const declaredLength = Number(response.headers.get('content-length') ?? 0);
      if (declaredLength > limits.maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw new PayloadTooLargeException(`Source exceeds the ${limits.maxBytes} byte limit`);
      }

      const buffer = await readCappedBody(response, limits.maxBytes);
      if (buffer.length === 0) throw new BadGatewayException('Upstream source was empty');
      return { buffer, contentType, finalUrl: url.toString() };
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      if (error?.name === 'AbortError') {
        throw new BadGatewayException('Upstream request timed out');
      }
      throw new BadGatewayException(`Could not fetch upstream source: ${error?.message || error}`);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new BadGatewayException('Too many upstream redirects');
}

/** Fetches a remote image with redirect, host, address and size checks. */
export async function fetchRemoteImage(
  source: string,
  limits: RemoteFetchLimits,
): Promise<LoadedImage> {
  const response = await fetchRemote(
    source,
    limits,
    'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5',
  );
  if (!response.contentType.startsWith('image/')) {
    throw new UnsupportedMediaTypeException('Upstream source is not an image');
  }
  return { buffer: response.buffer, contentType: response.contentType, origin: 'remote' };
}

/** Fetches a text resource (HLS/DASH manifest) under the same safety rules. */
export async function fetchRemoteText(
  source: string,
  limits: RemoteFetchLimits,
): Promise<{ body: string; contentType: string; finalUrl: string }> {
  const response = await fetchRemote(
    source,
    limits,
    'application/vnd.apple.mpegurl,application/x-mpegurl,application/dash+xml,application/xml,text/xml,text/plain,*/*;q=0.5',
  );
  if (/^(video|audio|image)\//.test(response.contentType)) {
    throw new UnsupportedMediaTypeException('Upstream source is not a text manifest');
  }
  return {
    body: response.buffer.toString('utf8'),
    contentType: response.contentType,
    finalUrl: response.finalUrl,
  };
}

/** Replaces a source's origin with another base (multi-origin failover). */
export function swapOrigin(source: string, origin: string): string {
  try {
    const url = new URL(source);
    const base = new URL(origin);
    url.protocol = base.protocol;
    url.host = base.host;
    return url.toString();
  } catch {
    return source;
  }
}

/**
 * Resolves a local `src` under `<storageRoot>/public` only, rejecting path
 * traversal and private areas such as `/files` or `/private`.
 */
export function localImagePath(storageRoot: string, source: string): string {
  const raw = source.replace(/^local:/i, '').replace(/^\/+/, '');
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new BadRequestException('"src" contains an invalid path escape');
  }

  const publicRoot = resolve(storageRoot, 'public');
  const target = resolve(storageRoot, decoded);
  if (target !== publicRoot && !target.startsWith(publicRoot + sep)) {
    throw new ForbiddenException('Local image sources must live under /public');
  }
  return target;
}

export async function readLocalImage(
  storageRoot: string,
  source: string,
  maxBytes: number,
): Promise<LoadedImage> {
  const path = localImagePath(storageRoot, source);
  let info;
  try {
    info = await stat(path);
  } catch {
    throw new NotFoundException('Local image not found');
  }
  if (!info.isFile()) throw new NotFoundException('Local image not found');
  if (info.size > maxBytes) {
    throw new PayloadTooLargeException(`Image exceeds the ${maxBytes} byte limit`);
  }

  // A symlink inside /public must not escape it.
  const publicRoot = resolve(storageRoot, 'public');
  const real = await realpath(path).catch(() => path);
  if (real !== publicRoot && !real.startsWith(publicRoot + sep)) {
    throw new ForbiddenException('Local image resolves outside /public');
  }

  const contentType = MIME_BY_EXTENSION[extname(path).toLowerCase()] ?? '';
  if (!contentType.startsWith('image/')) {
    throw new UnsupportedMediaTypeException('Local source is not a supported image');
  }

  return { buffer: await readFile(path), contentType, origin: 'local' };
}

/**
 * Asks photo providers for a source at least as large as the target so sharp
 * downsamples instead of upscaling a thumbnail. Mirrors each provider's own
 * sizing convention: Unsplash query params, Picsum path segments, Placehold
 * path size.
 */
export function sizedUpstreamUrl(source: string, width: number): string {
  if (!Number.isFinite(width) || width <= 0) return source;
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    return source;
  }

  const host = url.hostname.toLowerCase();
  const target = Math.max(1, Math.round(width));

  if (host === 'images.unsplash.com' || host.endsWith('.unsplash.com')) {
    const existing = Number(url.searchParams.get('w') ?? 0);
    url.searchParams.set('w', String(Math.max(existing || 0, target)));
    if (!url.searchParams.has('q')) url.searchParams.set('q', '72');
    if (!url.searchParams.has('auto')) url.searchParams.set('auto', 'format');
    if (!url.searchParams.has('fit')) url.searchParams.set('fit', 'crop');
    return url.toString();
  }

  if (host === 'picsum.photos' || host.endsWith('.picsum.photos')) {
    const parts = url.pathname.split('/');
    const sizes: number[] = [];
    while (parts.length > 0 && sizes.length < 2 && /^\d+$/.test(parts[parts.length - 1])) {
      sizes.unshift(Number(parts.pop()));
    }
    if (sizes.length === 1) {
      parts.push(String(target));
    } else if (sizes.length === 2 && sizes[0] > 0) {
      parts.push(String(target), String(Math.max(1, Math.round((target * sizes[1]) / sizes[0]))));
    }
    url.pathname = parts.join('/');
    return url.toString();
  }

  if (host === 'placehold.co' || host.endsWith('.placehold.co')) {
    const parts = url.pathname.split('/');
    const match = /^(\d+)(?:x(\d+))?(@[23]x)?(?:\.(svg|png|jpe?g|gif|webp|avif))?$/i.exec(
      parts[1] ?? '',
    );
    if (match) {
      const ratio = match[2] ? Number(match[2]) / Math.max(1, Number(match[1])) : 1;
      const height = Math.max(1, Math.round(target * ratio));
      parts[1] = `${target}x${height}${match[3] ?? ''}${match[4] ? `.${match[4]}` : ''}`;
      url.pathname = parts.join('/');
    }
    return url.toString();
  }

  return source;
}
