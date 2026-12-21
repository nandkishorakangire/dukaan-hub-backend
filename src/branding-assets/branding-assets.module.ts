import { Module } from '@nestjs/common';
import { DatabaseModule } from '../db/database.module';
import { AuditModule } from '../audit/audit.module';
import { UploadsModule } from '../uploads/uploads.module';
import { AdminBrandingAssetsController } from './branding-assets.controller';
import { BrandingAssetsService } from './branding-assets.service';

@Module({
  imports: [DatabaseModule, AuditModule, UploadsModule],
  controllers: [AdminBrandingAssetsController],
  providers: [BrandingAssetsService],
  exports: [BrandingAssetsService],
})
export class BrandingAssetsModule {}
