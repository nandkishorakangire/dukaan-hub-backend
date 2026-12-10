import { Module } from '@nestjs/common';
import { MonitorAuthModule } from '../monitor-auth/monitor-auth.module';
import { AdminPersonalController } from './admin-personal.controller';
import { AdminPersonalPrismaService } from './admin-personal-prisma.service';
import { AdminPersonalService } from './admin-personal.service';

@Module({
  imports: [MonitorAuthModule],
  controllers: [AdminPersonalController],
  providers: [AdminPersonalPrismaService, AdminPersonalService],
  exports: [AdminPersonalService, AdminPersonalPrismaService],
})
export class AdminPersonalModule {}
