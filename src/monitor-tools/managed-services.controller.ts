import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Sse, UseGuards, MessageEvent } from '@nestjs/common';
import { Observable, interval, startWith, switchMap } from 'rxjs';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { MonitorRoles } from '../monitor-auth/monitor-auth.decorators';
import { ManagedServicesService } from './managed-services.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Public()
@UseGuards(MonitorAuthGuard)
@Controller('monitor/services')
export class ManagedServicesController {
  constructor(private readonly services: ManagedServicesService) {}

  private actor(req: any) {
    const u = req.monitorUser;
    return { id: u.sub, email: u.email, name: u.name, role: u.role } as any;
  }

  @Get()
  @ApiOperation({ summary: 'List managed VM/services registry entries' })
  list() { return this.services.list(); }

  @Post()
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Create a managed service entry' })
  create(@Req() req: any, @Body() body: any) { return this.services.create(this.actor(req), body); }

  @Get(':id')
  @ApiOperation({ summary: 'Get a managed service entry' })
  get(@Param('id') id: string) { return this.services.get(id); }

  @Patch(':id')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Update a managed service entry' })
  update(@Req() req: any, @Param('id') id: string, @Body() body: any) { return this.services.update(this.actor(req), id, body); }

  @Delete(':id')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Delete a managed service entry' })
  remove(@Req() req: any, @Param('id') id: string) { return this.services.remove(this.actor(req), id); }

  @Post(':id/status')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Get runtime status for a managed service' })
  status(@Req() req: any, @Param('id') id: string) { return this.services.status(this.actor(req), id); }

  @Post(':id/start')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Start a managed service' })
  start(@Req() req: any, @Param('id') id: string, @Body() body?: { dryRun?: boolean }) { return this.services.action(this.actor(req), id, 'start', body); }

  @Post(':id/stop')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Stop a managed service' })
  stop(@Req() req: any, @Param('id') id: string, @Body() body?: { dryRun?: boolean }) { return this.services.action(this.actor(req), id, 'stop', body); }

  @Post(':id/restart')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Restart a managed service' })
  restart(@Req() req: any, @Param('id') id: string, @Body() body?: { dryRun?: boolean }) { return this.services.action(this.actor(req), id, 'restart', body); }

  @Post(':id/kill')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Kill a managed service (runtime-specific force stop)' })
  kill(@Req() req: any, @Param('id') id: string, @Body() body?: { dryRun?: boolean }) { return this.services.action(this.actor(req), id, 'kill', body); }

  @Post(':id/logs')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Fetch recent logs for a managed service' })
  logs(@Req() req: any, @Param('id') id: string) { return this.services.action(this.actor(req), id, 'logs'); }

  @Post(':id/ports')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Inspect ports for a managed service' })
  ports(@Req() req: any, @Param('id') id: string) { return this.services.action(this.actor(req), id, 'ports'); }

  @Post(':id/health')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Run health check for a managed service' })
  health(@Req() req: any, @Param('id') id: string) { return this.services.action(this.actor(req), id, 'health'); }

  @Post(':id/rollout')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Get Kubernetes rollout status' })
  rollout(@Req() req: any, @Param('id') id: string) { return this.services.action(this.actor(req), id, 'rollout' as any); }

  @Post(':id/restart-with-dependencies')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Restart a service and its dependencies in order' })
  restartWithDeps(@Req() req: any, @Param('id') id: string) { return this.services.restartWithDependencies(this.actor(req), id); }

  @Get('metrics/host')
  @ApiOperation({ summary: 'Host metrics snapshot for service monitor' })
  hostMetrics() { return this.services.metrics(); }

  @Post(':id/metrics')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Service metrics snapshot (status/ports/health + host metrics)' })
  async serviceMetrics(@Req() req: any, @Param('id') id: string) {
    const data = await this.services.serviceMetrics(this.actor(req), id);
    await this.services.recordMetricSnapshot(id, { ok: (data as any)?.status?.ok ?? null }).catch(() => undefined);
    return data;
  }

  @Get(':id/metrics/history')
  @ApiOperation({ summary: 'Service metrics history' })
  metricsHistory(@Param('id') id: string) { return this.services.listMetricSnapshots(id); }

  @Post(':id/approvals/request')
  @MonitorRoles('system_admin')
  requestApproval(@Req() req: any, @Param('id') id: string, @Body() body: { action: any; reason?: string }) {
    return this.services.requestApproval(this.actor(req), id, body.action, body.reason);
  }
  @Get('approvals/list')
  @MonitorRoles('system_admin')
  listApprovals(@Query('status') status?: string) { return this.services.listApprovals(status); }
  @Post('approvals/:approvalId/approve')
  @MonitorRoles('system_admin')
  approve(@Req() req: any, @Param('approvalId') id: string) { return this.services.approve(this.actor(req), id); }
  @Post('approvals/:approvalId/reject')
  @MonitorRoles('system_admin')
  reject(@Req() req: any, @Param('approvalId') id: string, @Body() body: { reason?: string }) { return this.services.reject(this.actor(req), id, body?.reason); }
  @Post('approvals/:approvalId/execute')
  @MonitorRoles('system_admin')
  executeApproval(@Req() req: any, @Param('approvalId') id: string) { return this.services.executeApproval(this.actor(req), id); }

  @Sse(':id/stream')
  @MonitorRoles('system_admin')
  stream(@Req() req: any, @Param('id') id: string): Observable<MessageEvent> {
    return interval(5000).pipe(
      startWith(0),
      switchMap(async () => ({ data: await this.services.serviceMetrics(this.actor(req), id).catch((e) => ({ ok: false, error: e?.message || String(e) })) } as MessageEvent)),
    );
  }
}
