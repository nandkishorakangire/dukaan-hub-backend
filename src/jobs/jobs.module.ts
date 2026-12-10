import { Global, Module } from '@nestjs/common';
import { MonitorAuthModule } from '../monitor-auth/monitor-auth.module';
import { JobsController } from './jobs.controller';
import { JobsService } from './jobs.service';
import { DbListenerService } from './db-listener.service';

@Global()
@Module({
  imports: [MonitorAuthModule],
  controllers: [JobsController],
  providers: [JobsService, DbListenerService],
  exports: [JobsService],
})
export class JobsModule {}
