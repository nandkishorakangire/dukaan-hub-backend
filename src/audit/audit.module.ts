import { Global, Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { AuditController } from './audit.controller';
import { ActivityController } from './activity.controller';
import { AuditService } from './audit.service';

@Global()
@Module({
  imports: [SettingsModule],
  controllers: [AuditController, ActivityController],
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
