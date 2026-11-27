import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AdTrackingService } from './ad-tracking.service';
import { VideoAnalyticsController } from './video-analytics.controller';
import { VideoAnalyticsService } from './video-analytics.service';

@Module({
  imports: [PrismaModule],
  controllers: [VideoAnalyticsController],
  providers: [AdTrackingService, VideoAnalyticsService],
  exports: [AdTrackingService, VideoAnalyticsService],
})
export class VideoAnalyticsModule {}
