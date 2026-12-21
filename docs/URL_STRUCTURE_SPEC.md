# DukaanHub URL Structure Spec

> Status: approved for implementation (pre-deploy, clean cut).  
> Date: 2026-12-02

## Final spec

| Surface | URL | Rule |
|---|---|---|
| **System Admin API** | `/api/v1/admin/*` | Stricter auth/audit/rate-limit. |
| **System Admin webhook management** | `/realtime/v1/admin/webhook-events` | Admin REST management only (JWT/admin auth, audit, rate-limit). **Never** provider callback ingress. |
| **System Admin realtime management** | `/realtime/v1/admin/*` | Admin control plane only (JWT/admin auth, audit, rate-limit). Not socket ingress. |
| **Secondary admins** | `/api/v1/*` | Same resources, role-guarded. |
| **REST API (product/domain)** | `/api/v1/*` | Stable, versioned, role-guarded where needed. |
| **Public/embed API** | `/api/v1/public/*` | Intentionally public APIs for external embedding/integration by third parties. No CORS (or open as explicitly configured); no app-domain-only assumption. Do not use for normal app APIs. |
| **Static public media** | `/public/media/image/*`, `/public/media/video/*`, `/public/media/document/*` | User-uploaded/public content. |
| **Static public assets** | `/public/assets/image/*`, `/public/assets/video/*`, `/public/assets/document/*` | App/static assets (icons, placeholders, legal docs, etc.). |
| **Signed/protected media read** | `/files/image/*`, `/files/video/*`, `/files/document/*` | Signed/CDN-ready protected reads. |
| **Image CDN (derived variants)** | `/api/v1/cdn/image?src=...&w=...&fm=...` | Public, cached, resized/transcoded variants of allowlisted remote images or local `/public` sources. |
| **Media upload/write/delete/list metadata** | `/api/v1/uploads/image/*`, `/api/v1/uploads/video/*`, `/api/v1/uploads/doc/*` | REST metadata/write APIs; return canonical delivery URLs in `/public/media/*` or `/files/*`. |
| **Internal service-to-service** | `/internal/v1/*` | Worker callbacks, internal jobs, private service calls. |
| **Realtime (Socket.IO)** | `/realtime/v1/socket.io` | Transport channel, not REST. |
| **Inbound webhooks** | `/webhooks/v1/<provider>/<surface>` | Signature-verified, idempotent, no user JWT. |
| **Webhook providers** | `/webhooks/v1/payments/razorpay`, `/webhooks/v1/payments/internal` | Provider-specific signature middleware/ownership. |
| **Docs index** | `/docs` | Landing page linking all docs. |
| **API Swagger** | `/docs/api` | APIs. |
| **Webhook Swagger** | `/docs/webhooks` | Webhooks. |
| **Events Swagger** | `/docs/events` | Realtime + event schemas. |
| **Monitoring dashboard** | `/monitor/*` | Internal dashboard. |
| **Prometheus metrics** | `/metrics` | Ops scrape. |
| **Health/readiness** | `/health`, `/readyz`, `/livez` | Probes. |

## Guardrails

- **Webhook ingress pure**: `/webhooks/v1/*` = external callbacks only (signature/raw-body/idempotency, no user JWT). Admin webhook management stays in `/realtime/v1/admin/webhook-events`.
- **No webhook POST redirects**: providers may not preserve method/body/signature.
- **Public meaning split**: `/api/v1/public/*` = intentionally public/embed APIs for third-party integration (no CORS). Normal app APIs stay under `/api/v1/*` (CORS-enabled for our domains). `/public/media/*` and `/public/assets/*` = static files/assets.
- **Special-case public endpoints**: `/health`, `/readyz`, `/livez` (and other explicitly designated ops/health probes) are public and non-CORS-enabled special cases. Privacy-policy related APIs are also special-case public/embed APIs under `/api/v1/public/*`.
- **CORS**: `/api/v1/public/*` and health/metrics special cases (`/health`, `/readyz`, `/livez`, `/metrics`) are non-CORS. Normal app APIs under `/api/v1/*` use configured CORS origins.
- **Realtime admin is management**: `/realtime/v1/admin/*` uses normal admin REST auth/audit/rate-limit; not socket ingress.
- **Pre-deploy clean cut**: update all code/tests/docs/configs in one pass.

## Implementation status

- [x] Docs split: `/docs` index, `/docs/api`, `/docs/webhooks`, `/docs/events`
- [x] Realtime moved: `/realtime/v1/socket.io`
- [x] Webhook ingress moved: `/webhooks/v1/payments/internal`, `/webhooks/v1/payments/razorpay`
- [x] Admin webhook management: `/realtime/v1/admin/webhook-events`
- [x] Realtime admin control plane: `/realtime/v1/admin/stats`, placeholder controls `POST /realtime/v1/admin/connections/prune`, `POST /realtime/v1/admin/broadcast`
- [x] Ops: `/metrics`, `/health`, `/readyz`, `/livez`
- [x] Static/media mounts: `/public/media/*`, `/public/assets/*`, `/files/*`; uploads return `/public/media/<kind>/...`
- [x] Upload API routes added: `/api/v1/uploads/image|video|document|doc`
- [x] Public/embed namespace reserved: `/api/v1/public/*` (for intentionally public third-party/embed APIs; no CORS). Normal app APIs remain under `/api/v1/*`. Add further public/embed APIs only when intentionally exposed.
- [x] Public/embed legal endpoints: `/api/v1/public/legal/privacy-policy`, `/api/v1/public/legal/terms` (config-driven; non-CORS)
- [x] Admin client-policy notify moved: `/api/v1/admin/client-policy/notify`
- [x] Admin categories moved: `/api/v1/admin/categories` (CRUD + icon-mode)
- [x] Admin video-analytics moved: `/api/v1/admin/video-analytics` (events/summary/overview)
- [x] Reverted app-API `/public/*` splits: categories, marketplaces, products, pages, ads, client-policy, coupons, test-streams, video-analytics ingest, auth restored to `/api/v1/*`
- [x] Full `/api/v1/admin/*` separation for admin-only endpoints (verified by user)
- [x] `/internal/v1/*` namespace + internal service-key guard (`x-internal-service-key`, `INTERNAL_SERVICE_KEY`); placeholder worker/callback endpoints added: `POST /internal/v1/workers/heartbeat`, `POST /internal/v1/callbacks/event`
- [x] Route constants kept only in global/upper-level files (`main.ts`, `app.controller.ts`, `internal/internal.controller.ts`, `monitoring/metrics.controller.ts`); other controllers/routes remain hardcoded by decision
- [x] Deploy-time external config: not applicable until deployment; webhook callback URL/config checklist documented below
