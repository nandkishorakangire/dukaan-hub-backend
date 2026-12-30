-- PayU as an additional explicit payment provider (India-based, international-capable)
ALTER TYPE "PaymentProvider" ADD VALUE 'payu';

-- Penny-drop bank verification state on vendor KYC profiles
ALTER TABLE "vendor_tax_profiles" ADD COLUMN "bank_verification_status" TEXT NOT NULL DEFAULT 'unverified';
ALTER TABLE "vendor_tax_profiles" ADD COLUMN "bank_verified_at" TIMESTAMP(3);
