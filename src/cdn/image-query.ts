import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';

/**
 * General image-CDN query convention.
 *
 * The parameter names follow the de-facto imgix/Unsplash vocabulary (`w`, `h`,
 * `q`, `fm`, `fit`, `auto`, `dpr`, `blur`, `mono`, `bg`) because that is what
 * both our demo providers and most image tooling already speak. Aliases from
 * Cloudinary-style callers (`width`, `quality`, `format`, `grayscale`) are
 * accepted too, so the endpoint is forgiving without inventing a new dialect.
 */

export type ImageFit = 'cover' | 'contain' | 'fill' | 'inside' | 'outside';
export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'avif' | 'gif';

export interface ImageQueryLimits {
  maxDimension: number;
  defaultQuality: number;
}

export interface ImageQuery {
  source: string;
  /** Target width in device pixels (already multiplied by `dpr`). */
  width?: number;
  /** Target height in device pixels (already multiplied by `dpr`). */
  height?: number;
  quality: number;
  /** Explicit output format from `fm`. */
  format?: ImageFormat;
  /** `auto=format` (or `fm=auto`) asks for Accept-based negotiation. */
  autoFormat: boolean;
  fit: ImageFit;
  dpr: number;
  /** Gaussian blur sigma, 0 disables it. */
  blur: number;
  monochrome: boolean;
  background?: string;
}

type RawQuery = Record<string, unknown>;

const FORMAT_ALIASES: Record<string, ImageFormat | undefined> = {
  jpg: 'jpeg',
  jpeg: 'jpeg',
  png: 'png',
  webp: 'webp',
  avif: 'avif',
  gif: 'gif',
};

const FIT_ALIASES: Record<string, ImageFit | undefined> = {
  cover: 'cover',
  crop: 'cover',
  contain: 'contain',
  clip: 'inside',
  inside: 'inside',
  fill: 'fill',
  outside: 'outside',
};

export const ACCEPTED_FORMATS = [...new Set(Object.values(FORMAT_ALIASES))] as ImageFormat[];

function firstValue(raw: RawQuery, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = raw[name];
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      const first = value[0];
      return first === undefined || first === null ? undefined : String(first);
    }
    return String(value);
  }
  return undefined;
}

function parseInteger(
  value: string | undefined,
  field: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new BadRequestException(`"${field}" must be a number`);
  }
  const rounded = Math.round(parsed);
  if (rounded < min || rounded > max) {
    throw new BadRequestException(`"${field}" must be between ${min} and ${max}`);
  }
  return rounded;
}

function parseBoolean(value: string | undefined, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (/^(1|true|yes|on)$/i.test(value)) return true;
  if (/^(0|false|no|off)$/i.test(value)) return false;
  throw new BadRequestException(`"${field}" must be true/false (or 1/0)`);
}

/** Expands #rgb/#rgba to #rrggbb/#rrggbbaa and validates the hex colour. */
export function normalizeHexColor(value: string): string {
  const hex = value.trim().replace(/^#/, '').toLowerCase();
  if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(hex)) {
    throw new BadRequestException('"bg" must be a hex colour such as #f3f4f6');
  }
  if (hex.length === 3 || hex.length === 4) {
    return `#${hex
      .split('')
      .map((char) => char + char)
      .join('')}`;
  }
  return `#${hex}`;
}

export function parseImageQuery(raw: RawQuery, limits: ImageQueryLimits): ImageQuery {
  const source = firstValue(raw, 'src', 'url', 'source')?.trim();
  if (!source) {
    throw new BadRequestException('"src" is required (an absolute http(s) URL or a /public path)');
  }

  const dpr = parseInteger(firstValue(raw, 'dpr'), 'dpr', 1, 3) ?? 1;
  const requestedWidth = parseInteger(firstValue(raw, 'w', 'width'), 'w', 1, limits.maxDimension);
  const requestedHeight = parseInteger(firstValue(raw, 'h', 'height'), 'h', 1, limits.maxDimension);
  const width =
    requestedWidth !== undefined
      ? Math.min(limits.maxDimension, requestedWidth * dpr)
      : undefined;
  const height =
    requestedHeight !== undefined
      ? Math.min(limits.maxDimension, requestedHeight * dpr)
      : undefined;

  const quality =
    parseInteger(firstValue(raw, 'q', 'quality'), 'q', 1, 100) ?? limits.defaultQuality;

  const formatRaw = firstValue(raw, 'fm', 'format')?.trim().toLowerCase();
  let format: ImageFormat | undefined;
  let autoFormat = false;
  if (formatRaw === 'auto') {
    autoFormat = true;
  } else if (formatRaw) {
    format = FORMAT_ALIASES[formatRaw];
    if (!format) {
      throw new BadRequestException(`"fm" must be one of ${ACCEPTED_FORMATS.join(', ')} or auto`);
    }
  }
  const autoRaw = firstValue(raw, 'auto')?.toLowerCase();
  if (autoRaw?.split(',').some((part) => part.trim() === 'format')) autoFormat = true;

  const fitRaw = firstValue(raw, 'fit')?.trim().toLowerCase();
  const fit = (fitRaw ? FIT_ALIASES[fitRaw] : undefined) ?? 'cover';
  if (fitRaw && !FIT_ALIASES[fitRaw]) {
    throw new BadRequestException('"fit" must be one of cover, contain, fill, inside, outside');
  }

  const backgroundRaw = firstValue(raw, 'bg', 'background');

  return {
    source,
    width,
    height,
    quality,
    format,
    autoFormat,
    fit,
    dpr,
    blur: parseInteger(firstValue(raw, 'blur'), 'blur', 0, 100) ?? 0,
    monochrome: parseBoolean(firstValue(raw, 'mono', 'monochrome', 'grayscale'), 'mono') ?? false,
    background: backgroundRaw ? normalizeHexColor(backgroundRaw) : undefined,
  };
}

/**
 * Picks the output format: an explicit `fm` wins, otherwise the Accept header
 * is negotiated (AVIF → WebP → JPEG). A missing Accept header gets WebP, which
 * every current client of this API can decode.
 */
export function negotiateFormat(accept: string | undefined, query: ImageQuery): ImageFormat {
  if (query.format) return query.format;
  const value = (accept ?? '').toLowerCase();
  if (value.includes('image/avif')) return 'avif';
  if (value.includes('image/webp') || value.includes('*/*') || !value) return 'webp';
  return 'jpeg';
}

export function formatExtension(format: ImageFormat): string {
  return format === 'jpeg' ? 'jpg' : format;
}

export function contentTypeFor(format: ImageFormat): string {
  return `image/${format}`;
}

function canonicalSource(source: string): string {
  if (!/^https?:\/\//i.test(source)) return source.replace(/\/{2,}/g, '/');
  try {
    const url = new URL(source);
    url.hash = '';
    return url.toString();
  } catch {
    return source;
  }
}

/** Stable cache key for one exact rendered variant. */
export function cacheKey(query: ImageQuery, format: ImageFormat): string {
  const canonical = JSON.stringify({
    src: canonicalSource(query.source),
    w: query.width ?? null,
    h: query.height ?? null,
    q: query.quality,
    fm: format,
    fit: query.fit,
    dpr: query.dpr,
    blur: query.blur,
    mono: query.monochrome,
    bg: query.background ?? null,
  });
  return createHash('sha256').update(canonical).digest('hex');
}
