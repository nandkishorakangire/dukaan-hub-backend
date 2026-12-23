# Storage & Media

## Overview

DukaanHub uses a multi-provider storage system with DB-backed `MediaAsset` records. Uploads are stored through `StorageService` and tracked in `media_assets`.

Supported drivers: `local`, `s3`, `r2`, `b2`, `supabase`, `gcs`, `uploadthing`.

## Provider adapters

Storage follows the same adapter idea as the database module: one driver registry with per-provider configuration and limits.

- **Separate config blocks:** `STORAGE_S3_*`, `STORAGE_R2_*`, `STORAGE_B2_*`, `STORAGE_SUPABASE_*`, `STORAGE_GCS_*`, `STORAGE_UPLOADTHING_*`. A provider's own block always wins.
- **Several buckets per provider:** `STORAGE_S3_BUCKET=a,b,c` creates three buckets for `s3`. Every other field accepts either one value (applied to all buckets) or the same number of comma-separated values (matched by index). A count that is neither is rejected at startup. Named blocks such as `STORAGE_S3_PRIMARY_BUCKET` / `STORAGE_S3_ARCHIVE_BUCKET` are also supported and get the lowercase name as their alias. `STORAGE_S3_ALIAS=primary,archive` names comma-list buckets explicitly (default: the bucket name).
- **Retry policy:** a bucket failure is recorded per instance and logged with the bucket and error code. Writes fail over to the next bucket for transport/5xx/429/timeout errors; 4xx errors stop the chain unless that bucket sets `STORAGE_<DRIVER>_FAILOVER_ON_ANY_ERROR=true` (useful when buckets have different credentials).
- **Legacy fallback:** `STORAGE_S3_*` still applies to whichever `STORAGE_DRIVER` is selected when that driver's block is empty, so existing deployments keep working. It is not applied to non-selected drivers, so one bucket no longer reports four providers as configured.
- **Multiple storages at once:** every driver with at least one bucket is configured. `saveMedia` tries `STORAGE_DRIVER` first, then the other configured providers in order, and within an S3-compatible provider it tries each bucket in order until one accepts the write. It records the driver that succeeded in `media_assets.storage_driver` and returns the winning `bucket` on `StoredFile`. It writes one copy, not a replica.
- **Bucket identity is persisted:** `media_assets.storage_bucket` records the bucket that accepted each write, and reads, signed URLs, deletes and existence checks pass it back to the storage driver. `StoredFile.bucket` / `bucketAlias` expose the winner to callers, and the alias is also kept in asset metadata. The unique key is `(storage_driver, storage_bucket, storage_key)`.
- **Stable public asset URL:** set `PUBLIC_ASSETS_CDN_BASE_URL` to one CDN hostname in front of every bucket. Without it, `publicAssetUrl()` falls back to the first configured bucket's public base, which is only correct if that bucket is always available.
- **Unknown bucket policy:** `STORAGE_UNKNOWN_BUCKET_POLICY=fail` (default) throws when an asset points at a bucket that is no longer configured; `warn` keeps the old fallback-to-bucket-0 behavior. Rows with an empty bucket (legacy) still use bucket 0 without a warning.
- **Optional replication:** `STORAGE_REPLICATE_TO=s3,r2:archive` writes a best-effort copy after the primary succeeds. Targets are a driver name or `driver:alias`; replica failures are reported on `StoredFile.replicas` and in metadata but never fail the upload.
- **Bucket selection:** `STORAGE_BUCKET_STRATEGY=ordered|round-robin|weighted` chooses the first bucket for each write (`ordered` by default). Per-bucket `STORAGE_<DRIVER>_WEIGHT` (comma list) sets weighted shares. Round-robin/weighted use the shared Redis counter when `STORAGE_SHARED_STATE=redis`, otherwise a per-process counter. Remaining buckets stay as failover candidates.
- **Usage accounting:** `GET /api/v1/cdn/admin/storage-usage` (admin JWT) aggregates non-deleted `media_assets` by driver + bucket (`objects`, `bytes`, `remainingBytes`, `percentUsed`), lists configured buckets with alias/weight/quota, includes buckets that still hold data after being removed from config, and reports `monthlyRequests` (`{ month, byDriver, byBucket }`; app-level operations, shared across instances when Redis is enabled). It counts objects written by this app, not the whole provider account.
- **Per-bucket quotas:** `STORAGE_<DRIVER>_QUOTA_MB` accepts one value or an index-aligned comma list (`0` = unlimited). `STORAGE_<DRIVER>_MONTHLY_REQUESTS` sets a monthly operation budget per bucket; requests are counted per bucket/month (shared with Redis) and blocked with `429` when exhausted. Bucket selection skips full buckets; when all are full, `STORAGE_QUOTA_POLICY=fail` returns `507`, while `overflow` accepts provider overage.
- **Status cache:** the detailed provider/bucket snapshot is cached for `STORAGE_STATUS_CACHE_MS` (default 5s) instead of re-reading the shared store on every call.
- **Purpose routing:** `STORAGE_ROUTE_IMAGE`, `STORAGE_ROUTE_VIDEO` and `STORAGE_ROUTE_DOCUMENT` list preferred drivers (or `driver:alias`) per media kind. Empty falls back to the global provider order. This is how you send images/video to R2 and documents to B2 instead of picking randomly.
- **Per-provider rate limits:** `StorageService.providerLimits` defines requests/second, concurrency, retries and backoff per driver (`local` 50 rps, `s3` 100, `r2` 25, `b2` 50, `supabase` 10, `gcs` 50, `uploadthing` 8). Limits are applied per bucket instance and are in-process only.
- **Runtime configuration:** env is read at startup. Changing `STORAGE_*` requires a restart; the monitor's editable settings allowlist does not include storage keys. There is no hot adapter swap.
- **Shared state:** with `STORAGE_SHARED_STATE=redis` and `REDIS_URL`, rate-limit tokens and per-bucket health are shared across instances. Without it they are per process.

## Shared rate limits and status

In a multi-instance deployment each process otherwise gets its own token bucket, so effective throughput is instances × limit. To coordinate:

```env
STORAGE_SHARED_STATE=redis
STORAGE_SHARED_STATE_FAIL_OPEN=false
REDIS_URL=redis://127.0.0.1:6379/0
```

With `STORAGE_SHARED_STATE_FAIL_OPEN=true`, an unreachable Redis logs an error and falls back to in-memory limits/status instead of refusing to start (per-instance again).

`ioredis` is an optional dependency (`npm install ioredis`). The limiter is an atomic Redis Lua token bucket keyed `storage:rl:<driver>:<index>`; per-process concurrency stays local because cross-process leases aren't tracked. Per-bucket health is stored in `storage:status:<driver>:<index>` hashes with a 7-day TTL and read back by `getStatusReport()`. If Redis is unreachable, startup fails loudly rather than silently reverting to per-instance limits.

`getStatusReport()` exposes each provider's `configured/available/successes/failures` and limits through the monitor.

## Runtime storage updates (monitor dashboard)

System admins can update a narrow set of storage endpoint/credential fields without restarting:

- API: `GET/PATCH /api/v1/monitor/settings/storage-runtime` (monitor auth + `system_admin`).
- UI: Settings → **Runtime storage configuration**.
- Allowed keys: `STORAGE_{S3,R2,B2,SUPABASE}_{BUCKET,ENDPOINT,REGION,ACCESS_KEY_ID,SECRET_ACCESS_KEY,PUBLIC_BASE_URL,PREFIX,WEIGHT,QUOTA_MB,MONTHLY_REQUESTS}` plus `STORAGE_BUCKET_STRATEGY`, `STORAGE_QUOTA_POLICY` and `STORAGE_ROUTE_{IMAGE,VIDEO,DOCUMENT}`.
- Deliberately **not** runtime-editable: driver selection, `CDN_ALLOW_PRIVATE_HOSTS`, ACL/path-style flags, failover/replication/shared-state switches.
- Secret values are encrypted with `STORAGE_RUNTIME_SECRET` (AES-256-GCM) before being stored, are never returned by the API, and the UI never pre-fills them. An empty input keeps the current value; **Clear override** falls back to the env config.
- Overrides live in `app_settings` (`runtime_storage_config`, `runtime_storage_version`), are audited, apply immediately on the updating instance, and other instances poll the version every 5 seconds.
- Saving credentials requires `STORAGE_RUNTIME_SECRET`; without it only non-secret fields can be updated.
- **Version history and rollback:** every replaced config is archived. `GET …/storage-runtime/history` lists versions and `POST …/storage-runtime/rollback` restores one as a new version (the current config stays in history). The dashboard shows the same list.
- **Archive backend:** `STORAGE_SECRET_VAULT=database` (default, free) keeps encrypted snapshots in `app_settings`; `supabase` stores each snapshot in Supabase Vault (included in the free plan) and keeps only metadata plus a vault reference in `app_settings`. Snapshots remain AES-GCM encrypted either way.
- **Retention:** `STORAGE_RUNTIME_HISTORY_LIMIT` caps archived versions (default 20, `0` keeps all).

## Provider tags in filenames and URLs

Local upload filenames are `<encrypted-token>.<ext>`. The token payload carries `p` (provider tag):

| Tag | Provider |
| --- | --- |
| `local` | Local/mounted volume |
| `s3` | AWS S3 or generic S3-compatible |
| `r2` | Cloudflare R2 |
| `b2` | Backblaze B2 |
| `supabase` | Supabase Storage |
| `gcs` | Google Cloud Storage |
| `ut` | UploadThing |
| `cl` | Cloudinary (reserved, no adapter yet) |
| `ik` | ImageKit (reserved, no adapter yet) |
| `aw` | Appwrite (reserved, no adapter yet) |

There is no `aws_` tag: `s3` is the AWS/generic tag. Tags are metadata **inside the encrypted token**, not part of the URL path. Delivery URLs are `<publicBaseUrl>/public/media/<kind>/<token>.<ext>` or the provider's configured public base. A tag is not an authorization grant.

## Upload behavior

- `POST /api/v1/uploads/image|video|document|doc` (and legacy `/uploads`, `/uploads/multiple`)
- Optional form field: `visibility=public|private`
- Defaults: images/videos default to `public`, documents default to `private`
- Response includes: `id`, `url` (nullable), `path`, `key`, `driver`, `visibility`, `kind`, `mime_type`, `size`, `original_name`

**Client contract:** persist `id`. For private assets, `url` may be `null`; use `GET /api/v1/uploads/assets/:id/content` with auth.

## Asset endpoints

- `GET /api/v1/uploads/assets` - list my assets
- `GET /api/v1/uploads/assets/resolve?ids=...` - resolve authorized assets
- `GET /api/v1/uploads/assets/:id` - get metadata (owner/admin)
- `GET /api/v1/uploads/assets/:id/content` - authorized content; redirects to short-lived signed URL for private remote objects when available, otherwise proxies bytes with `Cache-Control: private, no-store`
- `DELETE /api/v1/uploads/assets/:id` - soft-delete (owner/admin), best-effort storage deletion
- `POST /api/v1/uploads/assets/:id/quarantine` - admin quarantine (audited)
- `POST /api/v1/uploads/assets/:id/restore` - admin restore (audited)

## MediaAsset model

`media_assets` tracks: owner, creator, storage driver/bucket/key, visibility, kind, status, filename/mime/ext/size, url/path, metadata.

Statuses: `active`, `deleted`, `quarantined` (reserved for lifecycle workflows).

## Entity media migration (additive)

Legacy URL fields are still accepted. New asset-ID fields are preferred:

- User: `avatar_asset_id` -> `avatar_url`
- Marketplace: `logo_asset_id`, `banner_asset_id`, `payment_qr_asset_id`, `image_asset_ids[]`, `video_asset_ids[]`
- Product: `image_asset_id` -> `image_url`
- Category: `image_asset_id` -> `image`
- Ad: `media_asset_ids[]`, `poster_asset_id`, `thumbnail_asset_ids[]`
- Page: `image_asset_ids[]` -> `images`
- Chat: `image_asset_id` -> `image`
- Dispute evidence: `asset_id` -> evidence `url`/content endpoint reference

Asset-ID resolution for public display fields requires an active, owner/admin-accessible, **public** MediaAsset.

## Backfill & cleanup

Admin endpoints:

- `POST /api/v1/uploads/assets/backfill` body `{ "dryRun": true, "limit": 500 }`
- `POST /api/v1/uploads/assets/cleanup-orphans` body `{ "dryRun": true, "limit": 200, "quarantineMissing": false }`

Script:

```bash
npx ts-node -r tsconfig-paths/register scripts/media-maintenance.ts backfill --dry-run --limit=500
npx ts-node -r tsconfig-paths/register scripts/media-maintenance.ts cleanup-orphans --dry-run --limit=200 --quarantine-missing
```

Backfill is best-effort and idempotent for managed local URLs (`/public/media/...`, `/private/media/...`, `/files/...`). It creates `MediaAsset` rows for existing entity URLs; it does not rewrite entity columns.

Cleanup removes remaining storage objects for soft-deleted DB assets. With `quarantineMissing=true`, it also marks active DB assets as `quarantined` when their storage object is missing.

Optional scheduled cleanup: set `STORAGE_CLEANUP_INTERVAL_MINUTES` (>0) to run periodic cleanup in-process (default disabled). For production, prefer an external cron calling the admin endpoint or the maintenance script.

Backfill bucket identity after enabling multiple buckets:

```bash
npm run storage:backfill-buckets            # dry run
npm run storage:backfill-buckets -- --apply # writes storage_bucket
```

It resolves each empty bucket from the stored public URL, then from a driver's single configured bucket, and reports ambiguous rows instead of guessing.

## Integration test (real S3-compatible provider)

The S3 integration spec is skipped unless `STORAGE_INTEGRATION_*` is set. Locally:

```bash
docker compose up -d minio redis
STORAGE_INTEGRATION_ENDPOINT=http://127.0.0.1:9000 \
STORAGE_INTEGRATION_BUCKET=dukaanhub-test \
STORAGE_INTEGRATION_ACCESS_KEY_ID=minioadmin \
STORAGE_INTEGRATION_SECRET_ACCESS_KEY=minioadmin \
npm run test:integration:storage

REDIS_URL=redis://127.0.0.1:6379/0 npx jest src/storage/storage-shared.integration.spec.ts --runInBand
```

CI starts MinIO and Redis and runs both specs, so credentials, endpoint, path-style addressing, PUT/GET/HEAD/DELETE, public URL generation, shared token bucket and shared status are exercised against real services.

## Production bucket/CDN policies

### S3 / R2 / B2 / Supabase S3

- Keep bucket **private** by default for production.
- Public assets: serve through CDN/public base URL only for keys under `public/media/`. Configure `STORAGE_S3_PUBLIC_BASE_URL` to CDN domain.
- Private assets: do **not** grant public-read. Leave `STORAGE_S3_SET_OBJECT_ACL=false` (default). Access via `GET /api/v1/uploads/assets/:id/content`, which issues short-lived presigned GETs.
- IAM policy: allow app role `s3:GetObject, s3:PutObject, s3:DeleteObject, s3:HeadObject` on bucket prefix used by app.
- Enable bucket encryption, versioning, and lifecycle rules for deleted/quarantined prefixes as needed.
- Set CORS only for required browser upload/download origins; avoid wildcard origins with credentials.

### Supabase Storage (S3-compatible)

Supabase Storage exposes an S3-compatible endpoint, so the `supabase` driver reuses the `STORAGE_S3_*` settings:

```env
STORAGE_DRIVER=supabase
STORAGE_SUPABASE_ENDPOINT=https://<project-ref>.supabase.co/storage/v1/s3
STORAGE_SUPABASE_REGION=<project-region>        # commonly us-east-1
STORAGE_SUPABASE_BUCKET=<bucket>
STORAGE_SUPABASE_ACCESS_KEY_ID=<s3-access-key>
STORAGE_SUPABASE_SECRET_ACCESS_KEY=<s3-secret>
STORAGE_SUPABASE_FORCE_PATH_STYLE=true
STORAGE_SUPABASE_PUBLIC_BASE_URL=https://<project-ref>.supabase.co/storage/v1/object/public/<bucket>
```

The legacy `STORAGE_S3_*` block still works for Supabase when `STORAGE_DRIVER=supabase` and `STORAGE_SUPABASE_*` is empty.

- Create S3 access keys in the Supabase dashboard (Storage → S3 access keys).
- The bucket must be public for `STORAGE_S3_PUBLIC_BASE_URL` object URLs; keep private objects out of it or read them through the presigned content endpoint.
- Upload the backend's static `public/` folder (for example the demo grocery banner) with:

```bash
npm run sync:public-assets -- --dry-run
npm run sync:public-assets
```

Keys mirror the served paths (`public/assets/...`), so the public URL becomes
`<STORAGE_S3_PUBLIC_BASE_URL>/public/assets/grocery-demo-banner.svg`. The seed stores that absolute URL for the Grocery banner poster when the public base is configured, and falls back to the local path otherwise.

### GCS

- Keep bucket uniform access/private. Do not make private objects public.
- Public assets: use `STORAGE_GCS_PUBLIC_BASE_URL`/CDN for `public/media/` objects if public delivery is desired.
- Private assets: app issues v4 signed URLs (TTL `STORAGE_PRIVATE_ACCESS_TTL_SECONDS`).
- Service account: least privilege (`roles/storage.objectAdmin` scoped to bucket or object creator/viewer+delete as appropriate).
- Enable object versioning/lifecycle for cleanup/quarantine.

### UploadThing

- Private signed delivery is not implemented for UploadThing in this service; private content falls back to authorized proxy when possible. Prefer S3/R2/GCS for private production assets.

### Local / mounted volume

- For local driver, mount a persistent writable volume and set `STORAGE_LOCAL_ROOT`.
- Private files under `private/media/` must not be exposed by public static hosting. Serve through authorized content endpoint only.
- Public files under `public/media/` can be served by CDN/origin static mapping.

## Security notes

- Filename metadata token encodes metadata only; it is **not** an auth grant.
- Magic-byte validation is applied on upload.
- Private content endpoint uses `Cache-Control: private, no-store` and audit logging.
- Rate limiting is per-storage-provider in `StorageService`.
- Do not expose raw storage keys as authorization.
