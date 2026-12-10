import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorRoles } from '../monitor-auth/monitor-auth.decorators';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import type { MonitorAuthUser } from '../monitor-auth/monitor-auth.types';
import { AdminPersonalService } from './admin-personal.service';

type ReqWithMonitorUser = Request & { monitorUser?: MonitorAuthUser };

@ApiTags('Admin Personal (Monitor)')
@Public() // bypass main app JWT guard; MonitorAuthGuard enforces monitor auth
@UseGuards(MonitorAuthGuard)
@MonitorRoles('admin', 'system_admin')
@Controller('api/v1/monitor/personal')
export class AdminPersonalController {
  constructor(private readonly service: AdminPersonalService) {}

  private uid(req: ReqWithMonitorUser) {
    return String(req.monitorUser?.sub || '');
  }

  @Get('status')
  status() {
    return this.service.status();
  }

  @Post('sync')
  sync(@Req() req: ReqWithMonitorUser) {
    const key = String(req.monitorUser?.sub || req.ip || 'monitor-user');
    return this.service.syncManual(key);
  }

  @Get('profile')
  getProfile(@Req() req: ReqWithMonitorUser) {
    return this.service.getProfile(this.uid(req));
  }

  @Patch('profile')
  updateProfile(@Req() req: ReqWithMonitorUser, @Body() body: any) {
    return this.service.updateProfile(this.uid(req), body || {});
  }

  @Get('notes')
  listNotes(@Req() req: ReqWithMonitorUser) {
    return this.service.listNotes(this.uid(req));
  }

  @Post('notes')
  createNote(@Req() req: ReqWithMonitorUser, @Body() body: any) {
    return this.service.createNote(this.uid(req), body || {});
  }

  @Patch('notes/:id')
  updateNote(@Req() req: ReqWithMonitorUser, @Param('id') id: string, @Body() body: any) {
    return this.service.updateNote(this.uid(req), id, body || {});
  }

  @Delete('notes/:id')
  deleteNote(@Req() req: ReqWithMonitorUser, @Param('id') id: string) {
    return this.service.deleteNote(this.uid(req), id);
  }
}
