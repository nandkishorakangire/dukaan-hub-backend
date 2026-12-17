import { IsOptional, IsString, MaxLength } from 'class-validator';

export class AttributionDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  anon_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  session_id?: string;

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
  @MaxLength(500)
  landing_path?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  referrer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  platform?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  app_version?: string;
}
