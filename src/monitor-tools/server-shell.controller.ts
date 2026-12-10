import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { MonitorRoles } from '../monitor-auth/monitor-auth.decorators';
import { ServerShellService } from './server-shell.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Public()
@UseGuards(MonitorAuthGuard)
@Controller('monitor/shell')
export class ServerShellController {
  constructor(private readonly shell: ServerShellService) {}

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
}
