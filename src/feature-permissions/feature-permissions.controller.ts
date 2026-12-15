import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { UpsertFeaturePermissionDto } from './dto/feature-permission.dto';
import { FeaturePermissionsService } from './feature-permissions.service';

@ApiTags('feature-permissions')
@Controller()
export class FeaturePermissionsController {
  constructor(private readonly permissions: FeaturePermissionsService) {}

  @Public()
  @Get('feature-permissions')
  @ApiOperation({ summary: 'List template feature overrides (public)' })
  list() {
    return this.permissions.list();
  }

  @Roles('admin')
  @Put('admin/feature-permissions')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Upsert a template feature flag (admin)' })
  upsert(@Body() dto: UpsertFeaturePermissionDto) {
    return this.permissions.upsert(dto);
  }
}
