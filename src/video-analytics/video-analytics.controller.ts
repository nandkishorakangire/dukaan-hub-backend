import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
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
  @Post('events')
  @ApiOperation({ summary: 'Ingest one generic player event (guests allowed)' })
  ingest(@Body() dto: CreateVideoAnalyticsEventDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.analytics.ingest(dto, user);
  }

  @Public()
  @Post('events/batch')
  @ApiOperation({ summary: 'Ingest up to 50 buffered player events' })
  ingestBatch(@Body() dto: IngestVideoAnalyticsBatchDto, @CurrentUser() user?: AuthenticatedUser) {
    return this.analytics.ingestBatch(dto.events, user);
  }

  @Get('events')
  @Roles(Role.admin)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: browse persisted player events' })
  list(@Query() query: ListVideoAnalyticsQueryDto) {
    return this.analytics.list(query);
  }

  @Get('summary')
  @Roles(Role.admin)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: aggregate player and sponsor counters' })
  summary(@Query() query: SummaryQueryDto) {
    return this.analytics.summary(query.days);
  }

  @Get('overview')
  @Roles(Role.admin)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Admin: deep analytics dashboard aggregation' })
  overview(@Query() query: OverviewQueryDto) {
    return this.analytics.overview(query);
  }
}
