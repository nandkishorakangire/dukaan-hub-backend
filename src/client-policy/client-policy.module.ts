import { Module } from '@nestjs/common';

import { RealtimeModule } from '../realtime/realtime.module';
import { AppUpdateNotificationProvider } from './app-update-notification.provider';
import { AdminClientPolicyController, ClientPolicyController } from './client-policy.controller';
import { ClientPolicyService } from './client-policy.service';

@Module({
  imports: [RealtimeModule],
  controllers: [ClientPolicyController, AdminClientPolicyController],
  providers: [ClientPolicyService, AppUpdateNotificationProvider],
  exports: [ClientPolicyService],
})
export class ClientPolicyModule {}
