import { Global, Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module';
import { OutboxService } from './outbox.service';

@Global()
@Module({
  imports: [RealtimeModule],
  providers: [OutboxService],
  exports: [OutboxService],
})
export class OutboxModule {}
