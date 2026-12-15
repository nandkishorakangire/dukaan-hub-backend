import { Module } from '@nestjs/common';
import { FeaturePermissionsController } from './feature-permissions.controller';
import { FeaturePermissionsService } from './feature-permissions.service';

@Module({
  controllers: [FeaturePermissionsController],
  providers: [FeaturePermissionsService],
  exports: [FeaturePermissionsService],
})
export class FeaturePermissionsModule {}
