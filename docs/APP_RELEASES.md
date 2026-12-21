# App Releases (Backend)

Server-tracked mobile app release management for DukaanHub (Play/App Store-style metadata + downloadable build artifact).

This backend feature provides:
- Admin CRUD/publish/archive/delete for app releases
- Public latest/list/detail/download endpoints for published releases
- Private build artifact storage via `MediaAsset` + `StorageService`
- Single-endpoint multipart create/update (form + file) with atomic submit and draft-save modes
- Version guardrails + download tracking + delete lock

## Status (2026-12-10)

Implemented in code (verify local git status; latest changes may be uncommitted):
- `AppReleasesModule` registered in `AppModule`.
- Public/admin controllers and service.
- Prisma `AppRelease` model + migrations.
- Draft upload state (`upload_status`, `upload_error`, nullable draft fields).
- Download tracking (`download_count`, `first_downloaded_at`).
- Next-version endpoint and version rule enforcement.

Operational notes:
- If Prisma schema changed, regenerate Prisma client after stopping the running backend (`npx prisma generate`). A running backend can lock `node_modules\.prisma\client\query_engine-windows.dll.node` on Windows (EPERM).
- Migrations exist under `prisma/migrations/`; apply migrations in deploy environments. Local dev may have been synced via `db push` (user action).
- No deploy/migration was performed by the agent.

## Endpoints

### Public (`/api/v1`)

- `GET /app-releases/latest?platform=android|ios&track=production|beta|internal`
  - Returns latest published release (ordered by `published_at desc`, `version_code desc`, `created_at desc`).
- `GET /app-releases?platform=&track=&page=&limit=`
  - Lists published releases.
- `GET /app-releases/:id`
  - Returns published release by id.
- `GET /app-releases/:id/download`
  - Downloads published release. If release has private file asset, streams/redirects to storage access URL; if external URL, redirects. Increments download counters.

### Admin (`/api/v1/admin/app-releases`, JWT + admin role)

- `GET /admin/app-releases?platform=&status=&track=&page=&limit=`
- `GET /admin/app-releases/next-version?platform=&track=`
  - Returns next eligible `version_name`/`version_code` and baseline metadata.
- `POST /admin/app-releases`
  - Accepts `application/json` or `multipart/form-data` (optional `file`).
- `PATCH /admin/app-releases/:id`
  - Accepts `application/json` or `multipart/form-data` (optional `file`).
- `POST /admin/app-releases/:id/publish`
- `POST /admin/app-releases/:id/archive`
- `GET /admin/app-releases/:id/download`
  - Admin download (includes drafts). Requires auth; increments download counters.
- `DELETE /admin/app-releases/:id`

### Legacy/fallback upload

- `POST /api/v1/uploads/app-release` (authenticated, multipart `file`)
  - Stores APK/AAB/ZIP as private `MediaAsset` and returns asset metadata (`file_asset_id` etc.).
  - Kept as fallback; admin create/update can also accept file directly.

## Request/response behavior

### DTO fields (`Create/UpdateAppReleaseDto`)

`platform`, `version_name`, `version_code`, `track`, `status`, `title`, `release_notes`, `download_url`, `file_asset_id`, `file_name`, `file_size`, `mime_type`, `checksum_sha256`, `min_supported_build`, `is_mandatory`, `published_at`, `publish`, `intent`, `branding_asset_ids`.

`branding_asset_ids` links branding artwork versions (icons/splash/PWA manifest/service worker) to the release. In multipart requests it is sent as a comma-separated field. Omitting it leaves existing links unchanged; an empty list clears them. See [BRANDING_ARTWORK.md](./BRANDING_ARTWORK.md).

`intent`:
- `submit` (default): atomic/strict path.
- `draft`: explicit draft save path.

### Atomic submit (`intent=submit`)
- Validates input/version rules.
- Validates release file (APK/AAB/ZIP/ZIP mime/ext, max 250MB).
- Stores file first (external storage side effect), then creates/updates DB in transaction.
- On DB/validation failure, compensates by deleting stored object (no orphan file) and does not leave partial DB row for create.
- Requires publishable fields for published/submit releases (`platform`, `version_name`, `version_code`, and download source: `file_asset_id` or `download_url`).

### Draft save (`intent=draft`)
- Saves draft row first so partial draft is listable even if later upload/link fails.
- Attempts file store/link afterward.
- On upload/link failure: marks `upload_status=failed`, stores `upload_error`, removes orphan uploaded object; draft row remains.
- Supports partial/incomplete draft data.

### Download URL shaping
- `download_url` in API response is public release endpoint (`/api/v1/app-releases/:id/download`) when file-backed.
- Admin-shaped responses also include `authorized_download_url` (`/api/v1/admin/app-releases/:id/download`).
- External `download_url` is preserved when no file asset is used.

## Version rules (service-enforced)

Context: platform + track.

- `nextVersion()` suggests:
  - `version_code = max(published/archived version_code) + 1` (fallback to max existing + 1)
  - `version_name` = bumped numeric max published/archived version name (default `1.0.0`)
- Published/archived `version_name + version_code` cannot be reused.
- Same `version_name + version_code` may exist in drafts, but only one can be submitted/published/archived (conflict checked on submit path).
- Previous/lower `version_code` than published/archived baseline is blocked.
- Previous/lower `version_name` than published/archived baseline is blocked (numeric compare when parseable).
- Same version name with different higher code is allowed.
- Uploaded filename/version token best-effort check: if filename contains explicit version token(s), they must match entered `version_name` (mismatch throws).
- Downloaded release lock:
  - cannot change `version_name`/`version_code` of a downloaded release
  - cannot reuse a downloaded release's version code
  - cannot reuse downloaded version name+code pair
- Delete lock:
  - if `download_count > 0` or `first_downloaded_at` is set, delete is blocked (`Downloaded releases cannot be deleted`)
  - eligible never-downloaded delete removes row and attempts to delete linked private asset/object

## Schema / migrations

`prisma/schema.prisma` model: `AppRelease` (`app_releases`)

Important fields:
- identity/versioning: `platform`, `version_name`, `version_code`, `track`, `status`
- content: `title`, `release_notes`, `checksum_sha256`, `min_supported_build`, `is_mandatory`
- artifact: `download_url`, `file_asset_id`, `file_name`, `file_size`, `mime_type`
- publish/audit: `published_at`, `created_by_id`, `created_at`, `updated_at`
- upload state: `upload_status`, `upload_error`
- download tracking: `download_count`, `first_downloaded_at`
- `metadata`

Migrations:
- `20261209120000_app_releases`
- `20261209153000_app_release_upload_state`
- `20261209170000_app_release_download_tracking`
- `20261209180000_app_release_platform_web` (adds `web` platform for PWA releases)

## Files

- `src/app-releases/app-releases.module.ts`
- `src/app-releases/app-releases.controller.ts`
- `src/app-releases/app-releases.service.ts`
- `src/app-releases/dto/app-release.dto.ts`
- `src/app.module.ts`
- `src/uploads/uploads.controller.ts`
- `src/uploads/uploads.service.ts`
- `src/storage/storage.service.ts` (used by uploads/releases)
- `prisma/schema.prisma`
- `prisma/migrations/20261209120000_app_releases/migration.sql`
- `prisma/migrations/20261209153000_app_release_upload_state/migration.sql`
- `prisma/migrations/20261209170000_app_release_download_tracking/migration.sql`

## Local verification / troubleshooting

1. Stop backend process.
2. Run `npx prisma generate` in `DukaanHub-Backend`.
3. Ensure DB schema is applied (migrations or dev `db push`).
4. Restart backend.
5. Smoke test:
   - `GET /api/v1/admin/app-releases/next-version?platform=android&track=production`
   - create draft (multipart/json)
   - submit with file (multipart)
   - publish/archive duplicate version conflict
   - lower version name/code rejection
   - public download increments counters
   - downloaded release delete blocked

Common local issue:
- `EPERM` during `prisma generate` renaming `query_engine-windows.dll.node` means backend is still running and locking the DLL.

## Security / constraints

- No `.env` reads/edits; no secret values logged/returned.
- Admin endpoints require JWT + admin role.
- Release binaries are stored as private media assets.
- Public download only exposes published releases; admin download endpoint is auth-protected.
