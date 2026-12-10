# App Release Version Name/Code Plan

Separate backend plan/reference for DukaanHub app release version naming and version-code handling.

## Scope

Admin-managed app releases (`AppRelease`) per `platform + track`. Platforms include `android`, `ios`, and `web` (PWA).

## Goals

- Suggest next eligible version name/code.
- Prevent reuse of published/archived versions.
- Allow draft flexibility but strict publish/archive/submit validation.
- Match uploaded build filename version token to declared version name (best-effort).
- Prevent deleting/reusing versions already downloaded by users.

## Implemented plan

### 1) Next-version suggestion

- Endpoint: `GET /api/v1/admin/app-releases/next-version?platform=&track=` (admin-only).
- Service: `AppReleasesService.nextVersion()` / `getVersionContext()`.
- Baseline uses published/archived rows for same platform+track.
- Result:
  - `version_code = maxPublishedArchivedCode + 1` (fallback to max existing + 1, default 1)
  - `version_name` = numeric bump of max published/archived version name (default `1.0.0`)
  - includes baseline metadata (`max_code`, `max_published_archived_code`, etc.)

### 2) Draft vs submit

- `intent=draft`:
  - saves draft row first (partial/listable), then attempts upload/link
  - upload/link failure marks row `upload_status=failed`, sets `upload_error`, removes orphan object
- `intent=submit` (default):
  - atomic path (validate/store/link in transaction; compensate stored object on failure)
  - strict publishable validation when publishing/submitting

### 3) Version rules (`assertVersionRules`)

- Context: same `platform + track` (excluding current row when updating).
- Published/archived `version_name + version_code` cannot be reused.
- Same `version_name + version_code` may exist in drafts only when no published/archived conflict; submit/publish/archive allows only one.
- `version_code` must be `>= maxPublishedArchivedCode + 1` when baseline exists.
- `version_name` must not be lower than max published/archived version name (numeric compare when parseable).
- Same version name + different higher code is allowed.
- Downloaded release protections:
  - downloaded row's version name/code cannot be changed
  - downloaded version code cannot be reused
  - downloaded same name cannot move to <= downloaded code
- Drafts with missing version fields skip version-rule check until fields are present; submit requires required fields.

### 4) Uploaded file version-name check

- `assertUploadedFileVersionName()` runs on create/update when file is present.
- Best-effort: if filename contains explicit version token(s), token must match `version_name`.
- Mismatch throws `BadRequestException`.

### 5) Download tracking and delete lock

- `download()` / `downloadAdmin()` increment `download_count` and set `first_downloaded_at` on first download.
- `remove()` blocks deletion when release was downloaded.
- Eligible never-downloaded delete removes row and deletes linked media asset/object (best-effort object cleanup), allowing version reuse subject to rules.

## Schema/migration

- `AppRelease.download_count` (int, default 0)
- `AppRelease.first_downloaded_at` (nullable datetime)
- Migration: `prisma/migrations/20261209170000_app_release_download_tracking/migration.sql`

## Files

- `src/app-releases/app-releases.service.ts`
- `src/app-releases/app-releases.controller.ts`
- `src/app-releases/dto/app-release.dto.ts`
- `prisma/schema.prisma`
- `prisma/migrations/20261209170000_app_release_download_tracking/migration.sql`

## Ops note

After schema changes: stop backend, run `npx prisma generate`, restart backend, then apply migrations in deploy environments as appropriate.