import { Global, Module } from '@nestjs/common';
import { AuthProvidersModule } from '../auth/providers/auth-providers.module';
import { NotificationsService } from './notifications.service';

@Global()
@Module({
  imports: [AuthProvidersModule],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
