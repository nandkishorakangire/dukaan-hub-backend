import { Module } from '@nestjs/common';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module';
import { SettingsModule } from '../settings/settings.module';
import { StorageModule } from '../storage/storage.module';
import { UploadsModule } from '../uploads/uploads.module';
import { ServerSettingsController } from './server-settings.controller';
import { ServerSettingsService } from './server-settings.service';
import { ServerShellController } from './server-shell.controller';
import { ServerShellService } from './server-shell.service';
import { ServerShellSessionService } from './server-shell-session.service';
import { MonitorShellGateway } from './monitor-shell.gateway';
import { ServerUtilitiesController } from './server-utilities.controller';
import { ServerUtilitiesService } from './server-utilities.service';

@Module({
  imports: [SettingsModule, AuditModule, StorageModule, UploadsModule],
  controllers: [ServerSettingsController, ServerUtilitiesController, ServerShellController],
  providers: [ServerSettingsService, ServerUtilitiesService, ServerShellService, ServerShellSessionService, MonitorShellGateway, DiscoveryService, Reflector],
  exports: [ServerSettingsService, ServerUtilitiesService, ServerShellService, ServerShellSessionService],
})
export class MonitorToolsModule {}
