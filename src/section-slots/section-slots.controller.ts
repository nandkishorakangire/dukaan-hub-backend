import { Body, Controller, Get, Put, Query } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { UpsertSectionSlotDto } from './dto/section-slot.dto';
import { SectionSlotsService } from './section-slots.service';

@Controller()
export class SectionSlotsController {
  constructor(private readonly sectionSlots: SectionSlotsService) {}

  @Get('section-slots')
  list(@Query('category') category?: string) {
    return this.sectionSlots.list(category);
  }

  @Roles('admin')
  @Put('admin/section-slots')
  upsert(@Body() dto: UpsertSectionSlotDto) {
    return this.sectionSlots.upsert(dto);
  }
}
