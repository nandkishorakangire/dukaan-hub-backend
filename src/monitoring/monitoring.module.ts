import { Module } from '@nestjs/common';
import { AdminPersonalModule } from '../admin-personal/admin-personal.module';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';
import { MonitorController } from './monitor.controller';
import { RequestStatsService } from './request-stats.service';

@Module({
  imports: [AdminPersonalModule],
  controllers: [MonitorController, MetricsController],
  providers: [MetricsService, RequestStatsService],
  exports: [MetricsService, RequestStatsService],
})
export class MonitoringModule {}