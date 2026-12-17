import { Module } from '@nestjs/common';
import { StreamingPrismaService } from '../db/streaming-prisma.service';
import { TestStreamsController } from './test-streams.controller';
import { TestStreamsService } from './test-streams.service';

@Module({
  controllers: [TestStreamsController],
  providers: [StreamingPrismaService, TestStreamsService],
  exports: [TestStreamsService],
})
export class TestStreamsModule {}
