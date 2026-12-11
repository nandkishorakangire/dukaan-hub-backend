import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MonitorAuthController } from './monitor-auth.controller';
import { MonitorAuthGuard } from './monitor-auth.guard';
import { MonitorAuthService } from './monitor-auth.service';
import { MonitorPrismaService } from './monitor-prisma.service';
import { MonitorAuthRepository } from './monitor-auth.repository';

@Global()
@Module({
  imports: [JwtModule.register({})],
  controllers: [MonitorAuthController],
  providers: [MonitorPrismaService, MonitorAuthRepository, MonitorAuthService, MonitorAuthGuard],
  exports: [MonitorPrismaService, MonitorAuthService, MonitorAuthGuard, JwtModule],
})
export class MonitorAuthModule {}
