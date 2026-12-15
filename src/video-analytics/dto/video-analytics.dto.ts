import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export class CreateVideoAnalyticsEventDto {
  /** Client-generated id; duplicate deliveries are ingested only once. */
  @IsOptional()
  @IsUUID()
  event_id?: string;

  @IsString()
  @MaxLength(80)
  event_name: string;

  @IsObject()
  payload: Record<string, unknown> = {};

  /** Optional merged-event count (e.g. deduped errors). Defaults to 1. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  occurrence_count?: number;

  /** Ad targeted by this event; required with `tracking_token` for counters. */
  @IsOptional()
  @IsUUID()
  ad_id?: string;

  /** Short-lived HMAC issued with the ad list; never trust a client ad id alone. */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  tracking_token?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  playback_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  source_id?: string;

  /** Original client time; offline-buffered events keep their real bucket. */
  @IsOptional()
  @IsDateString()
  occurred_at?: string;
}

export class IngestVideoAnalyticsBatchDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateVideoAnalyticsEventDto)
  events: CreateVideoAnalyticsEventDto[];
}

export class ListVideoAnalyticsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  event_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  source_id?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class SummaryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  days: number = 30;
}

export class OverviewQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  source_id?: string;
}
