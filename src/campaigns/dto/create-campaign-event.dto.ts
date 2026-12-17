import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export const CAMPAIGN_EVENT_TYPES = [
  'landing',
  'page_view',
  'signup',
  'login',
  'add_to_bag',
  'checkout_started',
  'order_placed',
  'app_download_click',
] as const;

export type CampaignEventType = (typeof CAMPAIGN_EVENT_TYPES)[number];

export class CampaignEventDto {
  @IsString()
  @IsIn(CAMPAIGN_EVENT_TYPES)
  event_type!: CampaignEventType;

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

  @IsOptional()
  @IsString()
  @MaxLength(100)
  marketplace_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  order_id?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}

export class CreateCampaignEventsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CampaignEventDto)
  events!: CampaignEventDto[];
}
