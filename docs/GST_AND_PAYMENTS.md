# GST, TCS, Settlement & Payment-Aggregator Playbook (India)

> Canonical domain doc for DukaanHub (keep the frontend + backend copies in sync).
> Last fact-checked: 30 Dec 2026 against the sources in §9. This is engineering
> guidance, not legal advice — confirm rates/thresholds with the business's CA
> before filing or enabling live money movement.

## 1. Golden rules (never violate)

1. **Never commit or push unless the user explicitly says "commit"/"push" in that turn.** Past over-eager pushes caused real harm. Show `git status` scoped to your files first.
2. **You do not hold third-party money.** Customer payments for sellers must flow through an RBI-authorised Payment Aggregator (PA) escrow / split-settlement API (Razorpay Route etc.). DukaanHub records a ledger (`SettlementSplit`); it does not pool funds in its own bank account.
3. **Never store card data.** No card numbers/CVVs/expiry anywhere (RBI: PAs and merchants may not store customer card credentials; merchants may store only limited tracking data). Use PA hosted checkout/tokens.
4. **PAN and bank details are private.** Never expose in public APIs, list responses, or audit logs. Masked (`••••last4`) owner-only reads only. Values are additionally encrypted at rest (AES-256-GCM via `KYC_ENCRYPTION_KEY` when it is a 64-char hex key) — `src/common/crypto-fields.ts`.
5. **An unregistered seller must never collect GST** as a registered supplier, and TCS is never collected on their sales (but they are reported in GSTR-8, see §4).

## 2. GST registration basics (CGST Act)

| Supply               | Normal threshold   | Special-category states* |
| -------------------- | ------------------ | ------------------------ |
| Services             | ₹20,00,000         | ₹10,00,000               |
| Goods (exclusive)    | ₹40,00,000         | ₹20,00,000               |
| Mixed goods+services | ₹20,00,000 (lower) | ₹10,00,000               |

- *Specified states vary by notification and some have opted for normal thresholds. Code parameterises this (`specialCategoryState` in `src/common/gst.ts`) — do not hard-code a state list without a notification reference.
- **Aggregate turnover is all-India per PAN** — all brands/stores under one PAN count together. Sellers crossing the threshold must apply for registration **within 30 days** (s.25) and cannot collect GST until the GSTIN is issued.
- Exclusively exempt supplies → no registration liability (s.23), but exempt supplies still count in aggregate turnover when mixed with taxable supplies.
- Voluntary registration (s.25) is allowed below threshold; it brings full return/record obligations.
- GST and income tax are separate: below GST threshold ≠ no income tax.

Code: `src/common/gst.ts` (`gstRegistrationThreshold`, `assessGstRegistration`, `indianFinancialYearRange`) — unit-tested in `gst.spec.ts`.

## 3. Unregistered sellers on the marketplace (intra-State only)

Since **1 Oct 2023** (CBIC Notification 37/2023-CT), eligible unregistered sellers may supply **goods intra-State** through an e-commerce operator without GST registration, subject to: within s.22 threshold, PAN, GST-portal enrolment number, supplies only in one State/UT through the operator, and operator reporting in GSTR-8. Inter-State **services** have threshold-based relief; inter-State **goods** do not have this facility.

Project enforcement:

- Seller GST profile is **optional** at onboarding (`gst_status`, `seller_gstin`, `seller_pan`, `seller_state`, `gst_enrolment_number` on Marketplace). Registered ⇒ GSTIN required; GSTIN ⇒ must be registered (enforced in `MarketplacesService.assertGstProfile`).
- **Checkout guard** (`OrdersService.create`): if seller has no GSTIN, order has goods (`listing_type != 'service'`), and buyer state ≠ seller state (both known) → order rejected. Unknown state → not blocked (known limitation).
- Composition-scheme sellers (≤ ₹1.5 cr) are also covered by the waiver — not yet modelled (TODO §8).

## 4. Section 52 TCS — 0.5% (operator collects)

- Rate **0.5%** from **10 Jul 2024** (CBIC Notif. 15/2024-CT + 01/2024-IT): intra-State 0.25% CGST + 0.25% SGST, inter-State 0.5% IGST. The old 1% rate applies only to supplies up to 9 Jul 2024 — older CBIC FAQs quoting 1% are outdated.
- Base = **net value of taxable supplies per GSTIN per month** (taxable value excl. GST itself, minus supplies returned in the same month; floor 0, excess returns do not carry forward).
- Split follows seller-state vs place-of-supply test, not the operator's location.
- Exclusions: exempt supplies, reverse-charge supplies, s.9(5) notified services, operator's own-account sales, and **unregistered enrolment sellers (no TCS, but reported)**.
- Operator deposits TCS + files **GSTR-8 by the 10th of the following month**; corrections stop after 30 Nov following the FY. Seller claims credit: accepts records in GSTR-2X → files statement → credit lands in electronic cash ledger; seller reports operator supplies in GSTR-1 Table 14(a). Unused TCS is refundable via RFD-01 (excess cash-ledger balance).
- Project: per-order snapshot (`net_taxable_value`, `tcs_amount/cgst/sgst/igst`, `is_inter_state` on Order) computed only when `payment_mode=internal` (platform collects) for registered sellers (`calculateTcs`). Taxable value excludes exempt/reverse-charge lines, strips GST from GST-inclusive prices when the product's `gst_rate_percent` is set, and allocates discounts pro-rata. Monthly per-GSTIN GSTR-8 report: `GET /admin/payments/gstr8?month=YYYY-MM&format=csv|json` (admin UI has a download button).

## 5. Settlement split ledger (escrow flow)

Money flow: customer → PA escrow → split by PA (commission + GST on commission to platform, TCS withheld to operator ledger, remainder to vendor bank). DukaanHub only records the intended split:

`SettlementSplit` (one per order, unique `idempotency_key = order:<id>:settlement`):
`vendor_payout`, `platform_commission`, `commission_gst`, `tcs_withheld`, `pa_gateway_fee`, `status: pending|recorded|reversed`.

- Created via upsert inside the payment-confirmation transaction (both `PaymentsService.confirm` and webhook `applyPaymentEvent`).
- Refunds: partial → amounts pro-rated; full → `reversed` with zeroed amounts (`reverseSettlementForRefunds`, used by refund sync + admin mark-refunded).
- Rates from app settings `platform_commission_percent`, `commission_gst_percent` (unset = 0; 18% GST-on-commission default only when commission > 0).
- **Implemented, enabled by default (gated per vendor/account):** after payment confirmation, `maybeDispatchRazorpaySplit` POSTs Razorpay Route transfers from the captured payment: (1) `vendor_payout` to the vendor's `provider_account_id` (if present), and (2) `platform_commission + commission_gst + tcs_withheld` to the platform Route account (`platform_route_account_id` setting, if present). Each side is idempotent (skipped when its transfer id is already stored) and the ledger row becomes `dispatched` when all configured sides are done. Admin setting `razorpay_route_enabled=false` disables it globally. Transfer ids (`vendor_payout_transfer_id`, `platform_payout_transfer_id`) are stored for reconciliation/reversal.
- **Refunds:** the ledger is pro-rated/reversed on refunds (`reverseSettlementForRefunds`), and dispatched Route transfers are reversed proportionally via `POST /v1/transfers/:id/reversals` (best-effort) for the refunded delta.
- **PA gateway fee:** captured from the Razorpay payment webhook entity (`fee` + `tax`, paise) when present and stored as `pa_gateway_fee` (and deducted from the vendor payout calculation). If the PA does not report a fee, it remains 0.
- **Gateways:** Razorpay (primary; behind local rails; Route for splits; international cards in 160+ currencies / 180+ countries require enabling international payments on the account — settlement per Razorpay's schedule, typically T+7 business days for international cards). PayU (second, explicit `payu` provider; India-based, international cards Visa/Mastercard/Amex in 150+ countries / 135+ currencies): hosted-form intent + SHA-512 response-hash webhook (`POST /webhooks/v1/payments/payu`), refunds manual-record only. Admin setting `default_payment_gateway` (`razorpay|payu`) routes local rails through PayU when chosen. "PA approval" = the payment aggregator's merchant/KYC approval that activates features (Route linked accounts, international payments, RazorpayX) on the merchant account — until approved, those features stay dormant/skipped.

## 6. Vendor KYC (`VendorTaxProfile`, private)

Fields: legal name, entity type (individual/proprietorship/pvt_ltd/llp/partnership/company), PAN, bank account, IFSC, state code, GSTIN, enrolment number. One per marketplace.

- API: `GET/PUT /marketplaces/:id/vendor-tax-profile` (owner/admin only, masked `••••last4` on read).
- Audit logs record field _presence only_, never values.
- PAN also lives on Marketplace (`seller_pan`, stripped from all public marketplace reads; kept only on owner `mine`/create/update responses).

## 7. Payments security & idempotency

- **Webhooks are the source of truth** for payment state (never frontend redirects). Razorpay webhooks: signature-verified + `WebhookEventLog` unique `(provider, event_id)` with received→processing→processed/ignored states; stuck logs reprocess, finished duplicates ack-only. Internal webhook: HMAC-verified, status re-checked under row lock.
- `Payment.reference` is unique; settlement writes are upserts on a unique key — duplicate deliveries cannot double-record payouts.
- Saved payment methods store PA tokens/references only (no card data).
- Before PA live activation, the website must publicly link: Terms of Service, Privacy Policy, Refund/Cancellation Policy, Shipping/Delivery Policy, Contact/Grievance Officer. In-app pages exist at `/legal/terms|privacy|refund-policy|shipping-policy|contact` (linked from checkout); content is admin-editable via `legal_*_content` settings with `{{variable}}` substitution (§8), blank = bundled default. Invoice naming: marketplace sales are invoiced by the **seller** (their GSTIN or enrolment identity); `legal_entity_name`/`legal_trading_name` are for DukaanHub's own platform/commission invoices and legal pages. Refund timeline shown on the refund page comes from the `refund_timeline_business_days` setting (default seeded `5-7 business days`).

## 8. TODO / known gaps (prioritised)

Done since first version: GSTR-8 monthly report (`GET /admin/payments/gstr8`, CSV+JSON, admin UI button); product tax flags (`gst_rate_percent`, `is_gst_exempt`, `is_reverse_charge`) feeding exact taxable value, with undeclared-rate (0%) products kept but badged "GST not declared — review" in seller UI (better than blocking: legacy catalogue stays valid, sellers/admins triage the badge list); composition-scheme status; public legal pages (`/legal/terms|privacy|refund-policy|shipping-policy|contact`, linked from checkout) whose text is **fully admin-editable** (`legal_*_content` settings with `{{support_email}}`, `{{support_phone}}`, `{{entity_name}}`, `{{trading_name}}`, `{{refund_timeline}}` variables; blank = bundled default, seeded dummy support/entity values are placeholders to replace in Admin); field encryption (`src/common/crypto-fields.ts`, AES-256-GCM when `KYC_ENCRYPTION_KEY` is a 64-char hex key, plaintext passthrough otherwise; dev key is set, production key must be rotated before deploy); seller-declared `is_special_category_state`; Razorpay Route dispatch for vendor payout **and** platform commission+GST+TCS (enabled by default, gated on `razorpay_route_enabled`, per-vendor `provider_account_id`, and `platform_route_account_id` setting), with transfer ids stored and proportional reversal on refunds; `pa_gateway_fee` captured from Razorpay webhook fee/tax when present; PayU gateway; penny-drop endpoint + seller UI (best-effort RazorpayX).

**Advice on CA-deferred items (pre-production):** keep seller-declared special-category toggle (admin can correct per seller later); get CA/CS review of legal copy before PA live activation; DukaanHub-as-operator registering for GST/GSTR-8 calendar is a business decision to configure in Admin settings once live — the app already tracks due dates.

Remaining:

1. Assign `provider_account_id` per vendor after PA KYC approval (no admin UI yet); set `platform_route_account_id` in Admin Settings for the platform/operator linked account. RazorpayX penny-drop needs RazorpayX activation (else status 'skipped').
2. GSTR-8 report approximates same-month returns pro-rata from refund totals; invoice-level (no./date) reporting not yet modelled.
3. Rule 14B (from 1 Nov 2026): extra-state warehouse GSTIN registrations via ECOs — only relevant if DukaanHub later offers warehousing.
4. Legal page copy should get a final CA/CS review before PA live activation; support contacts come from public settings (`support_email`/`support_phone`).

## 9. Sources (fact-check, 30 Dec 2026)

- PROGST, Section 52 TCS guide — **verified**: 0.5% from 10 Jul 2024 (Notif. 15/2024-CT, 01/2024-IT), per-GSTIN monthly netting, GSTR-8/2X/Table 14(a), 37/2023-CT enrolment reporting, 30 Nov correction deadline, Rule 14B.
- RBI clarification circular (CO.DPSS.POLC.No.S33/02-14-008/2020-2021) — **verified**: marketplace using a PA = merchant (not a PA); no card-credential storage by PA/merchant; escrow + T+0/T+1 settlement after PA receives funds.
- Financial Express (GST Council 48th meeting) — **verified**: intra-State unregistered-goods waiver from 1 Oct 2023 with conditions.
- Column Circle GST article — background corroboration of thresholds/conditions.
- CBIC TCS FAQ PDF (2018) — **outdated rate (1%)**, do not use for rates.
- Terra Insight / Drema AI / RBI notification page (Id=11822) — **could not be fetched** at review time (transport/decode errors, homepage shell); re-verify before relying on them.
- Razorpay docs (International Payments; Route; RazorpayX account validation) — **verified via search excerpts, 30 Dec 2026**: international cards 160+ currencies/180+ countries (activation via Razorpay support), Route linked-account transfers API `POST /v1/payments/:id/transfers`, penny-drop validation `POST /v1/fund_accounts/validations` type `pennydrop`.
- PayU India pages/docs — **verified via search excerpts, 30 Dec 2026**: India-based gateway, international Visa/Mastercard/Amex in 150+ countries, 135+ currencies.

## 10. Research protocol & knowledge maintenance

Agents must keep this doc current (full protocol in each repo's `AGENTS.md`):

- **Research before coding** whenever rates, dates, thresholds, gateway APIs or regulations are involved. Primary sources first (CBIC, GST Council, GST portal, RBI, Razorpay/Cashfree docs); blogs/AI answers are pointers, never sources.
- **Tools:** `websearch`/`webfetch`; **browse** skill (`browse:browse`) drives the user's real browser (their logins) — load it before first browser use, snapshot→act→verify, hand off login/2FA/payment steps, pace sensitive sites, close opened tabs. Use it for interactive/login pages and for other AI providers' web UIs (Gemini/ChatGPT/Perplexity/DeepSeek) when the user wants a second opinion.
- **No direct AI-provider API bridge exists in this harness.** Pasted output from other models is welcome but is treated as unverified claims to fact-check (the Gemini review behind §1–7 is the model example).
- **Record:** date-stamp every fact-check, maintain §9's sources table, mark unfetched items **unverified**, never invent page contents/rates/outcomes. On conflict, newest primary notification wins — note it.
- **Update in the same change set:** code + this doc + `AGENTS.md` if a standing rule changed; cite the notification/circular next to every regulatory figure in code.
