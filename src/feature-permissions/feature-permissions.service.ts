import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { UpsertFeaturePermissionDto } from './dto/feature-permission.dto';

@Injectable()
export class FeaturePermissionsService {
  constructor(private readonly db: DbService) {}

  async list() {
    return this.db.findMany('featurePermission', {
      orderBy: [{ template_key: 'asc' }, { feature_key: 'asc' }],
    } as any);
  }

  async upsert(dto: UpsertFeaturePermissionDto) {
    const existing = await this.db.findFirst('featurePermission', {
      where: { template_key: dto.template_key, feature_key: dto.feature_key },
    } as any);
    if (!existing) {
      return this.db.create('featurePermission', {
        data: { template_key: dto.template_key, feature_key: dto.feature_key, enabled: dto.enabled },
      } as any);
    }
    return this.db.updateOne('featurePermission', {
      where: { id: (existing as any).id },
      data: { enabled: dto.enabled },
    } as any);
  }
}
