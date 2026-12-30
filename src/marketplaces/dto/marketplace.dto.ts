import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PartialType } from '@nestjs/swagger';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { GSTIN_RE, PAN_RE } from '../../common/gst';

export class MarketplaceTimingDto {
  @IsString()
  @MaxLength(40)
  day: string;

  @ValidateIf((timing: MarketplaceTimingDto) => !timing.closed)
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'open must be HH:MM (24h)' })
  open: string;

  @ValidateIf((timing: MarketplaceTimingDto) => !timing.closed)
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'close must be HH:MM (24h)' })
  close: string;

  @IsOptional()
  @IsBoolean()
  closed?: boolean;
}

export class CreateMarketplaceDto {
  @IsString()
  @Length(2, 120)
  name: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'slug must be kebab-case' })
  @MaxLength(80)
  slug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  logo_url?: string;

  @IsOptional()
  @IsUUID()
  logo_asset_id?: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  banner_url?: string;

  @IsOptional()
  @IsUUID()
  banner_asset_id?: string;

  @IsOptional()
  @IsArray()
  @IsUrl({ require_tld: false }, { each: true })
  images?: string[];

  /** Preferred: upload via /uploads, then pass MediaAsset ids here. */
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  image_asset_ids?: string[];

  /** Optional carousel videos (remote URLs). */
  @IsOptional()
  @IsArray()
  @IsUrl({ require_tld: false }, { each: true })
  videos?: string[];

  /** Preferred: upload via /uploads, then pass MediaAsset ids here. */
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  video_asset_ids?: string[];

  /** Orientation per video URL; empty entries are probed from the video. */
  @IsOptional()
  @IsArray()
  @IsIn(['landscape', 'portrait', ''], { each: true })
  video_orientations?: ('' | 'landscape' | 'portrait')[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  amenities?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @IsOptional()
  @IsIn([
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
  ])
  template?: string;

  @IsOptional()
  @IsIn(['brand', 'individual', 'company', 'cooperative'])
  ownership?: string;

  @IsOptional()
  @IsIn(['self_operated', 'platform_operated', 'managed'])
  operation?: string;

  @IsOptional()
  @IsIn(['single_vendor', 'multi_vendor'])
  seller_model?: string;

  @IsOptional()
  @IsIn(['manufacturer', 'brand', 'retailer', 'wholesaler', 'distributor', 'trader'])
  business_model?: string;

  @IsOptional()
  @IsIn(['b2b', 'b2c', 'c2c', 'b2b2c'])
  customer_segment?: string;

  @IsOptional()
  @IsIn(['direct', 'bulk', 'rfq', 'auction', 'subscription'])
  transaction_model?: string;

  @IsOptional()
  @IsIn(['online', 'offline', 'omnichannel'])
  sales_channel?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(10080)
  delivery_eta_minutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MarketplaceTimingDto)
  timings?: MarketplaceTimingDto[];

  @IsOptional()
  @IsString()
  @MaxLength(120)
  upi_id?: string;

  /** Optional: small online sellers may lawfully remain unregistered. */
  @IsOptional()
  @IsIn(['unregistered', 'registered', 'composition'])
  gst_status?: string;

  /** Seller-declared special-category-state status (lower thresholds apply). */
  @IsOptional()
  @IsBoolean()
  is_special_category_state?: boolean;

  @IsOptional()
  @Transform(({ value }: { value: string }) =>
    typeof value === 'string' ? value.toUpperCase().trim() : value,
  )
  @Matches(GSTIN_RE, { message: 'seller_gstin must be a valid 15-character GSTIN' })
  seller_gstin?: string;

  @IsOptional()
  @Transform(({ value }: { value: string }) =>
    typeof value === 'string' ? value.toUpperCase().trim() : value,
  )
  @Matches(PAN_RE, { message: 'seller_pan must be a valid PAN (e.g. ABCDE1234F)' })
  seller_pan?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  seller_state?: string;

  /** GST-portal enrolment number used by eligible unregistered marketplace sellers. */
  @IsOptional()
  @IsString()
  @MaxLength(30)
  gst_enrolment_number?: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  payment_qr_url?: string;

  @IsOptional()
  @IsUUID()
  payment_qr_asset_id?: string;

  @IsOptional()
  @IsBoolean()
  accepts_internal_payments?: boolean;

  /** Unpublished storefronts stay reachable by link but disappear from listings. */
  @IsOptional()
  @IsBoolean()
  is_published?: boolean;

  @IsOptional()
  @IsBoolean()
  accepts_cod?: boolean;

  /** Admin-only in practice; service enforces. */
  @IsOptional()
  @IsBoolean()
  is_featured?: boolean;
}

export class UpdateMarketplaceDto extends PartialType(CreateMarketplaceDto) {}

/**
 * Private vendor KYC for payment-aggregator split-settlement onboarding.
 * Owner-only; PAN/bank values are masked on read and never audit-logged.
 */
export class VendorTaxProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  legal_name?: string;

  @IsOptional()
  @IsIn(['individual', 'proprietorship', 'pvt_ltd', 'llp', 'partnership', 'company'])
  entity_type?: string;

  @IsOptional()
  @Transform(({ value }: { value: string }) =>
    typeof value === 'string' ? value.toUpperCase().trim() : value,
  )
  @Matches(PAN_RE, { message: 'pan must be a valid PAN (e.g. ABCDE1234F)' })
  pan?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{9,18}$/, { message: 'bank_account_number must be 9-18 digits' })
  bank_account_number?: string;

  @IsOptional()
  @Transform(({ value }: { value: string }) =>
    typeof value === 'string' ? value.toUpperCase().trim() : value,
  )
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, { message: 'ifsc must be a valid IFSC (e.g. SBIN0123456)' })
  ifsc?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  state_code?: string;

  @IsOptional()
  @Transform(({ value }: { value: string }) =>
    typeof value === 'string' ? value.toUpperCase().trim() : value,
  )
  @Matches(GSTIN_RE, { message: 'seller_gstin must be a valid 15-character GSTIN' })
  seller_gstin?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  gst_enrolment_number?: string;

  /** PA linked-account id assigned after KYC approval (e.g. Razorpay Route). */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  provider_account_id?: string;
}

export class ListMarketplacesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true' || value === '1') return true;
    if (value === false || value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean()
  featured?: boolean;

  @IsOptional()
  @IsIn(['trend', 'rating', 'newest', 'name', 'distance'])
  sort?: 'trend' | 'rating' | 'newest' | 'name' | 'distance';

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(500)
  radiusKm?: number;
}
