# Branding & Artwork

Versioned app branding (icons, splash screens, favicon, PWA manifest and service worker) with per-version history, publish state, SVG editing/rendering and app-release usage tracking.

Related docs: [APP_RELEASES.md](./APP_RELEASES.md), [STORAGE_MEDIA.md](./STORAGE_MEDIA.md).

## Overview

Two layers work together:

1. **Festival runtime config** (`festival_config` in app settings) decides *when* a festival is active and what it looks like (label, emoji, colours). It is served through the public settings endpoint, so installed clients pick it up without a release.
2. **Branding artwork versions** (`BrandingAsset`) store the actual files/text per kind and festival, so admins can keep history, publish one version at a time, and record which app releases shipped which artwork.

## Data model

### `BrandingAsset` (`branding_assets`)

| Field | Notes |
| --- | --- |
| `kind` | `icon`, `splash`, `adaptive_foreground`, `favicon`, `manifest`, `service_worker` |
| `label` | Admin-facing name |
| `festival` | Festival name (e.g. `christmas`) or `null` for default branding |
| `version` | Auto-incremented per `kind + festival` |
| `status` | `draft`, `published`, `archived` |
| `asset_id` / `url` | Stored media asset and public URL for rendered/uploaded images |
| `svg_source` | Editable SVG source for image artwork |
| `content` | Editable text for `manifest` / `service_worker` |
| `mime_type`, `size`, `metadata` | Source metadata; rendered images record `{ renderedFromSvg, width, height }` |
| `published_at`, `created_by_id`, timestamps | Audit fields |

### `AppReleaseBrandingAsset` (`app_release_branding_assets`)

Join table linking a release to one or more artwork versions (`release_id`, `asset_id`, `role`, unique per pair, cascade delete).

### Versioning and publish rules

- Creating a new artwork of the same `kind + festival` gets `max(version) + 1`.
- Publishing a version archives any other published version of the same `kind + festival`, so there is exactly one current version per group.
- Artwork linked to a release cannot be deleted; archive it instead.
- Every create/update/publish/archive/delete is written to the audit log.

## Endpoints

Admin only (`/api/v1/admin/branding-assets`, JWT + admin role + `AdminScopes('all')`):

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | List with `kind`, `status`, `festival`, `page`, `limit`; includes usage history |
| `GET` | `/:id` | One artwork with usage history |
| `POST` | `/` | Register a version (image, SVG source, or text content) |
| `POST` | `/render` | Render SVG to PNG and register a new version |
| `PATCH` | `/:id` | Edit label/festival/url/svg/content/status/metadata |
| `POST` | `/:id/publish` | Publish (archives previous published sibling) |
| `POST` | `/:id/archive` | Archive |
| `POST` | `/:id/draft` | Move back to draft |
| `DELETE` | `/:id` | Delete unlinked artwork |

Responses include `usage_count` and `usages` (release platform, version, track, status, published date).

### Linking artwork to releases

`POST/PATCH /admin/app-releases` accepts `branding_asset_ids` (JSON array, or comma-separated / repeated field in multipart). Passing an empty list clears links; omitting the field leaves them untouched. Admin release responses include `branding_assets`.

## SVG rendering

`POST /admin/branding-assets/render`:

```json
{ "svg": "<svg …>", "kind": "icon", "label": "Christmas icon v4",
  "festival": "christmas", "status": "draft", "width": 1024, "height": 1024 }
```

- Validated: must start with `<svg`, max 512 KB, rejects `<script>`, `<!ENTITY>`, `<!DOCTYPE>` and external `href`/`src` references.
- Rendered with `sharp` (libvips), clamped to 16-4096 px, `fit: contain` on a transparent background.
- Default sizes: splash `1284×2778`, icon/adaptive foreground `1024×1024`, favicon `512×512`.
- The PNG goes through the normal upload pipeline (`UploadsService.saveBuffer` → `StorageService` → `MediaAsset`), so it gets the same validation, storage drivers and URL handling as any upload.
- The result is a **new version**, preserving history. `PATCH` can edit `svg_source` without rendering.

## Admin experience (web and mobile)

`Admin → Branding & Artwork` (`src/app/admin/branding-assets.tsx`):

- Filters by kind and status.
- Register form: kind chips (with the platforms each kind applies to), label, festival, status, then either an image picker, an SVG editor with **live preview** (`SvgXml`), or a text editor for manifest/service worker.
- "Load current web file" pulls the deployed `/manifest.json` or `/sw.js` into the editor (web only).
- Each version card shows: thumbnail (or file icon), kind/platform, festival, version, status, created date, actions (publish/archive/draft/delete) and usage history.
- Image versions: edit SVG with live preview; save source or render the next version.
- Text versions: edit manifest/sw content with a **colored +/- diff** against the saved version; save in place or save as the next version; "Diff vs vN-1" compares consecutive versions.

`Admin → App Settings → Festival branding` edits the date windows and appearance:

- Collapsible per-festival editor for label, month, start/end day (clamped), emoji and colours, with a live banner preview.
- Shows previews of all bundled artwork (default and per festival icons, adaptive foregrounds and splash images).
- Backend validation enforces a JSON array with `name`, `label`, `emoji`, `color`, `tint`, `border`, `month` 1-12 and `dayStart <= dayEnd`.

## Client runtime behaviour

- **Native launcher icon:** `FestiveAppIcon` calls `setAppIcon` / `resetAppIcon` from `@howincodes/expo-dynamic-app-icon` once the config resolves; it skips festivals whose artwork is not built into the binary. Android uses activity aliases, iOS alternate icons. Requires a development/production build (Expo Go is a no-op). On web it is a no-op (`FestiveAppIcon.web.tsx`).
- **In-app splash:** `FestiveSplash` overlays the bundled festival splash for ~1.4 s at startup; festivals without bundled artwork get a generated splash from their label/emoji/colours.
- **Banner:** `FestiveBanner` shows a dismissible responsive strip on every screen.
- **Web/PWA:** `FestiveWebBranding` updates favicon, apple-touch-icon, `theme-color` and rewrites the PWA manifest (theme/background colours + canvas-generated 192/512 any/maskable icons) from the same config. Outside festival windows the static manifest is restored.
- **Native OS splash:** baked into the binary; `plugins/festival-icons.js` swaps the `expo-splash-screen` image at build time from `src/config/festivals.json`. The plugin is quiet unless `EXPO_DEBUG` is set.

## Assets and build pipeline

- Festival schedule and metadata: `src/config/festivals.json` (frontend, also the fallback when the backend config is unavailable).
- SVG sources: `assets/branding/festival/`; raster assets: `assets/images/` (`icon-<name>.png`, `icon-<name>-foreground.png`, `splash-<name>.png`).
- `app.json` registers every festival icon with `@howincodes/expo-dynamic-app-icon` (iOS icon + Android adaptive foreground). `android/` and `ios/` are generated by `npx expo prebuild` (gitignored); run prebuild after changing icon config.
- Server default config: `src/settings/default-festival-config.json` (backend).

## Operations

- Apply migrations: `npx prisma migrate deploy`, then `npx prisma generate`.
- Add a festival: add it to `src/config/festivals.json`, add icon/splash artwork, register the icon in `app.json`, run prebuild and rebuild. Existing festivals only need admin config changes (dates/labels/colours) at runtime.
- Replace artwork: upload/render it in Branding & Artwork (a new version is created), publish it, then link it to the relevant release.
- Local dev DB: PostgreSQL via `prisma.config.ts` / env files; never run `migrate deploy` against production from a dev machine without intent.
