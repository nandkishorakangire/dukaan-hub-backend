# Image CDN (`/api/v1/cdn/image`)

The backend can act as the image origin/CDN for the app: one endpoint accepts a
source image plus general-purpose sizing/format parameters, normalises them,
fetches (or reads) the source, resizes/transcodes it with `sharp`, caches the
result on disk and serves it with immutable cache headers.

```
GET /api/v1/cdn/image?src=<url-or-public-path>&w=400&h=300&fit=cover&q=72&fm=webp
```

It is public (no JWT), throttled at 600 requests/minute per client, and returns
the image bytes directly.

## Examples

```http
# Remote demo photo, thumbnail box, modern format
GET /api/v1/cdn/image?src=https%3A%2F%2Fimages.unsplash.com%2Fphoto-1542838132-92c53300491e&w=400&h=300&fit=cover&q=72&fm=webp

# Local public upload, negotiate format from Accept
GET /api/v1/cdn/image?src=/public/media/image/abc123.webp&w=800&auto=format

# Text placeholder, keep its colours, resize to 240px
GET /api/v1/cdn/image?src=https%3A%2F%2Fplacehold.co%2F120x120%2Fe5e7eb%2F6b7280%3Ftext%3DItem&w=240

# Blurred, grayscale avatar
GET /api/v1/cdn/image?src=https%3A%2F%2Fi.pravatar.cc%2F300&w=96&blur=8&mono=1
```

Remember to URL-encode `src` when it contains its own query string.

## Parameters

| Param | Aliases | Range / values | Default | Applies to |
| --- | --- | --- | --- | --- |
| `src` | `url`, `source` | absolute `http(s)` URL or `/public/...` path | required | — |
| `w` | `width` | 1 – `CDN_MAX_DIMENSION` | source width | resize |
| `h` | `height` | 1 – `CDN_MAX_DIMENSION` | auto (aspect kept) | resize |
| `q` | `quality` | 1 – 100 | `CDN_DEFAULT_QUALITY` (72) | lossy formats |
| `fm` | `format` | `jpeg`, `png`, `webp`, `avif`, `gif`, `auto` | negotiated | encoding |
| `fit` | `crop`, `clip` | `cover`, `contain`, `fill`, `inside`, `outside` | `cover` | resize |
| `auto` | — | `format`, `format,compress` | off | format negotiation |
| `dpr` | — | 1 – 3 | 1 | multiplies `w`/`h` |
| `blur` | — | 0 – 100 (sigma) | 0 (off) | all |
| `mono` | `monochrome`, `grayscale` | `1/0`, `true/false`, `yes/no` | false | all |
| `bg` | `background` | hex `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa` | `#ffffff` for JPEG | contain/fill |

Validation is strict: unknown numeric ranges, formats, fits, booleans or colours
return `400`. Unknown parameter names are ignored so cache-busters and provider
metadata can ride along.

## Format negotiation

1. An explicit `fm=jpeg|png|webp|avif|gif` always wins.
2. Else `auto=format` (or `fm=auto`) negotiates from the `Accept` header:
   AVIF → WebP → JPEG.
3. Else the same negotiation applies, defaulting to WebP when `Accept` is
   missing or `*/*`.

`Content-Type` is the actual encoded type; `Vary: Accept` is set so shared
caches keep variants apart.

## Source rules

**Remote URLs** must:

- use `http` or `https`, with no embedded credentials;
- match the `CDN_ALLOWED_HOSTS` allowlist (exact host or subdomain; `*` allows
  any host);
- resolve only to public addresses — loopback, RFC1918, link-local (including
  cloud metadata `169.254.169.254`), CGNAT, multicast, reserved and IPv6
  equivalents are rejected (unless `CDN_ALLOW_PRIVATE_HOSTS=true` in local dev);
- redirect at most 3 times, with every hop re-validated;
- return `image/*`, within the byte cap and timeout.

**Local paths** must stay under `<storage root>/public`:

```
/public/media/image/abc.webp     ✅
/public/assets/image/logo.png    ✅
/files/document/private.pdf     ❌ 403
/public/../private/secret      ❌ 403
```

**Our own public host** is handled specially: `https://<PUBLIC_BASE_URL>/public/...`
is read from local storage (never fetched over the network), while any other path
on that host is refused to prevent self-proxy loops. `X-Image-Source: local|remote`
on every response makes the split visible.

## Upstream sizing

For known demo providers the source is fetched at roughly 2× the target before
`sharp` downsamples, using each provider's own convention:

| Provider host | Upstream rewrite |
| --- | --- |
| `images.unsplash.com` | `w` raised to the target (never lowered), `q=72`, `auto=format`, `fit=crop` added when absent |
| `picsum.photos` | path size scaled, aspect ratio preserved |
| `placehold.co` | path size scaled, colours/caption/format preserved |
| anything else | fetched as given |

This avoids downloading a full-resolution photo just to produce a 200px
thumbnail, and avoids upscaling a tiny placeholder.

## Caching

- Variants are cached at `<storage root>/cdn-cache/<sha256>.<ext>` (or
  `CDN_CACHE_DIR`). The key covers source, dimensions, quality, format, fit,
  DPR, blur, monochrome and background.
- Writes are atomic (temp file + rename), so concurrent requests are safe.
- **Request collapsing**: concurrent misses for the same variant share one
  upstream fetch and one `sharp` transform (per process). With
  `CDN_SHARED_CACHE=true`, instances also take a Redis lock before filling a
  variant and wait for the shared cache file instead of duplicating the fetch.
- **Origin failover**: `CDN_FAILOVER_ORIGINS` lists alternate base URLs tried
  when an upstream origin returns a transport failure (502/504). The path and
  query are preserved, so mirrors can serve the same objects.
- Responses carry `ETag`, `Cache-Control: public, max-age=<CDN_CACHE_MAX_AGE_SECONDS>, immutable, stale-while-revalidate=86400`
  and `X-Cache: HIT|MISS`.
- `If-None-Match` matching the ETag returns `304`.
- The cache is a plain directory: purge with `rm -rf` or a cron job when the
  source set changes. A shared cache dir across instances gives shared hits.

## Operations

| Route | Auth | Purpose |
| --- | --- | --- |
| `GET /api/v1/cdn/status` | public | Secret-free snapshot: sharp version, allowlist size, failover origins, max dimension, cache max-age, in-flight jobs, shared-cache flag and shared counters (`cdn.requests/hits/misses/bytes/errors`). |
| `GET /api/v1/cdn/admin/cache` | admin JWT | Disk-cache file count and bytes. |
| `POST /api/v1/cdn/admin/cache/purge` | admin JWT | Remove every cached variant. |

These are observability and control primitives, not a substitute for a
network operations team. See `VIDEO_CDN_STRATEGY.md` for the edge-CDN split.

## Configuration

| Env | Default | Meaning |
| --- | --- | --- |
| `CDN_ALLOWED_HOSTS` | `images.unsplash.com,picsum.photos,placehold.co,dummyimage.com,loremflickr.com,i.pravatar.cc,robohash.org,api.qrserver.com,utfs.io` | Comma-separated remote allowlist (`*` = any public host). |
| `CDN_CACHE_DIR` | empty → `<storage root>/cdn-cache` | Cache directory; relative paths resolve under the storage root. |
| `CDN_CACHE_MAX_AGE_SECONDS` | `31536000` | `Cache-Control` max-age. |
| `CDN_MAX_SOURCE_MB` | `15` | Maximum source/download bytes. |
| `CDN_REQUEST_TIMEOUT_MS` | `8000` | Upstream fetch timeout. |
| `CDN_MAX_DIMENSION` | `4096` | Maximum output width/height. |
| `CDN_DEFAULT_QUALITY` | `72` | Default lossy quality. |
| `CDN_ALLOW_PRIVATE_HOSTS` | `false` | Local development only; allows private/loopback hosts. |
| `CDN_FAILOVER_ORIGINS` | empty | Comma-separated alternate origins tried after a 502/504. |
| `CDN_SHARED_CACHE` | `false` | Coordinate cache fills across instances via Redis (requires a shared cache dir). |
| `CDN_MAX_CONCURRENCY` | `8` | Maximum simultaneous sharp transforms per process. |
| `CDN_MAX_QUEUE` | `100` | Queue cap before load shedding (`503` + `Retry-After`). |
| `CDN_CIRCUIT_FAILURE_THRESHOLD` | `5` | Consecutive upstream failures before a host's circuit opens. |
| `CDN_CIRCUIT_COOLDOWN_MS` | `30000` | How long a circuit stays open. |
| `CDN_CACHE_MAX_MB` | `0` | Disk-cache cap in MB; `0` disables pruning. Oldest variants are removed first. |

## Client usage

Point the app's existing `RemoteImage` helper at the CDN with:

```
EXPO_PUBLIC_IMAGE_CDN_URL=https://<backend-domain>/api/v1/cdn/image
EXPO_PUBLIC_IMAGE_CDN_HOSTS=images.unsplash.com,picsum.photos,placehold.co,...
```

`src/lib/images.ts` then routes allowlisted providers (and `/public` paths)
through this endpoint and falls back to direct loading for everything else.
The equivalent manual helper is:

```ts
const CDN = `${apiOrigin}/api/v1/cdn/image`;

export function cdnImageUrl(src: string, opts: { width?: number; height?: number; format?: string } = {}) {
  const params = new URLSearchParams({ src });
  if (opts.width) params.set('w', String(opts.width));
  if (opts.height) params.set('h', String(opts.height));
  if (opts.format) params.set('fm', opts.format);
  params.set('auto', 'format');
  return `${CDN}?${params.toString()}`;
}
```

## Why this convention

We merged the overlapping conventions rather than inventing one:

- **imgix / Unsplash** (`w`, `h`, `q`, `fm`, `fit`, `auto`, `dpr`, `blur`,
  `mono`, `bg`) is the most complete and already used by our demo photo URLs.
- **Cloudinary** callers use readable aliases (`width`, `quality`, `format`,
  `grayscale`), so those are accepted too.
- **Lorem Picsum / Placehold.co** put size in the path; the upstream adapter
  handles that internally, so clients still only send `w`/`h`.

The result: one parameter vocabulary for every source, provider-specific
behaviour kept behind the endpoint, and cache keys that are stable regardless
of which demo provider supplied the bytes.

For video delivery (HLS/DASH, Akamai/Hotstar-style tokens and cache strategy),
see `VIDEO_CDN_STRATEGY.md`.
