# App Release Feature Plan (Unified)

## Goal

Build an admin-managed, server-tracked DukaanHub mobile app release system (Play Store/App Store style) so admins can upload/manage app builds and users can download the latest published build from the website.

## Scope

- Admin release management (create/edit/list/publish/archive/delete)
- Server-tracked release metadata and build artifacts
- Public website download page for published releases
- Version name/code management with guardrails
- Safe draft handling and atomic submit behavior
- Download tracking and deletion/reuse lock rules

## Constraints / guardrails

- Work in project files only; do not read/edit `.env` files or expose secrets.
- Preserve existing app behavior/routes/payload conventions where possible; no unrelated feature removal.
- No deploy/DB migration/Prisma generate/commit/push unless explicitly requested.
- Backend is authoritative for release validation and download access rules.
- Keep existing auth/payment/startup/location hardening constraints unchanged.

## 1) Data model & storage

### Release record (server-tracked)
Create `AppRelease` with:
- Identity/versioning: `platform` (android/ios/web), `version_name`, `version_code`, `track` (internal/beta/production), `status` (draft/published/archived)
- Content: `title`, `release_notes`, `checksum_sha256`, `min_supported_build`, `is_mandatory`
- Artifact: `download_url` (external fallback), `file_asset_id` (private media asset), `file_name`, `file_size`, `mime_type`
- Publish/audit: `published_at`, `created_by_id`, `created_at`, `updated_at`
- Upload state: `upload_status` (`none/pending/ready/failed`), `upload_error`
- Download tracking: `download_count`, `first_downloaded_at`
- `metadata` JSON for extensibility

### Storage
- Store uploaded APK/AAB/ZIP as private media assets via existing storage/media flow.
- Keep legacy upload endpoint as fallback (`/api/v1/uploads/app-release`) but support direct file upload in release create/update API.

### Migrations
- Base table migration (`app_releases`).
- Draft/upload-state migration (nullable draft fields + upload status/error).
- Download-tracking migration (`download_count`, `first_downloaded_at`).

## 2) Backend API plan

### Public endpoints
- `GET /api/v1/app-releases/latest?platform=&track=production`
- `GET /api/v1/app-releases?platform=&track=&page=&limit=`
- `GET /api/v1/app-releases/:id`
- `GET /api/v1/app-releases/:id/download` (published only)

### Admin endpoints (JWT + admin)
- `GET /api/v1/admin/app-releases`
- `GET /api/v1/admin/app-releases/next-version?platform=&track=`
- `POST /api/v1/admin/app-releases`
- `PATCH /api/v1/admin/app-releases/:id`
- `POST /api/v1/admin/app-releases/:id/publish`
- `POST /api/v1/admin/app-releases/:id/archive`
- `GET /api/v1/admin/app-releases/:id/download` (includes drafts, auth required)
- `DELETE /api/v1/admin/app-releases/:id`

### API behavior
- Same create/update endpoint accepts JSON or `multipart/form-data` with optional `file`.
- Support `intent=submit|draft`:
  - `submit` (default): atomic/strict. Validate, store/upload, then DB transaction/link. On failure, no partial DB row and no orphan file/object.
  - `draft`: explicit draft save. Save draft row first (partial/listable), then attempt upload/link. On upload/link failure keep draft row with `upload_status=failed` + `upload_error`; delete orphan uploaded object.
- Keep `file_asset_id` fallback flow for compatibility.
- Public response exposes public download URL; admin response also exposes authorized admin download URL for private artifacts.

## 3) Version name/code plan

Platform scope includes `web` (PWA) releases, using the same version name/code and publish/archive rules. Web/PWA releases may be published without a binary file/download URL (install happens via browser PWA prompt).

### Prefill
- Admin UI fetches next-version suggestion per platform+track.
- Backend computes baseline from published/archived releases:
  - `version_code = maxPublishedArchivedCode + 1` (fallback to max existing + 1, default 1)
  - `version_name` = numeric bump of max published/archived version name (default `1.0.0`)
- Form prefills on create (or when fields are empty on edit).

### Validation rules (server-enforced)
- Published/archived `version_name + version_code` cannot be reused.
- Same `version_name + version_code` may exist in drafts only when not already published/archived; it can be published/archived only once.
- Previous/lower `version_code` than baseline is not allowed.
- Previous/lower `version_name` than baseline is not allowed (numeric compare when parseable).
- Same `version_name` with a different higher `version_code` is allowed.
- Uploaded build filename version token(s), when present, must match entered `version_name` (best-effort check).

### Download lock / delete / reuse
- Download endpoints increment `download_count` and set `first_downloaded_at` on first download.
- Once a release is downloaded:
  - its version name/code cannot be changed
  - downloaded version code/name+code cannot be reused as previous/dropped/orphaned
  - release cannot be deleted
- Never-downloaded draft/published/archived release may be deleted; deletion removes row and linked private asset/object, making version reusable (subject to baseline rules).

## 4) Frontend/Admin UI plan

### Admin Hub
- Add "Mobile App Builds & Releases" entry in Admin Hub (Insights & System).

### Screens/routes
- `/admin/app-releases` (default dashboard/list)
  - filters (platform/status/track), list/cards/table, status/upload indicators, actions (Open/Publish/Archive/Edit/Delete)
  - authorized download open uses bearer-token fetch/blob flow (admin endpoint)
- `/admin/app-release-form` (create) and `/admin/app-release-form?id=...` (edit)
  - separate form screen
  - **Platform + Track selected first** (top section) because they control next-version prefill and required fields
  - single form handles metadata + file selection + submit
  - "Save draft" (`intent=draft`) and normal Save (`intent=submit`)
  - next-version prefill hint/values (refreshes when platform/track changes on new release)
  - supports APK/AAB/ZIP selection (web), external URL, and legacy `file_asset_id`; Web/PWA artifact is optional

### Public download page
- `/download` route
- Show latest published production release per platform (Android/iOS/Web PWA) and previous published releases.
- Android/iOS: download button uses server-tracked release download URL/endpoint.
- Web/PWA: show Install PWA action using browser `beforeinstallprompt` when available; fallback to open/install instructions ("Install app" / "Add to Home Screen"). Version/name/notes are server-tracked from App Releases.

## 5) Security & access

- Admin APIs require JWT + admin role.
- Public download only for published releases.
- Draft/private artifact download only via admin-authenticated endpoint.
- No secrets in frontend; no `.env` reads/edits.

## 6) Verification checklist

- Prisma client generated and backend restarted after schema changes.
- Migrations applied in deploy environments (local dev may use db push when explicitly chosen).
- Create draft (partial) saves row; failed upload keeps draft and no orphan file.
- Submit is atomic (no partial DB/storage on failure).
- Next-version prefill works by platform/track.
- Version rule violations return clear errors.
- Public download works for published releases only.
- Admin download works for drafts (authorized).
- Download increments counters; downloaded release cannot be deleted or version-reused.

## 7) Rollout / ops notes

- Apply migrations and regenerate Prisma client before deploy.
- Confirm storage config for private release binaries.
- Smoke-test admin create/publish/download and public `/download` after deploy.
- Keep release docs updated (`app-releases.md`, versioning plan doc) for future maintenance.
