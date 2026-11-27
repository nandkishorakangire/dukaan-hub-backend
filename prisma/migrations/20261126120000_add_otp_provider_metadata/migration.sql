-- Store the provider that delivered an OTP and any provider-side verification reference.
ALTER TABLE "otp_codes" ADD COLUMN IF NOT EXISTS "provider" TEXT;
ALTER TABLE "otp_codes" ADD COLUMN IF NOT EXISTS "provider_reference" TEXT;
