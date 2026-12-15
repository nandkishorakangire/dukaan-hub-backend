# Seller delivery time & status-change tracking

Sellers state how long they need to deliver; the promise is snapshotted onto
each order and every status/payment change is recorded with **who** made it
and **when**, so timely delivery can be verified accurately after the fact.

## Where the seller sets the time

| Level       | Field                          | Set in                                                        |
| ----------- | ------------------------------ | ------------------------------------------------------------- |
| Store       | `marketplaces.delivery_eta_minutes` | Vendor onboarding (Hours step), vendor manage → Store tab (“Delivery time”) |
| Per listing | `products.delivery_eta_minutes`     | Vendor product form (“Delivery time (minutes)”); blank = store default |

Range: 5–10080 minutes (optional). Service listings don’t carry a delivery
ETA (they use `duration_minutes` + bookings instead).

## How the promise is computed (`OrdersService.create`)

At order creation the effective ETA is the **maximum** per-line product ETA,
falling back to the marketplace ETA when no line sets one. The order stores:

- `orders.promised_by_at` = `created_at + ETA` (snapshot — later seller edits
  don’t change existing orders’ promises)
- `orders.delivered_at` = set when the seller marks the order delivered

## Status-change audit trail (`order_status_history`)

Every transition appends a row: `status`, `payment_status`, `actor_id`,
`actor_role` (`buyer` / `seller` / `admin` / `system`), `actor_name`, `note`,
`created_at`. Recorded on:

- order placed (buyer), seller status changes, buyer/seller/admin
  cancellation (with reason), buyer delivery-address updates
- payment confirmations (buyer/seller/admin) and payment webhooks (system),
  refund-driven payment-status syncs

Orders API responses include `status_history` (oldest first) plus
`promised_by_at` / `delivered_at`.

## UI

- **Buyer:** product/storefront ETA chips (“Delivery in ~45 min”), checkout
  seller-time note, orders-list promise badge (on track / due soon / overdue /
  delivered on time / late), order detail hero promise line, timestamped
  timeline steps (with actor), and the delivery-tracker card (promise +
  full who/when history).
- **Seller:** store + product ETA editors; order detail shows promised-by,
  promise state, per-item ETAs, and the same tracker card.
- Helpers: frontend `src/lib/deliveryEta.ts`
  (`formatEtaMinutes`, `effectiveEtaMinutes`, `deliveryPromiseInfo`),
  component `src/components/orders/OrderDeliveryTracker.tsx`.

## Applying / seeding

```bash
npx prisma migrate deploy   # 20261215200000_add_delivery_eta_and_order_history
npx prisma generate
npm run prisma:seed         # demo store ETAs (Grocery 45m, Food 60m, …),
                            # Basmati Rice 90m / Tea 30m overrides, and
                            # promised/delivered/history backfill for the
                            # two demo orders
```
