import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { StorageModule } from '../storage/storage.module';
import { AppReleasesController, AdminAppReleasesController } from './app-releases.controller';
import { AppReleasesService } from './app-releases.service';

@Module({
  imports: [PrismaModule, AuditModule, StorageModule],
  controllers: [AppReleasesController, AdminAppReleasesController],
  providers: [AppReleasesService],
  exports: [AppReleasesService],
})
export class AppReleasesModule {}
