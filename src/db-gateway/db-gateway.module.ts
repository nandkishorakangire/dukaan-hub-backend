import { Module } from '@nestjs/common';
import { DbGatewayProcessService } from './db-gateway-process.service';

@Module({
  providers: [DbGatewayProcessService],
  exports: [DbGatewayProcessService],
})
export class DbGatewayModule {}
