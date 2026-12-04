import { Module } from '@nestjs/common';
import { MarketplacesModule } from '../marketplaces/marketplaces.module';
import { UploadsModule } from '../uploads/uploads.module';
import { VideoAnalyticsModule } from '../video-analytics/video-analytics.module';
import { AdsController } from './ads.controller';
import { AdsService } from './ads.service';

@Module({
  imports: [MarketplacesModule, VideoAnalyticsModule, UploadsModule],
  controllers: [AdsController],
  providers: [AdsService],
  exports: [AdsService],
})
export class AdsModule {}
