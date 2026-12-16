-- ACID hardening: optimistic product versioning, transactional outbox, booking overlap guard.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Optimistic-lock version for products (stale seller edits must conflict with
-- concurrent order stock decrements instead of silently overwriting them).
ALTER TABLE "products" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

-- Transactional outbox (write in the same tx as business changes; relay at-least-once).
CREATE TABLE "outbox_events" (
    "id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" TEXT,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "sent_at" TIMESTAMP(3),

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "outbox_events_status_created_at_idx" ON "outbox_events"("status", "created_at");

-- DB backstop: no overlapping pending/confirmed bookings for the same product.
-- (App also locks per product; this prevents races that slip past.)
ALTER TABLE "service_bookings"
  ADD CONSTRAINT "service_bookings_no_overlap"
  EXCLUDE USING gist (
    "product_id" WITH =,
    tstzrange("scheduled_at", "end_at", '[)') WITH &&
  )
  WHERE ("status" IN ('pending', 'confirmed'));