# Telemetry Implementation Report

Last updated: 2026-12-18
Scope: DukaanHub (frontend) and DukaanHub-Backend
Companion docs: `docs/TELEMETRY.md` in each repository

> Point-in-time snapshot. The living configuration lives in `docs/TELEMETRY.md`;
> some gaps listed below have since been closed (consent controls, dashboards,
> alert rules, retention, OpenSearch export profile).

Legend: ✅ implemented · 🟡 partial (adapter/infra-side) · ⬜ requires provider account or hosting

| # | Category | Providers | Status |
|---|---|---|---|
| 1 | Errors/crashes | Sentry, GlitchTip | ✅ SDK wired (hosting ⬜) |
| 2 | Product/funnel analytics | GA4, PostHog | ✅ wired |
| 3 | Session replay | Microsoft Clarity | ✅ web only |
| 4 | Streaming QoE | Mux Data, Conviva | 🟡 Mux web ✅, Conviva seam 🟡 |
| 5 | APM | Datadog, Grafana + Prometheus | ✅ export path + metrics |
| 6 | CDN monitoring | Datadog, Grafana + Prometheus | 🟡 infra-side |
| 7 | Logs/infra | Datadog, Grafana/Loki/Elastic | ✅ OTLP pipeline, Elastic documented |

---

## 1) Error/crash tracking — Sentry / GlitchTip

**Purpose covered:** 500s, crashes, stack traces, release tracking, alerting (rules live in the provider UI).

**Backend**
- `src/telemetry/instrument.ts` is the first import of `main.ts`, initialising error tracking before Nest loads.
- `src/telemetry/telemetry.ts` initialises Sentry only when `SENTRY_DSN` or `GLITCHTIP_DSN` is set; `release` comes from `SENTRY_RELEASE`/`VERCEL_GIT_COMMIT_SHA`, environment from `SENTRY_ENVIRONMENT`/`VERCEL_ENV`/`NODE_ENV`.
- `src/common/filters/all-exceptions.filter.ts` captures every 5xx with `request_id`, method, path, status, error name/code, and user id; returns safe JSON (no stack to clients).
- `src/main.ts` catches bootstrap crashes, reports them, and exits. This addresses the "all APIs 500 / FUNCTION_INVOCATION_FAILED" case.
- Sentry is flushed best-effort after capture for serverless runtimes.

**Frontend**
- `src/lib/telemetry/errors.web.ts` (`@sentry/react`), `errors.native.ts` (`@sentry/react-native`), no-op fallback.
- `@sentry/react-native` registered as an Expo config plugin in `app.json`; native rebuild required.
- Initialised at module scope from `src/app/_layout.tsx`.

**Env:** `SENTRY_DSN` / `GLITCHTIP_DSN`, `EXPO_PUBLIC_SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_RELEASE`, `SENTRY_TRACES_SAMPLE_RATE`, `EXPO_PUBLIC_SENTRY_TRACES_SAMPLE_RATE`.

**Gaps:** no Sentry/GlitchTip instance was provisioned or live-tested; alert rules must be configured in the provider. Source-map upload needs `SENTRY_AUTH_TOKEN` in CI (never in the repo).

---

## 2) eCommerce product/funnel analytics — GA4 + PostHog

**GA4/Firebase (already existed, kept)**
- `src/lib/firebaseAnalytics.web.ts`, `.native.ts`, fallback `.ts`.
- Screen views, user id and `identity_source` are sent from `src/components/analytics/AnalyticsTracker.tsx`.

**PostHog (new)**
- `src/lib/telemetry/productAnalytics.web.ts` (`posthog-js`) and `.native.ts` (`posthog-react-native`).
- Same tracker fans out identity and screen views.
- Feature-flag/A-B API added: `isFeatureEnabled(flag)`, `getFeatureFlagPayload(flag)`.
- Web autocapture disabled (privacy). PostHog session replay is opt-in via `EXPO_PUBLIC_POSTHOG_SESSION_REPLAY` and can run alongside Clarity (`EXPO_PUBLIC_CLARITY_SESSION_REPLAY`).

**Env:** existing Firebase web vars; `EXPO_PUBLIC_POSTHOG_KEY`, `EXPO_PUBLIC_POSTHOG_HOST` (US/EU).

**Gaps:** no experiment is using the flag API yet; funnels/retention dashboards are provider-side configuration, not code. Native PostHog is installed but has not been rebuilt into a binary.

---

## 3) Session replay/UX — Microsoft Clarity

- `src/lib/telemetry/sessionReplay.web.ts` lazily injects the official Clarity script from `https://www.clarity.ms/tag/<project-id>`; `sessionReplay.native.ts` and the fallback are no-ops because Clarity has no React Native SDK.
- Identity and screen tags are forwarded from `AnalyticsTracker` (`clarity('identify')`, `clarity('set','screen',…)`).

**Env:** `EXPO_PUBLIC_CLARITY_PROJECT_ID`.

**Gaps:** web only; Clarity identity is session-scoped (no safe reset on logout); no consent UI was added.

---

## 4) Streaming/OTT QoE — Mux Data + Conviva

**Custom QoE (all platforms)**
- `src/lib/telemetry/videoQoeMetrics.ts` derives startup time, rebuffer count, rebuffer duration, bitrate and watched time from player events.
- `src/services/videoAnalytics.ts` attaches these to every event stored by the backend video-analytics API, so the existing monitor dashboard receives them; device/OS/model fields provide per-device segmentation.

**Mux Data (web)**
- `src/lib/telemetry/videoQoeProviders.web.ts` uses Mux custom-player mode (`mux.init` + `mux.emit`) mapped from play/pause/timeupdate/rebuffer/error/rendition/seek events.
- **Env:** `EXPO_PUBLIC_MUX_ENV_KEY`.

**Conviva**
- `src/lib/telemetry/conviva.ts` forwards to `globalThis.ConvivaAnalytics.trackEvent(name, attributes)` when the host app embeds the vendor SDK.
- **Env:** `EXPO_PUBLIC_CONVIVA_CUSTOMER_KEY`.

**Gaps (honest):**
- Mux Data has no JS SDK for React Native; native QoE goes through the backend analytics only.
- Conviva's sensor is proprietary and account-gated; no vendor SDK was added, so this is an adapter seam, not a full Conviva integration.
- No live provider validation (no keys).

---

## 5) APM/performance monitoring — Datadog / Grafana + Prometheus

**Backend**
- OpenTelemetry SDK with OTLP HTTP exporters for traces, metrics and logs (`src/telemetry/telemetry.ts`), auto-instrumentations for HTTP/Express/Nest/Prisma/pg.
- Prometheus histograms: `http_request_duration_seconds` (method/route/status, route ids normalised) in `src/monitoring/request-stats.service.ts`, and `prisma_client_queries_duration_seconds` (model/action/status) in `src/db/prisma.service.ts`.
- Existing `/metrics` endpoint serves everything to Prometheus.

**Datadog:** point `OTEL_EXPORTER_OTLP_ENDPOINT` at Datadog's OTLP intake with `dd-api-key` in `OTEL_EXPORTER_OTLP_HEADERS`.
**Grafana:** `telemetry/docker-compose.yml` provides Grafana + Prometheus + Loki + Tempo + OTel collector with provisioned datasources.

**Env:** `OTEL_ENABLED`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_SERVICE_NAME`, `OTEL_METRIC_EXPORT_INTERVAL`, `OTEL_TRACES_SAMPLER`/`_ARG`.

**Gaps:** the collector stack was not started/tested end-to-end; no Datadog agent; serverless span delivery benefits from low sampling.

---

## 6) CDN monitoring / stream metrics

**What is implemented:** client-side edge performance signals via Core Web Vitals (LCP, CLS, INP, TTFB) in `webVitals.web.ts` → PostHog, plus API latency metrics. The Grafana stack can scrape any CDN/provider metrics endpoint added to `telemetry/prometheus.yml`.

**Status:** 🟡 partial by nature. CDN hit ratio, origin latency, egress and stream segment metrics come from the CDN/provider (Cloudflare, CloudFront, Fastly, Vercel), not from app code. No CDN API integration or credentials were configured.

---

## 7) Logs / infra observability

**Implemented**
- Structured JSON error/failure logs with request ids (`src/common/telemetry/telemetry.service.ts`), OTel log records exported through the OTLP logs pipeline, and an in-memory ring buffer exposed at `GET /api/v1/monitor/errors` (monitor auth).
- Collector routes logs → Loki, traces → Tempo, metrics → Prometheus; Grafana datasources are provisioned.
- Datadog can receive the same OTLP signals; Elastic/OpenSearch is supported by adding an `elasticsearch` exporter to the collector (documented, not enabled).

**Env:** same `OTEL_*` variables.

**Gaps:** no dashboard panels, alert rules or retention policies were provisioned; Elastic/OpenSearch export is documentation only.

---

## Verification performed

- Backend: `npx tsc -p tsconfig.build.json --noEmit` ✅, `npm run build:server` ✅, ESLint ✅.
- Frontend: `npx tsc --noEmit` ✅, ESLint on telemetry files ✅, `npx expo export -p web` ✅, Android JS bundle ✅ (13 MB). The first Hermes bytecode export crashed on Windows, but the same bundle compiled successfully when hermesc was re-run (exit 0), so it was transient.
- No live end-to-end tests against Sentry/GlitchTip/PostHog/Clarity/Mux/Conviva/Datadog because no keys or accounts are configured.
- Privacy: all integrations are env-gated; Sentry receives user id only; sensitive telemetry fields are redacted; no secrets were committed.
- Nothing was committed or pushed.
