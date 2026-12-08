import { Module } from '@nestjs/common';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module';
import { SettingsModule } from '../settings/settings.module';
import { StorageModule } from '../storage/storage.module';
import { ServerSettingsController } from './server-settings.controller';
import { ServerSettingsService } from './server-settings.service';
import { ServerUtilitiesController } from './server-utilities.controller';
import { ServerUtilitiesService } from './server-utilities.service';

@Module({
  imports: [SettingsModule, AuditModule, StorageModule],
  controllers: [ServerSettingsController, ServerUtilitiesController],
  providers: [ServerSettingsService, ServerUtilitiesService, DiscoveryService, Reflector],
  exports: [ServerSettingsService, ServerUtilitiesService],
})
export class MonitorToolsModule {}
