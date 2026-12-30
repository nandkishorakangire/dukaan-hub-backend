# AGENTS.md — DukaanHub Backend (canonical guide for AI agents)

Read this first, then `docs/GST_AND_PAYMENTS.md` for payments/GST rules. Keep both updated when behaviour changes.

## Golden rules

1. **Never commit or push unless the user explicitly asks in that turn.** Stage only your own files; many unrelated dirty files may exist — never stash/reset/revert them broadly, never `git checkout --` user work.
2. Use native `edit`/`write` tools for file changes — never ad-hoc Python/shell scripts for text replacement.
3. Prefer MCP tools when available (see session MCP instructions); fall back to shell only on MCP failure.
4. Verify before claiming done: `npx tsc --noEmit --pretty false` (run in background if slow; don't poll repeatedly). Run related `*.spec.ts` via the project's jest when touching logic.
5. Keep changes minimal and consistent with surrounding style. No drive-by refactors.

## Research protocol (keeping knowledge current)

When a task depends on external facts — law/tax rates, payment-gateway/RBI rules, library or API behaviour, market practice — **research before coding; never rely on memory for rates, dates or legal thresholds**:

1. Prefer primary sources: CBIC/GST Council/GST portal, RBI circulars, official docs (Razorpay/Cashfree), statute text. Secondary blogs/news only as pointers, then verify against the primary source.
2. Tools available in this harness: `websearch`/`webfetch` for articles/docs; the **browse** skill (`browse:browse` — drives the user's real browser with their logins; load it before first browser use, snapshot→act→verify, hand off logins/2FA/payment steps to the user, pace requests on sensitive sites, close tabs you opened). Use browse when a page needs interaction/login or when the user offers a logged-in tab (e.g. Perplexity/Gemini/ChatGPT/DeepSeek web UIs).
3. There is **no direct API bridge to other AI providers** in this harness. You may open their public web UIs via browse (user stays responsible for their accounts/credentials; never enter credentials you weren't given), or — often better — ask the user to paste the other model's output, then treat it as **unverified claims to fact-check**, exactly as was done with the Gemini GST/payment review (see `docs/GST_AND_PAYMENTS.md` §9–10).
4. Record findings: date-stamp (`Fact-checked: <date>`), keep a sources table in the relevant doc, mark anything you could not fetch as **unverified** (never invent contents, rates or outcomes). If sources conflict, prefer the primary/newer notification and say so in the doc.
5. After research changes behaviour, update the domain doc + this file in the **same change set**, and re-run type checks/tests. Regulatory figures (thresholds, TCS %, due dates) must cite their notification/circular in code comments.

## Repo map

- NestJS + Prisma (Postgres). Entry: `src/main.ts`, modules under `src/<domain>/` (orders, payments, marketplaces, settings, admin...).
- Schema: `prisma/schema.prisma`; migrations in `prisma/migrations/<timestamp>_<name>/migration.sql`. After schema edits: `npx prisma generate`, add a hand-written migration (repo practice), never edit applied migrations.
- `DbService` (`src/db/db.service.ts`) is the generic Prisma accessor used by services (`findMany/findOne/create/updateOne/upsert/aggregate/groupBy/transaction`). Data-arg objects are often cast `as any` — follow local patterns.
- Settings: `src/settings/settings.service.ts` — allowlisted keys only; public keys subset exposed via public settings. Add new keys to both lists deliberately.

## Domain invariants (payments/GST — see docs/GST_AND_PAYMENTS.md)

- TCS: Section 52 **0.5%** (0.25+0.25 intra / 0.5 IGST inter) on net taxable value, only when platform collects (`payment_mode=internal`) for GST-registered sellers. Unregistered enrolment sellers: no TCS, still GSTR-8-reported.
- Unregistered sellers: goods intra-State only — checkout guard in `OrdersService.create`.
- `SettlementSplit` ledger is written idempotently inside payment-confirmation transactions and reversed/pro-rated on refunds. **Never move real money outside a PA escrow/split API.**
- PAN/bank data: private only. Strip `seller_pan` from public marketplace reads (`withoutPan` in marketplaces.service), mask VendorTaxProfile reads, never audit-log values.
- Webhooks are source of truth; duplicate deliveries must be safe (`WebhookEventLog` unique provider+event, `Payment.reference` unique, settlement upsert). No card data storage, ever.
- GST helpers live in `src/common/gst.ts` (thresholds, TCS, FY, due dates) with `gst.spec.ts` — extend tests when rules change.

## Conventions

- DTOs: class-validator + class-transformer (uppercase/trim transforms for GSTIN/PAN). Cross-field rules (e.g. GST status vs GSTIN) enforced in service with `BadRequestException`.
- Public endpoints marked `@Public()`; ownership via `assertOwned`/admin checks. Audit significant mutations with `AuditService` — values only when non-sensitive.
- Money: `Decimal(12,2)` in Prisma; compare with small epsilon in services; round TCS/commission to 2dp.
