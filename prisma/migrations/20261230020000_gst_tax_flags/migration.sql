-- Product GST classification + seller special-category flag
ALTER TABLE "products" ADD COLUMN "gst_rate_percent" DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE "products" ADD COLUMN "is_gst_exempt" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "products" ADD COLUMN "is_reverse_charge" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "marketplaces" ADD COLUMN "is_special_category_state" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "vendor_tax_profiles" ADD COLUMN "provider_account_id" TEXT;
