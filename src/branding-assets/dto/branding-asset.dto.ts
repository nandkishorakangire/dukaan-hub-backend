import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export enum BrandingAssetKindDto {
  icon = 'icon',
  splash = 'splash',
  adaptive_foreground = 'adaptive_foreground',
  favicon = 'favicon',
}

export enum BrandingAssetStatusDto {
  draft = 'draft',
  published = 'published',
  archived = 'archived',
}

export class ListBrandingAssetsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(BrandingAssetKindDto)
  kind?: BrandingAssetKindDto;

  @IsOptional()
  @IsEnum(BrandingAssetStatusDto)
  status?: BrandingAssetStatusDto;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  festival?: string;
}

export class CreateBrandingAssetDto {
  @IsEnum(BrandingAssetKindDto)
  kind!: BrandingAssetKindDto;

  @IsString()
  @MaxLength(140)
  label!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  festival?: string;

  @IsOptional()
  @IsEnum(BrandingAssetStatusDto)
  status?: BrandingAssetStatusDto;

  @IsOptional()
  @IsUUID()
  asset_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300000)
  svg_source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000000)
  content?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  mime_type?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  size?: number;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class UpdateBrandingAssetDto {
  @IsOptional()
  @IsString()
  @MaxLength(140)
  label?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  festival?: string;

  @IsOptional()
  @IsEnum(BrandingAssetStatusDto)
  status?: BrandingAssetStatusDto;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300000)
  svg_source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000000)
  content?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  mime_type?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  size?: number;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

/** Render an SVG source to PNG and register it as a new artwork version. */
export class RenderBrandingAssetDto {
  @IsString()
  @MaxLength(300000)
  svg!: string;

  @IsEnum(BrandingAssetKindDto)
  kind!: BrandingAssetKindDto;

  @IsString()
  @MaxLength(140)
  label!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  festival?: string;

  @IsOptional()
  @IsEnum(BrandingAssetStatusDto)
  status?: BrandingAssetStatusDto;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(16)
  width?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(16)
  height?: number;
}

/** Multipart-friendly list of branding asset ids (repeated fields or CSV). */
export class SetReleaseBrandingAssetsDto {
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (Array.isArray(value)) return value.flatMap((v) => String(v).split(','));
    return String(value)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  })
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  branding_asset_ids?: string[];
}
