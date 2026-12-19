# Telemetry & Observability (Backend)

All integrations are **env-gated**: with no configuration the API runs exactly as
before (no network calls, no noise). No secret is ever committed.

## What is implemented

| Concern | Implementation | Where |
| --- | --- | --- |
| Error/crash tracking | Sentry SDK (also speaks to **GlitchTip**, same DSN protocol) | `src/telemetry/telemetry.ts` |
| APM / traces / metrics / logs export | OpenTelemetry SDK + OTLP HTTP exporters | `src/telemetry/telemetry.ts` |
| API latency + DB latency metrics | `prom-client` histograms exposed at `/metrics` | `src/monitoring/request-stats.service.ts`, `src/db/prisma.service.ts` |
| API failure records | In-app telemetry ring buffer + JSON logs + OTel logs | `src/common/telemetry/`, `src/common/filters/all-exceptions.filter.ts` |
| Monitoring endpoint | `GET /api/v1/monitor/errors` (monitor auth) | `src/monitoring/monitor.controller.ts` |
| Local Grafana stack | Docker Compose: Grafana + Prometheus + Loki + Tempo + OTel collector | `telemetry/` |

Every unhandled API error (4xx/5xx) now carries a `request_id`, method, path,
status, duration, error name/code and stack. 5xx errors are also sent to the
error tracker and the active trace span.

## Environment variables

Set only what you use. Nothing is required.

### Error tracking (Sentry or GlitchTip)

| Variable | Purpose |
| --- | --- |
| `SENTRY_DSN` | Project DSN (Sentry or GlitchTip) |
| `GLITCHTIP_DSN` | Alternative to `SENTRY_DSN` when using GlitchTip |
| `SENTRY_ENVIRONMENT` | Defaults to `VERCEL_ENV` / `NODE_ENV` |
| `SENTRY_RELEASE` | Defaults to `VERCEL_GIT_COMMIT_SHA` / `GIT_COMMIT_SHA` |
| `SENTRY_TRACES_SAMPLE_RATE` | 0..1, default `0` (errors only; tracing is handled by OTel) |
| `SENTRY_MAX_BREADCRUMBS` | Default `100` |

### OpenTelemetry (Grafana / Datadog / SigNoz / OpenObserve / Uptrace)

| Variable | Purpose |
| --- | --- |
| `OTEL_ENABLED` | `true` to enable even without an endpoint |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | e.g. `http://localhost:4318` (collector), Grafana Cloud OTLP URL |
| `OTEL_EXPORTER_OTLP_HEADERS` | Auth headers, e.g. `Authorization=Basic ...` (Grafana) or `dd-api-key=...` (Datadog) |
| `OTEL_SERVICE_NAME` | Default `dukaanhub-backend` |
| `OTEL_METRIC_EXPORT_INTERVAL` | Metrics export interval in ms, default `15000` |
| `OTEL_TRACES_SAMPLER`, `OTEL_TRACES_SAMPLER_ARG` | Standard head sampling, e.g. `parentbased_traceidratio` + `0.1` |

Standard `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`,
`OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` and `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`
override the base endpoint per signal.

## Provider mapping

| Need | Provider | Status |
| --- | --- | --- |
| 500s, crashes, stack traces, release tracking, alerts | Sentry / GlitchTip | Implemented (`SENTRY_DSN`) |
| APM (API latency, dependencies, traces) | Grafana Tempo/Prometheus or Datadog | Implemented via OTLP + `/metrics` |
| Logs / infra observability | Grafana Loki, Elastic/OpenSearch, Datadog | OTel logs pipeline (`OTEL_EXPORTER_OTLP_ENDPOINT`) |
| CDN / stream metrics | Cloud CDN + Grafana/Datadog | Infrastructure-side (scrape CDN/provider metrics into the same Grafana/Datadog account) |
| Product funnels / session replay / video QoE | GA4, PostHog, Clarity, Mux/Conviva | Frontend (see `DukaanHub/docs/TELEMETRY.md`) |

## Quick start: local Grafana stack

```bash
cd telemetry
docker compose up -d
```

Then run the backend with:

```bash
OTEL_ENABLED=true
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
```

- Grafana: <http://localhost:3000>
- Prometheus: <http://localhost:9090>
- Alertmanager: <http://localhost:9093>
- Backend metrics: <http://localhost:4000/metrics>

### Provisioned out of the box

- **Dashboard:** "DukaanHub API Overview" (`telemetry/grafana/dashboards/dukaanhub-overview.json`) with request rate, p95/p99 latency, 5xx ratio, top failing routes, Prisma p95, Loki logs and Tempo traces.
- **Alert rules:** `telemetry/alerts.yml` (5xx rate, p95 latency, backend down, slow Prisma queries, error bursts, failing routes). Alertmanager runs at `:9093`; add a Slack/email/webhook receiver in `telemetry/alertmanager.yml` to deliver them.
- **Retention:** Prometheus `PROMETHEUS_RETENTION` (default `15d`), Loki `LOKI_RETENTION` (default `168h`), Tempo `TEMPO_RETENTION` (default `168h`).
- **OpenSearch/Elasticsearch:** `docker compose --profile elastic up -d` starts OpenSearch plus an alternate collector on `:4320` (`telemetry/otel-collector-elastic.yaml`). Apply the 30-day ISM retention policy with:

  ```bash
  curl -X PUT "http://localhost:9200/_plugins/_ism/policies/dukaanhub-logs-retention" \
    -H 'Content-Type: application/json' \
    -d @opensearch/ism-policy.json
  ```

- **Datadog:** `docker compose --profile datadog up -d` starts the Datadog agent (set `DD_API_KEY` in the environment, never in the repo); OTLP is accepted on `:4319`.

## Datadog (OTLP intake)

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp.datadoghq.com
OTEL_EXPORTER_OTLP_HEADERS=dd-api-key=<DATADOG_API_KEY>
```

Datadog also accepts logs at `https://http-intake.logs.datadoghq.com`; the OTel
collector can fan logs out there instead of Loki if you prefer.

## Elastic / OpenSearch

Add an `elasticsearch` exporter to `telemetry/otel-collector-config.yaml` and
route the logs pipeline to it. The backend itself only speaks OTLP.

## Notes

- In serverless environments keep `OTEL_TRACES_SAMPLER_ARG` low (e.g. `0.1`):
  spans are exported per invocation and cost scales with traffic.
- `/metrics` is intentionally excluded from the CORS-enabled API surface and
  should stay behind your platform/network controls.
- Bootstrap crashes are captured and reported before the process exits
  (`main.ts`), so "every API returns 500" incidents have a stack trace.
