import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AuditService } from '../audit/audit.service';
import { CustomPoliciesService } from './custom-policies.service';

/**
 * In-app admin management of custom access policies (main app JWT, admin role).
 * Mirrors the monitor-dashboard policy endpoints; changes are audit-logged.
 */
@ApiTags('admin-policies')
@ApiBearerAuth()
@Roles('admin')
@AdminScopes('all')
@Controller('admin/policies')
export class AdminPoliciesController {
  constructor(
    private readonly customPolicies: CustomPoliciesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List custom access policies (admin)' })
  async list() {
    return { policies: await this.customPolicies.list(true) };
  }

  @Post()
  @ApiOperation({ summary: 'Create a custom access policy (admin)' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() body: any) {
    const policy = await this.customPolicies.create(body || {}, user?.email || user?.id);
    await this.audit
      .log({
        actorId: user?.id,
        actorName: user?.name,
        actorType: user?.role,
        source: 'api',
        action: 'policy.create',
        entityType: 'custom_policy',
        entityId: policy.id,
        details: { name: policy.name, action_pattern: policy.action_pattern, effect: policy.effect, scope_type: policy.scope_type, scope_ids: policy.scope_ids, surface: 'app_admin' } as any,
      })
      .catch(() => undefined);
    return { policy };
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update or enable/disable a custom access policy (admin)' })
  async update(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string, @Body() body: any) {
    const policy = body && typeof body === 'object' && Object.keys(body).length === 1 && 'enabled' in body
      ? await this.customPolicies.setEnabled(id, body.enabled !== false)
      : await this.customPolicies.update(id, body || {});
    await this.audit
      .log({
        actorId: user?.id,
        actorName: user?.name,
        actorType: user?.role,
        source: 'api',
        action: 'policy.update',
        entityType: 'custom_policy',
        entityId: policy.id,
        details: { name: policy.name, enabled: policy.enabled, surface: 'app_admin' } as any,
      })
      .catch(() => undefined);
    return { policy };
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a custom access policy (admin)' })
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    const policies = await this.customPolicies.remove(id);
    await this.audit
      .log({
        actorId: user?.id,
        actorName: user?.name,
        actorType: user?.role,
        source: 'api',
        action: 'policy.delete',
        entityType: 'custom_policy',
        entityId: id,
        details: { surface: 'app_admin' } as any,
      })
      .catch(() => undefined);
    return { policies };
  }
}
