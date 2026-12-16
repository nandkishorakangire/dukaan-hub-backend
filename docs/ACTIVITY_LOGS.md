# Repository Activity Logs

Persistent activity trail for grievance/dispute investigation. Stored in the
`audit_logs` table via `AuditService` (`src/audit/audit.service.ts`).

## What is recorded

- **Every in-scope API request** (`/api/v1/*`, `/webhooks/v1/*`, `/internal/v1/*`)
  via `ActivityAuditMiddleware` (`src/audit/activity-audit.middleware.ts`):
  actor (id/name/role), action, entity type/id, source, `x-request-id`,
  outcome (`success`/`failure`), HTTP status, duration, path/route, params,
  query/body **keys only** (no values), IP and user-agent.
  Guard/validation failures (401/403/429/400) are recorded too.
- **Explicit semantic audit entries** already written by handlers/services
  (order status/cancel, payments, refunds, disputes, users, settings,
  media, monitor shell/settings, app releases, etc.) take precedence —
  the generic entry is skipped for that request (`auditLogged` request flag),
  so there is one rich entry per action, not a duplicate.
- **System/job activity**: job runs write `job.run.success|failure|skipped`
  (trigger, attempt, duration, error) from `JobsService`. Payment webhooks
  also keep their specialised `webhook_event_logs` records.

Sensitive values are redacted by `AuditService` (password/secret/token/
api-key/authorization/signature/private-key/service-account keys).

## Exclusions (not recorded)

- Monitor dashboard polling `GET`s (`/api/v1/monitor/*`) and `OPTIONS`
  preflights — these would flood the trail. Monitor **mutations**
  (job run/config, settings, shell) are recorded.
- Health/metrics/docs/static/socket paths (`/health`, `/livez`, `/readyz`,
  `/metrics`, `/docs/*`, `/public/*`, `/realtime/*`).
- Socket.IO realtime events are not HTTP requests; message content sent
  over HTTP chat endpoints is covered, socket-only events are not.

## Investigating a grievance/dispute

- Monitor dashboard: **Activity Logs** tab (`/monitor/activity-logs/`) —
  filter by `entityType` + `entityId` (e.g. `order` + order id) for a full
  timeline, or by actor, action, source, request ID, or date range.
- Monitor API: `GET /api/v1/monitor/activity-logs` (monitor-auth).
- Admin API: `GET /api/v1/admin/audit-logs` with the same filters plus
  `entityId`/`requestId`; exports at `/export`, retention at `/retention`,
  90-day archive export at `/archive-export`.

Correlate a client report to a trail entry with the `x-request-id` response
header taken from the report, then filter by `requestId` above.

## Persistent analytics, alerts and security control

`GET /api/v1/monitor/analytics?hours=24&bucket=hour|minute` aggregates the
`audit_logs` trail (so it survives restarts/cold starts): requests/failures/
5xx/avg-duration time series, status classes, top IPs, failed auth attempts
by IP, top actors/actions, computed alerts (failure spikes, 5xx volume,
failed-auth bursts, app-host disk pressure), and the current global rate
limit. Shown on the monitor Activity Logs page with charts.

Runtime IP control (system_admin monitor role, audited):
`GET/POST /api/v1/monitor/security/ip-blocklist`,
`DELETE /api/v1/monitor/security/ip-blocklist/:ip`. Blocked IPs get 403 on
API/webhook/internal paths (monitor-operator paths are never blocked),
persist across restarts, and blocked attempts are still recorded.

Boundaries: app-host disk/CPU/memory in Utilities describe the **application
host filesystem/process**, not a managed DB VM (Vercel/Neon/Supabase do not
expose DB-VM disk to the app; use the provider dashboard for DB storage
quota). The global throttler limit stays environment-configured
(restart/redeploy to change); alerts are computed in the dashboard/API —
no email/push notification channel is wired for monitor alerts.

## Custom policies, files and daily maintenance

Custom access policies (`/monitor/policies`, API `/api/v1/monitor/policies`)
are operator-managed deny/amount-limit rules scoped by user, role,
marketplace, product or service and matched against the derived API action
(e.g. `order.*`). Empty by default; changes require the system_admin
monitor role and are audit-logged. Policy-store errors fail open.

Server environment GUI (Utilities tab): read-only file browser restricted to
the application directory (traversal-safe; `.git`/`node_modules` hidden;
secret/key files and binary files cannot be viewed; viewing requires
system_admin), disk/host panels, and a media-cleanup maintenance action
(dry-run first). The same cleanup is registered as the `media-cleanup` job
(disabled by default) schedulable from the Jobs tab, and the uploads
service also supports an interval via `STORAGE_CLEANUP_INTERVAL_MINUTES`.
The Shell tab can inspect files by command only when
`MONITOR_SHELL_ENABLED=true` (system_admin, allowlistable, audited).

## In-app (DukaanHub frontend) surfaces

- **My Activity** (`/activity`, linked from Notifications and Admin hub):
  own recorded activity, 30-day usage (totals/failures/top actions) and
  recent policy denials — backed by `GET /api/v1/activity/me` and
  `GET /api/v1/activity/me/usage` (always scoped to the signed-in user).
- **Admin → Access Policies** (`/admin/policies`): manage the same custom
  policies from the app via `GET/POST/PATCH/DELETE /api/v1/admin/policies`
  (main-app admin only, audit-logged). Monitor-dashboard policy management
  remains available for monitor operators.
- **Admin → Audit Logs**: entity-ID search added (investigation by
  order/payment/dispute/user id), outcome/status shown per row.

## ACID hardening (migration 20261216120000_acid_hardening)

- `products.version` optimistic locking: updates/stock sets may send the
  last-read `version`; mismatch returns 409 instead of lost-updating.
  Order stock decrement/restock also increments `version`.
- `outbox_events` transactional outbox: order create/status/cancel enqueue
  `order.changed` inside the business tx; `OutboxService` relays
  at-least-once (5s poll + opportunistic post-commit pass, 10 attempts).
- Booking overlap exclusion constraint (GiST) as DB backstop to the
  per-product row lock in booking creation.
- **Deploy order matters:** apply `prisma migrate deploy` before/with the
  code using the new tables/columns (order txs now insert outbox rows).

## Retention

Append-only. Retention summary reports last 90 days as hot and older
records as archive-eligible (7-year policy); archival is export-only —
no automatic deletion is performed by the app.
