import { Type } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';

import { ANALYTICS_DAYS, type AnalyticsRange } from '../analytics.data';

export class AnalyticsOverviewQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsIn([...ANALYTICS_DAYS])
  days: AnalyticsRange = 30;
}
