import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { ServerUtilitiesService } from './server-utilities.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Public()
@UseGuards(MonitorAuthGuard)
@Controller('monitor/utilities')
export class ServerUtilitiesController {
  constructor(private readonly utilities: ServerUtilitiesService) {}

  @Get('health')
  health() {
    return this.utilities.getHealth();
  }

  @Get('routes')
  routes() {
    return this.utilities.listRoutes();
  }
}

