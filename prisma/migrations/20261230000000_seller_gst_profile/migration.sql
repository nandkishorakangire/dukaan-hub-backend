-- Seller GST profile: GST registration is optional for small online sellers.
ALTER TABLE "marketplaces" ADD COLUMN "gst_status" TEXT NOT NULL DEFAULT 'unregistered';
ALTER TABLE "marketplaces" ADD COLUMN "seller_gstin" TEXT;
ALTER TABLE "marketplaces" ADD COLUMN "seller_pan" TEXT;
ALTER TABLE "marketplaces" ADD COLUMN "seller_state" TEXT;
ALTER TABLE "marketplaces" ADD COLUMN "gst_enrolment_number" TEXT;
