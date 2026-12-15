import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AuditService } from '../audit/audit.service';
import {
  CreateVideoAnalyticsEventDto,
  IngestVideoAnalyticsBatchDto,
  ListVideoAnalyticsQueryDto,
  OverviewQueryDto,
  SummaryQueryDto,
} from './dto/video-analytics.dto';
import { VideoAnalyticsService } from './video-analytics.service';

@ApiTags('video-analytics')
@Controller('video-analytics')
export class VideoAnalyticsController {
  constructor(private readonly analytics: VideoAnalyticsService) {}

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60000 }, analytics: { limit: 300, ttl: 60000 } })
  @Post('events')
  @ApiOperation({ summary: 'Ingest one generic player event (guests allowed)' })
  ingest(@Body() dto: CreateVideoAnalyticsEventDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.analytics.ingest(dto, user);
  }

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60000 }, analytics: { limit: 300, ttl: 60000 } })
  @Post('events/batch')
  @ApiOperation({ summary: 'Ingest up to 50 buffered player events' })
  ingestBatch(@Body() dto: IngestVideoAnalyticsBatchDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.analytics.ingestBatch(dto.events, user);
  }
}

@ApiTags('video-analytics')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller('admin/video-analytics')
export class AdminVideoAnalyticsController {
  constructor(private readonly analytics: VideoAnalyticsService, private readonly audit: AuditService) {}

  @Get('events')
  @ApiOperation({ summary: 'Admin: browse persisted player events' })
  async list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListVideoAnalyticsQueryDto) {
    const result = await this.analytics.list(query);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'video_analytics.read_events', entityType: 'video_analytics', details: { page: query.page, limit: query.limit } as any });
    return result;
  }

  @Get('summary')
  @ApiOperation({ summary: 'Admin: aggregate player and sponsor counters' })
  async summary(@CurrentUser() user: AuthenticatedUser, @Query() query: SummaryQueryDto) {
    const result = await this.analytics.summary(query.days);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'video_analytics.read_summary', entityType: 'video_analytics', details: { days: query.days } as any });
    return result;
  }

  @Get('overview')
  @ApiOperation({ summary: 'Admin: deep analytics dashboard aggregation' })
  async overview(@CurrentUser() user: AuthenticatedUser, @Query() query: OverviewQueryDto) {
    const result = await this.analytics.overview(query);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'video_analytics.read_overview', entityType: 'video_analytics', details: { from: query.from, to: query.to, source_id: query.source_id } as any });
    return result;
  }
}
