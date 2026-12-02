# DukaanHub API

NestJS backend for the DukaanHub Expo app. It mirrors the app's Supabase-shaped
domain (snake_case fields and lowercase enums) so the mobile client can switch
from mock/Supabase data to this API with minimal mapping.

- **Stack:** NestJS 11, Next.js 15, Prisma 6, PostgreSQL, Passport JWT, Socket.IO, Swagger
- **Base URL:** `http://localhost:4000/api/v1`
- **Docs index:** `http://localhost:4000/docs` (API: `/docs/api`, Webhooks: `/docs/webhooks`, Events: `/docs/events`)
- **Monitoring dashboard:** `http://localhost:4000/monitor`

## Requirements

- Node.js **>= 20.11** (`.nvmrc` pins the tested 22.14.0)
- PostgreSQL **14+**
- npm 9+

## Quick start

```bash
cd DukaanHub-Backend
cp .env.example .env          # then edit DATABASE_URL + JWT secrets
npm install
docker compose up -d db       # or point DATABASE_URL at your own Postgres
npm run prisma:migrate        # create the schema
npm run db:seed               # demo users, storefronts, products, coupons, ads
npm run start:dev
```

`npm install` runs `prisma generate` automatically.

To include the monitoring dashboard, run `npm run build:dashboard` once (or
`npm run build`, which builds both the API and the dashboard), then start the
server and open `http://localhost:4000/monitor`.

### Demo accounts

Password for every seeded account: `Password123!`

| Role   | Email                    |
| ------ | ------------------------ |
| admin  | `admin@dukaanhub.local`  |
| seller | `seller@dukaanhub.local` |
| seller | `seller2@dukaanhub.local`|
| seller | `seller3@dukaanhub.local`|
| buyer  | `buyer@dukaanhub.local`  |
| buyer  | `buyer2@dukaanhub.local` |

## Environment

See [`.env.example`](./.env.example) for every variable.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Token signing secrets (min 16 chars) |
| `JWT_ACCESS_TTL` / `JWT_REFRESH_TTL` | Token lifetimes (`15m`, `7d`) |
| `OTP_TTL_MINUTES` / `OTP_MAX_ATTEMPTS` / `PASSWORD_RESET_TTL_MINUTES` | Code lifetime and attempt limit |
| `AUTH_EXPOSE_CODES` | Echo verification codes in API responses (default `true` outside production) |
| `GOOGLE_CLIENT_IDS` | Comma-separated Google ID-token audiences for `/auth/social` (use this for multiple clients) |
| `GOOGLE_CLIENT_ID` | Single legacy audience, still accepted for backwards compatibility |
| `GOOGLE_WEB_CLIENT_ID` / `GOOGLE_WEB_CLIENT_SECRET` | Web client and server-only secret used to exchange browser authorization codes |
| `GOOGLE_REDIRECT_URIS` | Extra allowed redirect URIs for Google code exchange; local/installed defaults are built in |
| `APPLE_CLIENT_ID` | Apple Services ID used to verify Apple identity tokens |
| `APPLE_TEAM_ID` / `APPLE_KEY_ID` / `APPLE_PRIVATE_KEY` | Apple developer credentials (reserved for server-side Apple flows) |
| `SMTP_HOST` / `SMTP_FROM` | Enable SMTP delivery of email verification codes (both required) |
| `SMTP_PORT` / `SMTP_SECURE` | SMTP port (default `587`) and TLS flag (default `false`) |
| `SMTP_USER` / `SMTP_PASSWORD` | Optional SMTP authentication credentials |
| `FAST2SMS_API_KEY` | Fast2SMS API key for phone verification codes (empty skips SMS) |
| `CORS_ORIGINS` | Comma-separated origins, or `*` |
| `PUBLIC_BASE_URL` | Prefix used for uploaded file URLs |
| `UPLOAD_DIR` | Local upload directory (served at `/uploads`) |
| `MAX_UPLOAD_MB` | Maximum upload size |
| `PAYMENT_WEBHOOK_SECRET` | HMAC secret for `POST /webhooks/v1/payments/internal` |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Razorpay API credentials for server-side order creation and signature checks |
| `RAZORPAY_WEBHOOK_SECRET` | HMAC secret for `POST /webhooks/v1/payments/razorpay` |
| `PAYMENTS_AUTO_CONFIRM` | Allow buyers to self-confirm internal payments |
| `FREE_DELIVERY_THRESHOLD` / `DELIVERY_FEE` / `HANDLING_FEE` | Order pricing |
| `THROTTLE_TTL` / `THROTTLE_LIMIT` | Rate limit window (seconds) and request count |

## Scripts

| Script | Description |
| --- | --- |
| `npm run start:dev` | Watch mode |
| `npm run build` | Compile the API to `dist/` and export the dashboard to `monitor-ui/out/` |
| `npm run build:api` | Compile only the NestJS API |
| `npm run build:dashboard` | Export the Next.js dashboard to `monitor-ui/out/` |
| `npm run lint` | ESLint (TypeScript) |
| `npm test` | Unit tests (Jest) |
| `npm run test:e2e` | End-to-end tests (no database required) |
| `npm run prisma:migrate` | Create/apply a dev migration |
| `npm run prisma:deploy` | Apply migrations in production |
| `npm run prisma:studio` | Browse data |
| `npm run db:push` | Push schema without a migration |
| `npm run db:seed` | Run `prisma/seed.ts` |

## API overview

All routes are prefixed with `/api/v1`. Protected routes use
`Authorization: Bearer <accessToken>`. List endpoints return:

```json
{
  "data": [],
  "meta": { "page": 1, "limit": 20, "total": 0, "totalPages": 1 }
}
```

### Auth (`/auth`)

| Method | Route | Notes |
| --- | --- | --- |
| POST | `/auth/verification/request` | `{ target, channel: "email"\|"phone", purpose: "signup"\|"email-change" }` — sends a code |
| POST | `/auth/verification/verify` | Above plus `code` — returns `verification_token` |
| POST | `/auth/register` | `{ first_name, middle_name?, last_name?, email, password, phone?, email_verification_token, phone_verification_token? }` (`name` is still accepted for old clients) |
| POST | `/auth/login` | `{ email, password }` |
| POST | `/auth/otp/request`, `/auth/otp/verify` | Mobile sign-in/sign-up with SMS codes |
| POST | `/auth/social` | `{ provider: "google"\|"apple", id_token }` (plus `full_name` on first Apple login) |
| POST | `/auth/refresh` | `{ refreshToken }` — rotates the token |
| POST | `/auth/logout` | Revokes a refresh token |
| GET | `/auth/me` | Current user |

Email and phone verification codes are stored as hashed OTPs. When a delivery
gateway is not configured (or fails), requests still succeed; with
`AUTH_EXPOSE_CODES=true` the code is returned in the response for local testing.

### App update policy (public)

The app reads these endpoints before making normal API calls. Both GET routes are
public; the notify route is admin-only.

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/client-policy` | Full release policy consumed by the app's `loadClientPolicy()` |
| GET | `/store-update` | Per-platform store metadata consumed by `StoreUpdateAdapter` |
| POST | `/admin/client-policy/notify` | Broadcasts `{ type: "app-update", ... }` over Socket.IO and `APP_UPDATE_PUSH_WEBHOOK_URL` |

Example `GET /api/v1/client-policy` response:

```json
{
  "policyVersion": 7,
  "force": false,
  "forceOtaUpdate": false,
  "forceMessage": "",
  "forceMessages": {
    "en": "A new version is required. Update the app to continue.",
    "hi": "नया संस्करण आवश्यक है। जारी रखने के लिए ऐप अपडेट करें।"
  },
  "minAppVersion": "1.8.0",
  "minBuildVersion": "180",
  "minRuntimeVersion": "1.8.0",
  "expectedApiOrigin": "https://api.dukaanhub.com",
  "expectedApiBaseUrl": "https://api.dukaanhub.com/api/v1",
  "expectedSocketOrigin": "https://api.dukaanhub.com",
  "expectedAndroidPackage": "com.dukaanhub.app",
  "expectedIosBundleId": "com.dukaanhub.app",
  "androidStoreUrl": "https://play.google.com/store/apps/details?id=com.dukaanhub.app",
  "iosStoreUrl": "https://apps.apple.com/app/dukaanhub/id0000000000",
  "fallbackDownloadUrl": "https://downloads.dukaanhub.com/apks/dukaanhub-1.8.0.apk",
  "webFallbackUrl": "https://www.dukaanhub.com/download",
  "websiteUrl": "https://www.dukaanhub.com",
  "downloadUrls": [
    "https://downloads.dukaanhub.com/apks/dukaanhub-1.8.0.apk"
  ],
  "preferDownloadUrls": false,
  "discontinuedVersions": ["1.6.0", "170"],
  "policyUrls": [
    "https://api.dukaanhub.com/api/v1/client-policy",
    "https://cdn.dukaanhub.com/client-policy.json"
  ]
}
```

A copyable static-mirror version is in `docs/client-policy.example.json`.

Example `GET /api/v1/store-update` response:

```json
{
  "policyVersion": 7,
  "releases": {
    "android": {
      "platform": "android",
      "latestVersion": "1.8.0",
      "latestBuildVersion": "180",
      "storeUrl": "market://details?id=com.dukaanhub.app",
      "downloadUrls": [
        "https://downloads.dukaanhub.com/apks/dukaanhub-1.8.0.apk"
      ],
      "force": false,
      "message": ""
    },
    "ios": {
      "platform": "ios",
      "latestVersion": "1.8.0",
      "latestBuildVersion": "180",
      "storeUrl": "https://apps.apple.com/app/dukaanhub/id0000000000",
      "downloadUrls": [],
      "force": false,
      "message": ""
    },
    "web": {
      "platform": "web",
      "latestVersion": "1.8.0",
      "latestBuildVersion": "180",
      "storeUrl": "https://www.dukaanhub.com/download",
      "downloadUrls": [],
      "force": false,
      "message": ""
    }
  }
}
```

Example admin broadcast:

```bash
POST /api/v1/admin/client-policy/notify
Authorization: Bearer <adminAccessToken>
Content-Type: application/json

{
  "message": "Update required to continue using DukaanHub.",
  "downloadUrl": "https://downloads.dukaanhub.com/apks/dukaanhub-1.8.0.apk",
  "platforms": ["android"]
}
```

Guidance:

- Keep `force` and `forceOtaUpdate` `false` until every configured store/download URL is real.
- Increase `policyVersion` on every release; stale mirrors with a lower version are ignored even if they are reachable.
- `policyUrls[0]` should be this backend endpoint; additional entries must be HTTPS mirrors.
- `websiteUrl` is the final rescue link when stores, mirrors, and download hosts all fail.
- For a notification, use a URL already present in the policy/store config; the app re-validates every notification URL against its installed policy before opening it.

### Users (`/users`)

`GET /users/me`, `PATCH /users/me`. Email changes require a verified address:
call `/auth/verification/request` and `/auth/verification/verify` with
`purpose: "email-change"`, then `POST /users/me/email-change` with
`{ email, verification_token }`. An admin still has to approve the request.

### Marketplaces (`/marketplaces`)

`GET /marketplaces` (search, category, featured, sort), `GET /marketplaces/trending`,
`GET /marketplaces/mine`, `GET /marketplaces/slug/:slug`, `GET /marketplaces/:id`,
`POST /marketplaces` (promotes buyer → seller), `PATCH /marketplaces/:id`,
`DELETE /marketplaces/:id` (owner/admin).

### Categories (`/categories`)

`GET /categories`, `GET /categories/tree`, `GET /categories/:id`; admin CRUD.

### Products

`GET /marketplaces/:marketplace_id/products`, `GET /products/:id`,
`GET /marketplaces/:marketplace_id/products/manage`, `POST /marketplaces/:marketplace_id/products`,
`PATCH /products/:id`, `PATCH /products/:id/stock`, `DELETE /products/:id`.

### Orders (`/orders`)

`POST /orders` (prices and totals are computed server-side), `GET /orders`
(buyer's orders), `GET /orders/seller` (orders across the seller's marketplaces),
`GET /orders/:id`, `PATCH /orders/:id/status`, `POST /orders/:id/cancel`.

Status flow: `pending → confirmed → processing → shipped → delivered`, with
cancellation allowed from `pending`, `confirmed` and `processing`.

### Payments (`/orders/:order_id/payments`)

| Method | Route | Notes |
| --- | --- | --- |
| POST | `/intent` | Create an internal payment intent (returns UPI URI for `upi`, checkout details for `razorpay`) |
| POST | `/confirm` | Seller confirms external payments; buyer only when `PAYMENTS_AUTO_CONFIRM=true` |
| GET | `/` | List attempts (buyer, seller or admin) |

Webhook: `POST /webhooks/v1/payments/internal` with header
`x-dukaanhub-signature: sha256=<hmac>` over the raw JSON body and secret
`PAYMENT_WEBHOOK_SECRET`. Body:
`{ "reference": "...", "status": "paid" | "failed" | "refunded" }`.

Razorpay: choose `provider: "razorpay"` on `/intent`. Keep
`PAYMENTS_AUTO_CONFIRM=false` in production so only verified webhooks and seller
actions can mark Razorpay orders paid. The response includes
`razorpay: { key_id, order_id, amount, currency }` for checkout. On success,
send `razorpay_payment_id`, `razorpay_order_id` and `razorpay_signature` with
`/confirm`; the backend verifies the signature with `RAZORPAY_KEY_SECRET`.
Provider webhooks go to `POST /webhooks/v1/payments/razorpay` with header
`x-razorpay-signature` and secret `RAZORPAY_WEBHOOK_SECRET`.

### Chat (`/orders/:order_id/messages`)

Chat is scoped to an order and accessible to the buyer, the storefront owner and
admins. Supports text, images, replies, mentions and priority flags. New messages
are broadcast over Socket.IO and as notifications.

### Pages (`/pages`)

Public: `GET /marketplaces/:marketplace_id/pages`,
`GET /marketplaces/:marketplace_id/pages/:slug`.

Owner/admin: `GET /marketplaces/:marketplace_id/pages/manage`,
`POST /marketplaces/:marketplace_id/pages`, `GET /pages/:id`, `PATCH /pages/:id`,
`DELETE /pages/:id`.

### Ads (`/ads`)

Public: `GET /ads` (filters `marketplace_id`, `active`, `media_type`),
`GET /ads/stories?limit=1..5` (live status ads for the app-open story tray),
`GET /ads/:id`. Owner/admin: `GET /ads/mine`, `POST /ads`, `PATCH /ads/:id`,
`DELETE /ads/:id`. Storefront owners can only manage ads for their own
marketplace; only admins can create platform-wide ads (no `marketplace_id`).

Ads carry an ordered `media_urls` list, `media_type`
(`image | status_image | video | status_video`), `poster_url`, `thumbnail_urls`,
`duration_ms`, `pausable`, `auto_play`, `muted`, `show_sound_control`,
`sort_order`, `starts_at` and `ends_at`. The Expo client normalizes backend
`thumbnail_urls` to its app-facing `poster_urls` alias.

Sponsored placement fields are `is_sponsored`, `payment_status`, `budget_cents`
and read-only counters `spent_cents`, `impression_count`, `completion_count` and
`click_count`. The built-in cost table is demo-only (2/5/10 cents per
impression/completion/click); replace it with a real rate card before charging
sellers.

Seed media uses MDN/W3C MP4s because the old Google sample bucket and
`w3schools.com/html/mov_bbb.mp4` can return 403 or be blocked by ORB. The Expo
client also rewrites those known stale demo URLs at read time, so an existing
database keeps working without a reseed. All uploads and real seller campaign
media should be served from controlled object storage or a signed CDN URL;
`<video>` on web cannot send custom headers, so header-protected URLs are not a
portable solution.

### Video analytics (`/video-analytics`)

| Method | Route | Notes |
| --- | --- | --- |
| POST | `/video-analytics/events` | Public single event; `{ event_name, payload, playback_id?, source_id?, occurred_at? }` |
| POST | `/video-analytics/events/batch` | Public, max 50 events; same shape under `events` |
| GET | `/video-analytics/events` | Admin: `page`, `limit`, `event_name`, `source_id`, `from`, `to` |
| GET | `/video-analytics/summary?days=30` | Admin: totals by event plus ad/sponsor counters |
| GET | `/video-analytics/overview` | Admin: `from`, `to`, `source_id` — aggregated dashboard payload |

These are the generic events emitted by the portable player's
`createPlayerEventBus()` (play/pause, quality, buffering, fullscreen, cinema and
ad lifecycle, including `adClick`). The Expo client mirrors them to the local
queue and admin screen. `occurred_at` preserves the original client timestamp
when an offline queue is replayed. Ad events that include `payload.ad.id` also
update the sponsored-ad counters. Operational HTTP metrics remain separate under
`/monitor` and `/metrics`.

`GET /video-analytics/overview` computes the full admin dashboard in PostgreSQL
instead of pulling raw events into app memory. One response contains: KPI values
and previous-period deltas, a daily time series, event distribution, playback
and advertising funnels, watch-time/seek/quality engagement, error and platform
breakdowns, top sources and sponsor totals. Use `source_id` to scope the result
to one video, catalog item or OTT demo surface. The raw event endpoint supports
`api.page()`-style pagination for drill-down.

### Admin analytics overview (`/analytics`)

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/analytics/overview?days=30` | Admin: sample dashboard payload; `days` is 7, 30 or 90 |

`src/analytics/analytics.data.ts` and `analytics.service.ts` generate a stable,
date-seeded 180-day sample history: no database queries and no real user or order
data. The response contains KPI values with previous-period baselines, a daily
series, platform/city/channel breakdowns, a purchase funnel, and an identity
sample that illustrates why reinstalls create new Firebase App Instance IDs while
a signed-in `user.id` unifies them. The Expo admin screen
`/admin/analytics-dashboard` consumes this endpoint; replace the service with
real aggregates when production data is available.

### Player test streams (`/test-streams`)

Public, read-only QA catalog consumed by the Expo app's `/streaming` screen:

| Method | Route | Notes |
| --- | --- | --- |
| GET | `/test-streams` | `{ verifiedAt, streams, referenceOnly, resources }`; optional `?protocol=hls\|dash\|progressive` and `?feature=` filters |
| GET | `/test-streams/resources` | Upstream test-asset libraries (Mux, DASH-IF, Bitmovin, SVTA, OTTVerse, Google, Test-Videos) |
| GET | `/test-streams/:id` | One stream by stable id; 404 when unknown |

The static catalog in `src/test-streams/test-streams.data.ts` contains
CORS-enabled HLS/DASH manifests and MP4 files covering ABR, multi-audio,
IMSC/WebVTT captions, SAMPLE-AES, Widevine, live simulation and discontinuities.
Every ready-to-use URL was reachable on 2026-11-28; `referenceOnly` holds
published URLs that were already broken then (Bitmovin Sintel, Google sample
bucket) and is never played by the app. Responses are cacheable
(`public, max-age=300`). The Expo client falls back to the copy bundled in
`@dukaanhub/video-player` when the API cannot be reached.

### Uploads (`/api/v1/uploads`)

`POST /api/v1/uploads` (multipart field `file`), `POST /api/v1/uploads/multiple`
(field `files`, up to 10), and kind-specific routes `POST /api/v1/uploads/image`,
`/video`, `/document`, `/doc`. Images (`jpeg`, `png`, `webp`, `gif`, `avif`) and
PDFs are accepted. Files are written under `public/media/<kind>/...` and served
from `/public/media/...` (also `/public/assets/...`, `/files/...`).

### Health

`GET /health`, `GET /readyz`, and `GET /livez` are public root-level ops
endpoints (not under `/api/v1`) and return service/database probe status. The
process starts even when PostgreSQL is unavailable so tooling and health checks
still work.

## Monitoring

### Web dashboard

The Next.js monitoring dashboard is served by NestJS at **`/monitor`** (no
second server or port needed). It auto-refreshes every 5 seconds and shows:

- Server status, database state, process uptime and API version
- Traffic analytics: total requests, requests in flight, status-code and
  HTTP-method breakdown, average latency and the latest 20 application calls
- System failures and degraded-state warnings
- Resource usage: Node.js heap/RSS/external/array-buffer memory
- Runtime details: Node version, platform, architecture and PID
- Raw Prometheus output with a live filter

Build it with `npm run build:dashboard`. If `monitor-ui/out/index.html` is
missing, the API still starts and logs a hint; the dashboard route simply stays
unavailable until the build is run. Set `NEXT_PUBLIC_API_BASE_URL` at build time
if the dashboard is hosted on a different origin than the API.

### Metrics endpoints

All monitoring endpoints are public (no JWT required):

| Endpoint | Description |
| --- | --- |
| `GET /api/v1/monitor/status` | Status, database, uptime, system info and request analytics |
| `GET /api/v1/monitor/health` | Lightweight health probe (`status`, `database`) |
| `GET /metrics` | Prometheus text-format metrics for Prometheus/Grafana scraping |
| `GET /health` | Service and database health |
| `GET /readyz` | Readiness probe (database) |
| `GET /livez` | Liveness probe |

Exported metrics include default Node.js process metrics (CPU, memory, event
loop, GC), `http_requests_total`, `http_request_failures_total` and
`http_requests_active`. Dashboard polling traffic is excluded from application
request analytics.

### Automated testing tab

The dashboard's **Automated Testing** tab (`/monitor/automated-testing/`) runs
the companion frontend's Jest suite and renders per-suite/per-test results,
including failure messages and runner output. It uses these public endpoints:

| Endpoint | Description |
| --- | --- |
| `GET /api/v1/monitor/automated-testing/status` | Current run state and summary |
| `GET /api/v1/monitor/automated-testing/results` | Full report: suites, tests, failures |
| `POST /api/v1/monitor/automated-testing/run` | Start a run (returns 202 immediately) |

Only one run can be in flight at a time. Set `AUTOMATED_TEST_PROJECT_PATH` to
the frontend checkout (defaults to `../DukaanHub`) and optionally
`AUTOMATED_TEST_TIMEOUT_MS` (default 180000). The command is fixed —
`npm test -- --ci --runInBand --json` — with no shell and no user-supplied
arguments. Because these endpoints are public like the rest of `/monitor`,
expose the dashboard only on a trusted network.

### Settings, utilities and routes tabs

Three more read-only tabs are available at `/monitor/settings/`,
`/monitor/utilities/` and `/monitor/routes/`:

| Endpoint | Description |
| --- | --- |
| `GET /api/v1/monitor/settings` | Redacted configuration and feature flags (secret values are never returned) |
| `GET /api/v1/monitor/utilities/health` | Deep health probes, disk space, process/memory and key dependency versions |
| `GET /api/v1/monitor/utilities/routes` | Live inventory of registered HTTP routes with method, path and access level |

These endpoints are public like the other monitor APIs. They do not accept
input or modify server state.

## Realtime (Socket.IO)

Connect to the server root with an optional access token:

```ts
io('http://localhost:4000', { auth: { token: accessToken } });
```

Rooms: `user:<id>`, `marketplace:<id>`, `order:<id>` and `public`.

Client → server: `marketplace:join`, `marketplace:leave`, `order:join`, `order:leave`,
`chat:typing`.

Server → client: `order:update`, `marketplace:update`, `product:stock`,
`notification:new`, `chat:message`, `chat:typing`, `authenticated`.

## Data model

Prisma models live in [`prisma/schema.prisma`](./prisma/schema.prisma):
`User`, `RefreshToken`, `Marketplace`, `Category`, `Product`, `Order`, `OrderItem`,
`Payment`, `ChatMessage`, `MarketplacePage`, `Ad`, `Coupon`,
`VideoAnalyticsEvent`.

`VideoAnalyticsEvent` stores the event name, JSON payload, optional playback and
source ids, optional user id and a timestamp; it is indexed by event/time, time
and user. The migration
`20261121120000_video_analytics_and_sponsored_ads` also adds the sponsored ad
campaign columns.

Money is stored as `Decimal(12, 2)` and serialized to plain numbers in API
responses. Prices and order totals are always calculated on the server.

## Production notes

- Replace local disk uploads with S3/Supabase Storage by swapping
  `UploadsService.save`.
- Set strong JWT and webhook secrets; never reuse the example values.
- Run `npm run prisma:generate` after pulling the analytics/sponsored-ads schema,
  then apply `npm run prisma:deploy` (or `npm run prisma:migrate` locally) before
  starting the API.
- Replace the demo ad cost table with a real billing/payment flow before enabling
  paid seller placements.
- Replace public sample video URLs with licensed HLS/DASH sources, DRM and signed
  CDN URLs. Keep Sky News/MDN/W3C assets in the demo catalog only.
- The included `Dockerfile` builds the app and runs migrations on boot;
  `docker-compose.yml` provisions PostgreSQL and a persistent upload volume.

## License

MIT — see [`LICENSE`](./LICENSE).
