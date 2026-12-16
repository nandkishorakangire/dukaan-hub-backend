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
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'List admin audit logs (admin; seller own marketplace)' })
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
    @Query('actorId') actorId?: string,
    @Query('actorType') actorType?: string,
    @Query('source') source?: string,
    @Query('action') action?: string,
    @Query('requestId') requestId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    const result = await this.audit.list(user, {
      page: Math.max(1, Number(page) || 1),
      limit: Math.min(100, Math.max(1, Number(limit) || 20)),
      entityType,
      entityId,
      actorId,
      actorType,
      source,
      action,
      requestId,
      dateFrom,
      dateTo,
    });
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'audit.read', entityType: 'audit_log', details: { entityType, entityId, actorId, actorType, action, requestId } as any });
    return result;
  }

  @Get('export')
  @Roles(Role.admin, Role.seller)
  @ApiOperation({ summary: 'Export audit logs (admin; seller own marketplace)' })
  async export(
    @CurrentUser() user: AuthenticatedUser,
    @Query('entityType') entityType?: string,
    @Query('entityId') entityId?: string,
    @Query('actorId') actorId?: string,
    @Query('actorType') actorType?: string,
    @Query('source') source?: string,
    @Query('action') action?: string,
    @Query('requestId') requestId?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('format') format: 'csv' | 'json' = 'csv',
  ) {
    const result = await this.audit.export(user, { entityType, entityId, actorId, actorType, source, action, requestId, dateFrom, dateTo, format: format === 'json' ? 'json' : 'csv' });
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'audit.export', entityType: 'audit_log', details: { format, entityType, entityId, actorId, actorType, requestId } as any });
    return result;
  }

  @Get('retention')
  @ApiOperation({ summary: 'Audit retention/archival status (admin)' })
  async retention(@CurrentUser() user: AuthenticatedUser) {
    const result = await this.audit.retentionSummary(user);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'audit.retention.read', entityType: 'audit_log' }).catch(() => undefined);
    return result;
  }

  @Get('archive-export')
  @ApiOperation({ summary: 'Export audit logs older than 90 days for archival (admin, append-only; no deletion)' })
  async archiveExport(@CurrentUser() user: AuthenticatedUser, @Query('format') format: 'csv' | 'json' = 'json') {
    const result = await this.audit.archiveExport(user, format === 'csv' ? 'csv' : 'json');
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'audit.archive_export', entityType: 'audit_log', details: { format } as any });
    return result;
  }
}
