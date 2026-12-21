import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export enum AppReleasePlatformDto {
  android = 'android',
  ios = 'ios',
  web = 'web',
}

export enum AppReleaseStatusDto {
  draft = 'draft',
  published = 'published',
  archived = 'archived',
}

export enum AppReleaseTrackDto {
  internal = 'internal',
  beta = 'beta',
  production = 'production',
}

export class ListAppReleasesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(AppReleasePlatformDto)
  platform?: AppReleasePlatformDto;

  @IsOptional()
  @IsEnum(AppReleaseStatusDto)
  status?: AppReleaseStatusDto;

  @IsOptional()
  @IsEnum(AppReleaseTrackDto)
  track?: AppReleaseTrackDto;
}

export class PublicLatestReleaseQueryDto {
  @IsOptional()
  @IsEnum(AppReleasePlatformDto)
  platform?: AppReleasePlatformDto;

  @IsOptional()
  @IsEnum(AppReleaseTrackDto)
  track?: AppReleaseTrackDto;
}

export enum AppReleaseIntentDto {
  submit = 'submit',
  draft = 'draft',
}

export class CreateAppReleaseDto {
  @IsOptional()
  @IsEnum(AppReleasePlatformDto)
  platform?: AppReleasePlatformDto;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  version_name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version_code?: number;

  @IsOptional()
  @IsEnum(AppReleaseTrackDto)
  track?: AppReleaseTrackDto;

  @IsOptional()
  @IsEnum(AppReleaseStatusDto)
  status?: AppReleaseStatusDto;

  @IsOptional()
  @IsString()
  @MaxLength(140)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  release_notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  download_url?: string;

  @IsOptional()
  @IsUUID()
  file_asset_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  file_name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  file_size?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  mime_type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  checksum_sha256?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  min_supported_build?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  is_mandatory?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  publish?: boolean;

  @IsOptional()
  @IsEnum(AppReleaseIntentDto)
  intent?: AppReleaseIntentDto;

  /** Artwork linked to this release (multipart: repeated or comma-separated). */
  @Transform(({ value }) => {
    if (value === undefined || value === null) return undefined;
    if (value === '') return [];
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

export class UpdateAppReleaseDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  version_name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  version_code?: number;

  @IsOptional()
  @IsEnum(AppReleaseTrackDto)
  track?: AppReleaseTrackDto;

  @IsOptional()
  @IsEnum(AppReleaseStatusDto)
  status?: AppReleaseStatusDto;

  @IsOptional()
  @IsString()
  @MaxLength(140)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8000)
  release_notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  download_url?: string;

  @IsOptional()
  @IsUUID()
  file_asset_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  file_name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  file_size?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  mime_type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  checksum_sha256?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  min_supported_build?: number;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  is_mandatory?: boolean;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  publish?: boolean;

  @IsOptional()
  @IsEnum(AppReleaseIntentDto)
  intent?: AppReleaseIntentDto;

  /** Artwork linked to this release (multipart: repeated or comma-separated). */
  @Transform(({ value }) => {
    if (value === undefined || value === null) return undefined;
    if (value === '') return [];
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
