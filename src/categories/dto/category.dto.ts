import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { PartialType } from '@nestjs/swagger';

export class CreateCategoryDto {
  @IsString()
  @Length(2, 80)
  name: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'slug must be kebab-case' })
  @MaxLength(80)
  slug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  icon?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  emoji?: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  image?: string;

  /** Preferred: upload via /uploads, then pass the MediaAsset id here. */
  @IsOptional()
  @IsUUID()
  image_asset_id?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  image_width?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  image_height?: number;

  @IsOptional()
  @IsUUID()
  parent_id?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sort_order?: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  deals_title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  top_picks_title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  savings_title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  recommended_title?: string;

  @IsOptional()
  @IsBoolean()
  show_in_nav?: boolean;
}

export class UpdateCategoryDto extends PartialType(CreateCategoryDto) {}

export type CategoryIconMode = 'emoji' | 'icons';

export class UpdateCategoryIconModeDto {
  @IsIn(['emoji', 'icons'])
  mode: CategoryIconMode;
}
