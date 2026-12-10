import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { MonitorRoles } from '../monitor-auth/monitor-auth.decorators';
import { JobsService } from './jobs.service';

@ApiTags('monitor')
@Public()
@UseGuards(MonitorAuthGuard)
@Controller('api/v1/monitor/jobs')
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get()
  list() {
    return { jobs: this.jobs.listStatuses() };
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.jobs.getStatus(id);
  }

  @Post(':id/run')
  @MonitorRoles('system_admin')
  run(@Req() req: any, @Param('id') id: string) {
    const key = String(req?.monitorUser?.sub || req?.ip || 'monitor-user');
    return this.jobs.runManual(id, key);
  }

  @Patch(':id/config')
  @MonitorRoles('system_admin')
  update(@Param('id') id: string, @Body() body: any) {
    return this.jobs.updateConfig(id, body || {});
  }
}
