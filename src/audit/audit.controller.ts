import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AuditService } from './audit.service';

@ApiTags('audit')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all', 'finance', 'support')
@Controller('admin/audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @ApiOperation({ summary: 'List admin audit logs' })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('entityType') entityType?: string,
    @Query('actorId') actorId?: string,
    @Query('actorType') actorType?: string,
    @Query('source') source?: string,
    @Query('action') action?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    const result = await this.audit.list(user, {
      page: Math.max(1, Number(page) || 1),
      limit: Math.min(100, Math.max(1, Number(limit) || 20)),
      entityType,
      actorId,
      actorType,
      source,
      action,
      dateFrom,
      dateTo,
    });
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'audit.read', entityType: 'audit_log', details: { entityType, actorId, actorType, action } as any });
    return result;
  }

  @Get('export')
  @ApiOperation({ summary: 'Export audit logs (admin)' })
  async export(
    @CurrentUser() user: AuthenticatedUser,
    @Query('entityType') entityType?: string,
    @Query('actorId') actorId?: string,
    @Query('actorType') actorType?: string,
    @Query('source') source?: string,
    @Query('action') action?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('format') format: 'csv' | 'json' = 'csv',
  ) {
    const result = await this.audit.export(user, { entityType, actorId, actorType, source, action, dateFrom, dateTo, format: format === 'json' ? 'json' : 'csv' });
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'audit.export', entityType: 'audit_log', details: { format, entityType, actorId, actorType } as any });
    return result;
  }
}
