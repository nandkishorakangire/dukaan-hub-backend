import { Module } from '@nestjs/common';
import { DatabaseModule } from '../db/database.module';
import { AuditModule } from '../audit/audit.module';
import { StorageModule } from '../storage/storage.module';
import { AppReleasesController, AdminAppReleasesController } from './app-releases.controller';
import { AppReleasesService } from './app-releases.service';

@Module({
  imports: [DatabaseModule, AuditModule, StorageModule],
  controllers: [AppReleasesController, AdminAppReleasesController],
  providers: [AppReleasesService],
  exports: [AppReleasesService],
})
export class AppReleasesModule {}
