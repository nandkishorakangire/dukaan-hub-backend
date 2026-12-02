import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { ROUTES } from '../common/constants/routes';
import { Roles } from '../common/decorators/roles.decorator';
import { RealtimeService } from './realtime.service';

@ApiTags('admin-realtime')
@ApiBearerAuth()
@Roles(Role.admin)
@Controller(ROUTES.realtimeAdminBase.replace(/^\//, ''))
export class RealtimeAdminController {
  constructor(private readonly realtime: RealtimeService) {}

  @Get('stats')
  @ApiOperation({ summary: 'Realtime connection stats (admin control plane)' })
  stats() {
    return this.realtime.getStats();
  }
}
