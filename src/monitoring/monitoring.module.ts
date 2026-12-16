import { Module } from '@nestjs/common';
import { AdminPersonalModule } from '../admin-personal/admin-personal.module';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';
import { MonitorController } from './monitor.controller';
import { AdminPoliciesController } from './admin-policies.controller';
import { RequestStatsService } from './request-stats.service';
import { IpBlocklistService } from './ip-blocklist.service';
import { CustomPoliciesService } from './custom-policies.service';

@Module({
  imports: [AdminPersonalModule],
  controllers: [MonitorController, MetricsController, AdminPoliciesController],
  providers: [MetricsService, RequestStatsService, IpBlocklistService, CustomPoliciesService],
  exports: [MetricsService, RequestStatsService, IpBlocklistService, CustomPoliciesService],
})
export class MonitoringModule {}