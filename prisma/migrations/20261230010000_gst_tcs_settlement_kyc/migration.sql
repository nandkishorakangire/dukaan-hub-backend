-- Section 52 TCS snapshot on orders
ALTER TABLE "orders" ADD COLUMN "net_taxable_value" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "orders" ADD COLUMN "tcs_amount" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "orders" ADD COLUMN "tcs_cgst" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "orders" ADD COLUMN "tcs_sgst" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "orders" ADD COLUMN "tcs_igst" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "orders" ADD COLUMN "is_inter_state" BOOLEAN NOT NULL DEFAULT false;

-- Escrow split-settlement ledger (one per order, idempotent)
CREATE TABLE "settlement_splits" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "payment_id" UUID,
    "idempotency_key" TEXT NOT NULL,
    "vendor_payout" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "platform_commission" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "commission_gst" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "tcs_withheld" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "pa_gateway_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "settlement_splits_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "settlement_splits_order_id_key" ON "settlement_splits"("order_id");
CREATE UNIQUE INDEX "settlement_splits_idempotency_key_key" ON "settlement_splits"("idempotency_key");
CREATE INDEX "settlement_splits_payment_id_idx" ON "settlement_splits"("payment_id");
ALTER TABLE "settlement_splits" ADD CONSTRAINT "settlement_splits_order_id_fkey"
    FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "settlement_splits" ADD CONSTRAINT "settlement_splits_payment_id_fkey"
    FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Private vendor KYC for PA onboarding (never exposed publicly)
CREATE TABLE "vendor_tax_profiles" (
    "id" UUID NOT NULL,
    "marketplace_id" UUID NOT NULL,
    "legal_name" TEXT,
    "entity_type" TEXT,
    "pan" TEXT,
    "bank_account_number" TEXT,
    "ifsc" TEXT,
    "state_code" TEXT,
    "seller_gstin" TEXT,
    "gst_enrolment_number" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "vendor_tax_profiles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "vendor_tax_profiles_marketplace_id_key" ON "vendor_tax_profiles"("marketplace_id");
ALTER TABLE "vendor_tax_profiles" ADD CONSTRAINT "vendor_tax_profiles_marketplace_id_fkey"
    FOREIGN KEY ("marketplace_id") REFERENCES "marketplaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
