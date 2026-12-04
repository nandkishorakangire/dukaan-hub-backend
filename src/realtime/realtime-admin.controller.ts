import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { ROUTES } from '../common/constants/routes';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AuditService } from '../audit/audit.service';
import { RealtimeService } from './realtime.service';

@ApiTags('admin-realtime')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller(ROUTES.realtimeAdminBase.replace(/^\//, ''))
export class RealtimeAdminController {
  constructor(private readonly realtime: RealtimeService, private readonly audit: AuditService) {}

  @Get('stats')
  @ApiOperation({ summary: 'Realtime connection stats (admin control plane)' })
  stats() {
    return this.realtime.getStats();
  }

  @Post('connections/prune')
  @ApiOperation({ summary: 'Prune stale realtime connections (placeholder control action)' })
  pruneConnections(@Body() body: Record<string, unknown>) {
    return {
      accepted: true,
      action: 'realtime.connections.prune',
      status: 'placeholder',
      dryRun: body.dryRun !== false,
      timestamp: new Date().toISOString(),
    };
  }

  @Post('broadcast')
  @ApiOperation({ summary: 'Broadcast admin realtime message (placeholder control action)' })
  broadcast(@Body() body: Record<string, unknown>) {
    return {
      accepted: true,
      action: 'realtime.broadcast',
      status: 'placeholder',
      channel: typeof body.channel === 'string' ? body.channel : 'admin',
      timestamp: new Date().toISOString(),
    };
  }
}
