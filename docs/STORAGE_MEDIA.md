# Storage & Media

## Overview

DukaanHub uses a multi-provider storage system with DB-backed `MediaAsset` records. Uploads are stored through `StorageService` and tracked in `media_assets`.

Supported drivers: `local`, `s3`, `r2`, `b2`, `supabase`, `gcs`, `uploadthing`.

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

`media_assets` tracks: owner, creator, storage driver/key, visibility, kind, status, filename/mime/ext/size, url/path, metadata.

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

## Production bucket/CDN policies

### S3 / R2 / B2 / Supabase S3

- Keep bucket **private** by default for production.
- Public assets: serve through CDN/public base URL only for keys under `public/media/`. Configure `STORAGE_S3_PUBLIC_BASE_URL` to CDN domain.
- Private assets: do **not** grant public-read. Leave `STORAGE_S3_SET_OBJECT_ACL=false` (default). Access via `GET /api/v1/uploads/assets/:id/content`, which issues short-lived presigned GETs.
- IAM policy: allow app role `s3:GetObject, s3:PutObject, s3:DeleteObject, s3:HeadObject` on bucket prefix used by app.
- Enable bucket encryption, versioning, and lifecycle rules for deleted/quarantined prefixes as needed.
- Set CORS only for required browser upload/download origins; avoid wildcard origins with credentials.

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
