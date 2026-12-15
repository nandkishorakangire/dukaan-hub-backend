import { Module } from '@nestjs/common';
import { SectionSlotsController } from './section-slots.controller';
import { SectionSlotsService } from './section-slots.service';

@Module({
  controllers: [SectionSlotsController],
  providers: [SectionSlotsService],
  exports: [SectionSlotsService],
})
export class SectionSlotsModule {}
