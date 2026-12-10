import { Module } from '@nestjs/common';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module';
import { SettingsModule } from '../settings/settings.module';
import { StorageModule } from '../storage/storage.module';
import { ServerSettingsController } from './server-settings.controller';
import { ServerSettingsService } from './server-settings.service';
import { ServerShellController } from './server-shell.controller';
import { ServerShellService } from './server-shell.service';
import { ServerUtilitiesController } from './server-utilities.controller';
import { ServerUtilitiesService } from './server-utilities.service';

@Module({
  imports: [SettingsModule, AuditModule, StorageModule],
  controllers: [ServerSettingsController, ServerUtilitiesController, ServerShellController],
  providers: [ServerSettingsService, ServerUtilitiesService, ServerShellService, DiscoveryService, Reflector],
  exports: [ServerSettingsService, ServerUtilitiesService, ServerShellService],
})
export class MonitorToolsModule {}
