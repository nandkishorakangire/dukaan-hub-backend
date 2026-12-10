import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { MonitorRoles } from '../monitor-auth/monitor-auth.decorators';
import { AutomatedTestingService } from './automated-testing.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Public()
@UseGuards(MonitorAuthGuard)
@Controller('monitor/automated-testing')
export class AutomatedTestingController {
  constructor(private readonly service: AutomatedTestingService) {}

  @Get('status')
  status() {
    return this.service.getStatus();
  }

  @Get('results')
  results() {
    return this.service.getResults();
  }

  @Post('run')
  @MonitorRoles('system_admin')
  @HttpCode(202)
  run() {
    return this.service.start();
  }
}
