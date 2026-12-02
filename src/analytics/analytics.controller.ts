import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';

import { Roles } from '../common/decorators/roles.decorator';
import { AnalyticsService } from './analytics.service';
import { AnalyticsOverviewQueryDto } from './dto/analytics-query.dto';

@ApiTags('analytics')
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('overview')
  @Roles(Role.admin)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: deterministic sample analytics overview' })
  overview(@Query() query: AnalyticsOverviewQueryDto) {
    return this.analytics.overview(query.days);
  }
}
