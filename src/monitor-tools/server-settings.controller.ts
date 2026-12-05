import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { ServerSettingsService } from './server-settings.service';

@ApiTags('monitor')
@Controller('monitor/settings')
export class ServerSettingsController {
  constructor(private readonly settings: ServerSettingsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Public masked server settings (no secrets)' })
  get() {
    return this.settings.getSettings();
  }

  @Get('editable')
  @ApiBearerAuth()
  @Roles(Role.admin)
  @AdminScopes('all')
  @ApiOperation({ summary: 'List allowlisted editable DB config keys (admin, no secrets)' })
  getEditable() {
    return this.settings.getEditableConfig();
  }

  @Patch('editable')
  @ApiBearerAuth()
  @Roles(Role.admin)
  @AdminScopes('all')
  @ApiOperation({ summary: 'Update an allowlisted non-secret DB config key (admin, audited)' })
  update(@CurrentUser() user: AuthenticatedUser, @Body() body: { key: string; value: string }) {
    return this.settings.updateEditableConfig(user, body?.key, body?.value);
  }
}
