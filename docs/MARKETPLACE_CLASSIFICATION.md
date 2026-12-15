# Marketplace classification

Marketplaces are classified along **independent dimensions** (not one
mutually-exclusive type), with **business-facing templates** as presets over
those dimensions. Implementation: `Marketplace` columns in
`prisma/schema.prisma`, presets in the frontend
`src/lib/marketplaceClassification.ts`, feature flags derived from the
dimensions in `marketplaceFeatures()`.

## Dimensions (stored on `marketplaces`)

| Field               | Values                                                            |
| ------------------- | ----------------------------------------------------------------- |
| `category`          | Store category string (Grocery, Fashion, Services, …) — pre-existing |
| `ownership`         | `brand` · `individual` · `company` · `cooperative`              |
| `operation`         | `self_operated` · `platform_operated` · `managed`               |
| `seller_model`      | `single_vendor` · `multi_vendor`                                |
| `business_model`    | `manufacturer` · `brand` · `retailer` · `wholesaler` · `distributor` · `trader` |
| `customer_segment`  | `b2b` · `b2c` · `c2c` · `b2b2c`                                   |
| `transaction_model` | `direct` · `bulk` · `rfq` · `auction` · `subscription`          |
| `sales_channel`     | `online` · `offline` · `omnichannel`                            |
| `template`          | One of the 10 template keys below, or null (e.g. Services)       |

Defaults for legacy rows: company / self-operated / single-vendor / retailer /
b2c / direct / online.

## Templates (creation-screen presets)

| Template                     | Ownership | Operation | Seller model | Business model | Customers | Transactions |
| ---------------------------- | --------- | --------- | ------------ | -------------- | --------- | ------------ |
| `brand_store`                | brand     | self      | single       | brand          | b2b2c     | direct       |
| `individual_store`           | individual| self      | single       | retailer       | b2c       | direct       |
| `retail_store`               | company   | self      | single       | retailer       | b2c       | direct       |
| `manufacturer_store`         | company   | self      | single       | manufacturer   | b2b       | bulk         |
| `b2b_store`                  | company   | self      | single       | manufacturer   | b2b       | bulk         |
| `b2c_store`                  | company   | self      | single       | brand          | b2c       | direct       |
| `wholesaler_store`           | company   | self      | single       | wholesaler     | b2b       | bulk         |
| `distributor_store`          | company   | self      | single       | distributor    | b2b       | bulk         |
| `multi_vendor_marketplace`   | company   | platform  | multi        | trader         | b2b2c     | direct       |
| `b2b_trading_marketplace`    | company   | platform  | multi        | trader         | b2b       | rfq          |

All templates use `sales_channel = online` by default; dimensions remain
independently editable via the marketplace update API.

## Feature gating (`marketplaceFeatures`, frontend)

Derived flags used to personalize dashboards/surfaces:

- `bookings` — `category = Services` (vendor Bookings tab visibility)
- `bulkPricing` — wholesaler/distributor/manufacturer, or bulk/RFQ transactions
- `rfq` — RFQ transaction model or B2B trading template
- `commissions` / `vendorOnboarding` — multi-vendor seller model
- `promotions`, `returns` — consumer-facing segments (b2c / b2b2c)
- `creditLimits`, `dealerNetwork` — wholesaler/distributor business models
- `campaigns`, `authorizedSellers` — brand ownership/business model
- `production` — manufacturer business model

## Feature-permission matrix

Derived flags can be overridden per template in the `feature_permissions`
table (admin-editable at **Admin → Feature Permissions**; public read at
`GET /feature-permissions`). Stored rows win over derived defaults in
`marketplaceFeatures()`; `bookings` stays category-derived (`Services`).
Seed creates the enabled rows matching each template preset’s derived flags.

## Where it’s set / shown

- **Vendor onboarding** (`add-marketplace`): template chips under category;
  selecting a template sends its preset dimensions on create.
- **Vendor manage → Store tab:** “Marketplace type” card to switch template
  (rewrites dimension presets), read current dimension values, and edit
  individual dimensions via chips.
- **Admin marketplace detail:** classification card with template chips and
  per-dimension chip editors (immediate save).
- **Admin:** template label in marketplace list meta; full dimension rows in
  marketplace detail.
- **Storefront:** template label in the marketplace header meta line.
- **Seed:** demo marketplaces carry their templates/dimensions
  (e.g. FreshBake = `manufacturer_store`, PaperNest = `wholesaler_store` +
  bulk, QuickFix Services = trader with no template).
