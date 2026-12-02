-- Added so DukaanHub owns reusable instrument references instead of a gateway UI.
ALTER TABLE "saved_payment_methods"
  ADD COLUMN "gateway" TEXT,
  ADD COLUMN "gateway_token" TEXT;
