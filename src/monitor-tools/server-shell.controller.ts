import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { ServerShellService } from './server-shell.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller('monitor/shell')
export class ServerShellController {
  constructor(private readonly shell: ServerShellService) {}

  @Get('env')
  @ApiOperation({ summary: 'List available server shells/CLI environments (admin, audited feature-gated)' })
  env() {
    return this.shell.getEnv();
  }

  @Post('exec')
  @ApiOperation({ summary: 'Execute a command in selected server shell (admin only, env-gated, audited)' })
  exec(@CurrentUser() user: AuthenticatedUser, @Body() body: { shell?: string; command?: string; cwd?: string; timeoutMs?: number }) {
    return this.shell.exec(user, body);
  }
}
