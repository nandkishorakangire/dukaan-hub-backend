import { AdMediaType } from '@prisma/client';
import { PartialType, OmitType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export class CreateAdDto {
  /** Omit for a platform-wide ad (admin only). */
  @IsOptional()
  @IsUUID()
  marketplace_id?: string;

  @IsString()
  @MaxLength(140)
  title: string;

  /** Ordered media items for the ad; the first item is the primary media. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUrl({ require_tld: false }, { each: true })
  @MaxLength(2048, { each: true })
  media_urls?: string[];

  /** Preferred: upload via /uploads, then pass MediaAsset ids here. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  media_asset_ids?: string[];

  /** Media kind. Status ads wait for play and run their list inside one tile. */
  @IsOptional()
  @IsEnum(AdMediaType)
  media_type?: AdMediaType;

  /** Single front-facing carousel image for this ad. */
  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  poster_url?: string;

  @IsOptional()
  @IsUUID()
  poster_asset_id?: string;

  /** Thumbnails for media_urls items, in the same order; used by the player. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUrl({ require_tld: false }, { each: true })
  @MaxLength(2048, { each: true })
  thumbnail_urls?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  thumbnail_asset_ids?: string[];

  /** Landscape/portrait hint for fullscreen. Probed from the video when omitted. */
  @IsOptional()
  @IsIn(['landscape', 'portrait'])
  video_orientation?: 'landscape' | 'portrait';

  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  link_url?: string;

  /** Optional category/section targeting (null = global). */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string;

  /** Placement hint (home_hero, section_banner, brand_promo, etc). */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  placement?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sort_order?: number;

  /** Per-item timer for image media; video fallback uses the carousel default. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(500)
  duration_ms?: number;

  @IsOptional()
  @IsBoolean()
  pausable?: boolean;

  @IsOptional()
  @IsBoolean()
  auto_play?: boolean;

  @IsOptional()
  @IsBoolean()
  show_sound_control?: boolean;

  @IsOptional()
  @IsBoolean()
  muted?: boolean;

  @IsOptional()
  @IsDateString()
  starts_at?: string;

  @IsOptional()
  @IsDateString()
  ends_at?: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  /** Seller-paid placement. Only admins can raise spend/limits beyond demo values. */
  @IsOptional()
  @IsBoolean()
  is_sponsored?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  payment_status?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  budget_cents?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  spent_cents?: number;
}

export class UpdateAdDto extends PartialType(OmitType(CreateAdDto, ['marketplace_id'] as const)) {}

export class ListAdsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  marketplace_id?: string;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true' || value === '1') return true;
    if (value === false || value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsEnum(AdMediaType)
  media_type?: AdMediaType;
}

/** Startup status stories only; capped server-side to keep app-opening fast. */
export class ListStoryAdsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  marketplace_id?: string;
}

export class CreatePreAppAdDto {
  @IsOptional()
  @IsString()
  @MaxLength(140)
  title?: string;

  @IsString()
  @MaxLength(2048)
  media_url!: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  media_type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  sponsor_name?: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  link_url?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  skip_after_ms?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  frequency?: string;

  @IsOptional()
  @IsBoolean()
  is_system?: boolean;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @IsOptional()
  @IsDateString()
  starts_at?: string;

  @IsOptional()
  @IsDateString()
  ends_at?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sort_order?: number;
}

export class UpdatePreAppAdDto extends PartialType(CreatePreAppAdDto) {}

export class ListPreAppAdsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true' || value === '1') return true;
    if (value === false || value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean()
  active?: boolean;
}
