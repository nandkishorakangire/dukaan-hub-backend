import { IsBoolean, IsIn, IsString } from 'class-validator';

export const FEATURE_KEYS = [
  'bulkPricing',
  'rfq',
  'commissions',
  'promotions',
  'returns',
  'creditLimits',
  'campaigns',
  'authorizedSellers',
  'production',
  'dealerNetwork',
  'vendorOnboarding',
] as const;

export const TEMPLATE_KEYS = [
  'brand_store',
  'individual_store',
  'retail_store',
  'manufacturer_store',
  'b2b_store',
  'b2c_store',
  'wholesaler_store',
  'distributor_store',
  'multi_vendor_marketplace',
  'b2b_trading_marketplace',
] as const;

export class UpsertFeaturePermissionDto {
  @IsIn(TEMPLATE_KEYS)
  template_key: string;

  @IsIn(FEATURE_KEYS)
  feature_key: string;

  @IsBoolean()
  enabled: boolean;
}
