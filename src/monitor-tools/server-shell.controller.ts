import { Body, Controller, Delete, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { MonitorRoles } from '../monitor-auth/monitor-auth.decorators';
import { ServerShellService } from './server-shell.service';
import { ServerShellSessionService } from './server-shell-session.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Public()
@UseGuards(MonitorAuthGuard)
@Controller('monitor/shell')
export class ServerShellController {
  constructor(
    private readonly shell: ServerShellService,
    private readonly sessions: ServerShellSessionService,
  ) {}

  @Get('env')
  @ApiOperation({ summary: 'List available server shells/CLI environments (monitor-authenticated)' })
  env() {
    return this.shell.getEnv();
  }

  @Post('exec')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Execute a command in selected server shell (system admin only, env-gated, audited)' })
  exec(@Req() req: any, @Body() body: { shell?: string; command?: string; cwd?: string; timeoutMs?: number }) {
    const user = req.monitorUser;
    return this.shell.exec({ id: user.sub, email: user.email, name: user.name, role: user.role } as any, body);
  }

  @Get('sessions')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'List monitor shell sessions' })
  async listSessions(@Req() req: any) {
    const user = req.monitorUser;
    return { sessions: await this.sessions.list({ id: user.sub, email: user.email, name: user.name, role: user.role } as any) };
  }

  @Post('sessions')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Start a persistent shell session' })
  startSession(@Req() req: any, @Body() body: { shell?: string; cwd?: string }) {
    const user = req.monitorUser;
    return this.sessions.start({ id: user.sub, email: user.email, name: user.name, role: user.role } as any, body);
  }

  @Post('sessions/:id/resume')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Resume/recreate a shell session at last known cwd' })
  resumeSession(@Req() req: any, @Param('id') id: string) {
    const user = req.monitorUser;
    return this.sessions.resume({ id: user.sub, email: user.email, name: user.name, role: user.role } as any, id);
  }

  @Post('sessions/:id/input')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Write input to a persistent shell session' })
  writeSession(@Req() req: any, @Param('id') id: string, @Body() body: { input?: string }) {
    const user = req.monitorUser;
    return this.sessions.write({ id: user.sub, email: user.email, name: user.name, role: user.role } as any, id, String(body?.input ?? ''));
  }

  @Get('sessions/:id/output')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Read buffered output from a persistent shell session' })
  readSession(@Req() req: any, @Param('id') id: string, @Query('cursor') cursor?: string) {
    const user = req.monitorUser;
    return this.sessions.read({ id: user.sub, email: user.email, name: user.name, role: user.role } as any, id, Number(cursor || 0));
  }

  @Delete('sessions/:id')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Stop a persistent shell session' })
  stopSession(@Req() req: any, @Param('id') id: string) {
    const user = req.monitorUser;
    return this.sessions.stop({ id: user.sub, email: user.email, name: user.name, role: user.role } as any, id);
  }
}
