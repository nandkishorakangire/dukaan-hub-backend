import { Module } from '@nestjs/common';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module';
import { MonitorAuthModule } from '../monitor-auth/monitor-auth.module';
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
import { ManagedServicesController } from './managed-services.controller';
import { ManagedServicesService } from './managed-services.service';

@Module({
  imports: [SettingsModule, AuditModule, StorageModule, UploadsModule, MonitorAuthModule],
  controllers: [ServerSettingsController, ServerUtilitiesController, ServerShellController, ManagedServicesController],
  providers: [ServerSettingsService, ServerUtilitiesService, ServerShellService, ServerShellSessionService, MonitorShellGateway, ManagedServicesService, DiscoveryService, Reflector],
  exports: [ServerSettingsService, ServerUtilitiesService, ServerShellService, ServerShellSessionService, ManagedServicesService],
})
export class MonitorToolsModule {}
