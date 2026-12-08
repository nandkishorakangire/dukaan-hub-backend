import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { SettingsService } from './settings.service';

class UpdateSettingsDto {
  [key: string]: string;
}

@ApiTags('settings')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller('admin/settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get admin-managed app settings' })
  async list(@CurrentUser() user: AuthenticatedUser) {
    const result = await this.settings.list();
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'settings.read', entityType: 'settings', details: { keys: Object.keys(result || {}).length } as any });
    return result;
  }

  @Patch()
  @ApiOperation({ summary: 'Update admin-managed app settings' })
  async update(@CurrentUser() user: AuthenticatedUser, @Body() body: UpdateSettingsDto) {
    const result = await this.settings.update(body as Record<string, string>);
    await this.audit.log({ actorId: user.id, actorName: user.name, actorType: user.role, source: 'api', action: 'settings.update', entityType: 'settings', details: body as any });
    return result;
  }
}

@ApiTags('settings')
@Controller('settings')
export class PublicSettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Public()
  @Get('public')
  @ApiOperation({ summary: 'Get public app settings (safe allowlist; no admin/secrets)' })
  list() {
    return this.settings.listPublic();
  }
}
