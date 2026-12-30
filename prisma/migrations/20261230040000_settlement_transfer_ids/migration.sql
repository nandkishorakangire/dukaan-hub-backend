-- Store PA transfer ids so Route transfers can be reconciled/reversed.
ALTER TABLE "settlement_splits" ADD COLUMN "vendor_payout_transfer_id" TEXT;
ALTER TABLE "settlement_splits" ADD COLUMN "platform_payout_transfer_id" TEXT;
