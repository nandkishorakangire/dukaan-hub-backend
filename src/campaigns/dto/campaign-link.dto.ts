import { IsBoolean, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateCampaignLinkDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  @Matches(/^\//, { message: 'destination_path must start with /' })
  destination_path!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  utm_source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  utm_medium?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  utm_campaign?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  utm_term?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  utm_content?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Matches(/^[a-z0-9][a-z0-9-_]*$/i, { message: 'code must be alphanumeric/slug' })
  code?: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}
