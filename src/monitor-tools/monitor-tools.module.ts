import { Module } from '@nestjs/common';
import { DiscoveryService, Reflector } from '@nestjs/core';
import { ServerSettingsController } from './server-settings.controller';
import { ServerSettingsService } from './server-settings.service';
import { ServerUtilitiesController } from './server-utilities.controller';
import { ServerUtilitiesService } from './server-utilities.service';

@Module({
  controllers: [ServerSettingsController, ServerUtilitiesController],
  providers: [ServerSettingsService, ServerUtilitiesService, DiscoveryService, Reflector],
  exports: [ServerSettingsService, ServerUtilitiesService],
})
export class MonitorToolsModule {}
