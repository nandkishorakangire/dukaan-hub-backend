import { Module } from '@nestjs/common';
import { AutomatedTestingController } from './automated-testing.controller';
import { AutomatedTestingService } from './automated-testing.service';

@Module({
  controllers: [AutomatedTestingController],
  providers: [AutomatedTestingService],
  exports: [AutomatedTestingService],
})
export class AutomatedTestingModule {}
