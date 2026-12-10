import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { MonitorRoles } from '../monitor-auth/monitor-auth.decorators';
import { ServerSettingsService } from './server-settings.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Public()
@UseGuards(MonitorAuthGuard)
@Controller('monitor/settings')
export class ServerSettingsController {
  constructor(private readonly settings: ServerSettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Server settings (monitor-authenticated, no secrets)' })
  get() {
    return this.settings.getSettings();
  }

  @Get('editable')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'List allowlisted editable DB config keys (system admin, no secrets)' })
  getEditable() {
    return this.settings.getEditableConfig();
  }

  @Patch('editable')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Update an allowlisted non-secret DB config key (system admin, audited)' })
  update(@Req() req: any, @Body() body: { key: string; value: string }) {
    const user = req.monitorUser;
    return this.settings.updateEditableConfig({ id: user.sub, name: user.name, role: user.role }, body?.key, body?.value);
  }
}
