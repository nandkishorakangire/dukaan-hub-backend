# Edge & multi-region deployment

How to put an enterprise CDN/WAF in front of the backend and run the origin for
high availability. The edge network itself (anycast, DDoS scrubbing, global
PoPs) is rented, not built here.

## Topology

```
client
  │
  ▼
anycast DNS / traffic manager        (multi-CDN steering, geo, failover)
  │
  ▼
CDN edge + WAF + DDoS + bot mgmt     (Akamai / CloudFront / Fastly / Cloudflare)
  │  cache: /cdn/image, /cdn/video/*
  │  bypass: /api/v1/auth, /api/v1/cdn/admin, /api/v1/uploads, /cdn/drm
  ▼
origin shield / API instances       (this backend, several regions)
  │            │
  │            ├── shared CDN cache dir (EFS / Filestore / S3-backed)
  │            ├── Redis (shared limits + bucket status)
  │            └── Postgres (primary + read replicas)
  ▼
object storage (Supabase / R2 / B2 / S3 / GCS / UploadThing)
```

## Edge requirements

- **Anycast + DDoS**: provider-native L3/L4/L7 scrubbing, with origin
  protection so direct-to-origin floods are dropped.
- **WAF**: managed OWASP rules plus custom rules for `/api/v1/cdn/*`
  (block path traversal, absurd query lengths, disallowed methods).
- **Bot management**: optional, but required if you need real PoToken-class
  signals. Keep it outside the cache key.
- **TLS**: edge-terminated, modern ciphers, HSTS.
- **Rate limits** at the edge: per IP for `/api/v1/cdn/*` and auth routes,
  looser for cached images.
- **Origin auth**: mTLS or a secret header (`X-Edge-Secret`) that the backend
  validates, plus a firewall allowlist of edge egress ranges. Never expose the
  origin hostname.

## Cache rules

| Path | Cache | Notes |
| --- | --- | --- |
| `/api/v1/cdn/image` | long, immutable | Honours `ETag`, `Vary: Accept`; do not cache 5xx |
| `/api/v1/cdn/video/manifest` | bypass when signed | `private, no-store` |
| `/api/v1/cdn/video` (range) | bypass | `private, no-store` |
| `/api/v1/cdn/drm/*` | bypass | `private, no-store` |
| `/api/v1/cdn/admin/*` | bypass | admin-only |
| `/api/v1/uploads/*`, `/api/v1/auth/*` | bypass | authenticated |
| `/public/media/*`, `/public/assets/*` | long | static public objects |

Never put `Authorization`, tokens or `Range` in the cache key. The image CDN
already varies only on `Accept`.

## Origin / multi-region

- Run at least two API instances across regions or zones; the API is
  horizontally scalable.
- Share `CDN_CACHE_DIR` across instances (EFS, Filestore, or an S3-backed
  volume) and set `CDN_SHARED_CACHE=true` so instances coordinate fills.
- Share `REDIS_URL` and set `STORAGE_SHARED_STATE=redis` for cross-instance
  rate limits and bucket health.
- Use a managed Postgres with a primary and read replicas; point read-only
  workloads at replicas where the DB service supports it.
- Keep object storage in one region or use a multi-region bucket; the CDN
  caches the public reads.

## Health, load shedding and failover

- Probes: `/livez` (process), `/readyz` (DB), `/health` (details).
- Load shedding: `CDN_MAX_QUEUE` returns `503` + `Retry-After` when transforms
  saturate; `CDN_MAX_CONCURRENCY` bounds sharp work.
- Upstream circuit breaker: per-host, `CDN_CIRCUIT_FAILURE_THRESHOLD` failures
  open for `CDN_CIRCUIT_COOLDOWN_MS`; `CDN_FAILOVER_ORIGINS` tries mirrors.
- Storage: per-driver bucket failover, optional `STORAGE_REPLICATE_TO`.

## Validate before trusting it

1. `npm run load:test -- --url <origin> --path <cdn path> --duration 60 --concurrency 50`.
2. Kill one storage origin / set a bad endpoint and confirm failover.
3. Flush the CDN cache and confirm origin shield absorbs the stampede.
4. Restart an API instance during load and confirm no 5xx.
5. Review `docs/SLO.md` and wire `docs/observability/cdn-alerts.yml` into
   Prometheus/Alertmanager.

## Honest limits

No configuration makes a service unattackable or 100% available. Near-100%
comes from the edge absorbing attacks, redundant origins, bounded resource use,
fast failover and rehearsed operations. The remaining risk is the edge
provider, the database and the storage providers.
