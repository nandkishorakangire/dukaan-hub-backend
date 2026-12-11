import { Module } from '@nestjs/common';
import { DatabaseModule } from '../db/database.module';
import { AdTrackingService } from './ad-tracking.service';
import { AdminVideoAnalyticsController, VideoAnalyticsController } from './video-analytics.controller';
import { VideoAnalyticsService } from './video-analytics.service';

@Module({
  imports: [DatabaseModule],
  controllers: [VideoAnalyticsController, AdminVideoAnalyticsController],
  providers: [AdTrackingService, VideoAnalyticsService],
  exports: [AdTrackingService, VideoAnalyticsService],
})
export class VideoAnalyticsModule {}
