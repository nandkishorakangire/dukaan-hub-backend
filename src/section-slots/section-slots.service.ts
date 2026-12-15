import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { UpsertSectionSlotDto } from './dto/section-slot.dto';

@Injectable()
export class SectionSlotsService {
  constructor(private readonly db: DbService) {}

  async list(category?: string) {
    return this.db.findMany('sectionSlot', {
      where: category ? { OR: [{ category }, { category: null }] } : undefined,
      orderBy: [{ sort_order: 'asc' }, { slot: 'asc' }],
    } as any);
  }

  async upsert(dto: UpsertSectionSlotDto) {
    const category = dto.category?.trim() || null;
    const slot = dto.slot.trim();
    const existing = await this.db.findFirst('sectionSlot', { where: { category, slot } as any });
    const data = {
      category,
      slot,
      ...(dto.title !== undefined ? { title: dto.title?.trim() || null } : {}),
      ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
      ...(dto.sort_order !== undefined ? { sort_order: dto.sort_order } : {}),
    };
    if (!existing) {
      return this.db.create('sectionSlot', {
        data: { ...data, title: dto.title?.trim() || null, enabled: dto.enabled ?? true, sort_order: dto.sort_order ?? 0 },
      } as any);
    }
    return this.db.updateOne('sectionSlot', { where: { id: (existing as any).id }, data } as any);
  }
}
