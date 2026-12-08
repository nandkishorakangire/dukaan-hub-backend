import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';

import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AuditService } from '../audit/audit.service';
import { AnalyticsService } from './analytics.service';
import { AnalyticsOverviewQueryDto } from './dto/analytics-query.dto';

@ApiTags('analytics')
@Controller(['analytics', 'admin/analytics'])
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService, private readonly audit: AuditService) {}

  @Get('overview')
  @Roles(Role.admin)
  @AdminScopes('all')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: deterministic sample analytics overview' })
  async overview(@CurrentUser() user: AuthenticatedUser, @Query() query: AnalyticsOverviewQueryDto) {
    const result = await this.analytics.overview(query.days);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'analytics.read_overview', entityType: 'analytics', details: { days: query.days } as any });
    return result;
  }
}
