# Service Level Objectives (SLOs)

Targets for the DukaanHub API and CDN. They assume an edge CDN/WAF in front
(see `EDGE_DEPLOYMENT.md`) and multiple API instances sharing cache + Redis.

## SLIs and SLOs

| Service | SLI | SLO (28-day) | Error budget |
| --- | --- | --- | --- |
| API | Non-5xx responses / all responses | **99.9%** | 40m 19s |
| Image CDN (`/cdn/image`) | Non-5xx responses / all responses | **99.95%** | 20m 10s |
| Video manifest (`/cdn/video/manifest`) | Non-5xx responses / all responses | **99.9%** | 40m 19s |
| API latency | p95 `http_request_duration_seconds` | **< 500 ms** | — |
| Image CDN latency | p95 for `/cdn/image` | **< 300 ms** cached, **< 1.5 s** miss | — |
| Storage writes | Non-5xx upload responses | **99.9%** | 40m 19s |

4xx responses are excluded from availability (client errors, not outages).
Maintenance windows must be announced and excluded explicitly.

## PromQL for the SLIs

```promql
# API availability (ratio)
sum(rate(http_requests_total{status!~"5.."}[5m]))
/
sum(rate(http_requests_total[5m]))

# Image CDN 5xx ratio
sum(rate(http_requests_total{route=~"/api/v1/cdn/image.*",status=~"5.."}[5m]))
/
sum(rate(http_requests_total{route=~"/api/v1/cdn/image.*"}[5m]))

# p95 latency for the image CDN
histogram_quantile(0.95,
  sum by (le) (rate(http_request_duration_seconds_bucket{route=~"/api/v1/cdn/image.*"}[5m]))
)
```

## Error-budget policy

- **> 50% budget left:** ship normally.
- **10–50% left:** review risky changes; require load/failover evidence for CDN changes.
- **< 10% left:** freeze feature work, fix reliability first.
- **Budget exhausted:** freeze until the next window unless an incident fix.

## Dependencies and exclusions

Availability depends on the edge CDN, database, object storage providers, and
(optionally) Redis. Provider incidents count against us; document them in the
incident log. Client-side playback errors (unsupported codec, DRM) are product
quality issues, not CDN availability.

## Review

Review monthly, or after any Sev-1/Sev-2. Alerts live in
`observability/cdn-alerts.yml`.
