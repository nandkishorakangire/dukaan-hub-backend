import { Module } from '@nestjs/common';
import { TestStreamsController } from './test-streams.controller';
import { TestStreamsService } from './test-streams.service';

@Module({
  controllers: [TestStreamsController],
  providers: [TestStreamsService],
  exports: [TestStreamsService],
})
export class TestStreamsModule {}
