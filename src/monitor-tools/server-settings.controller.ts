import { Body, Controller, Get, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { MonitorRoles } from '../monitor-auth/monitor-auth.decorators';
import { ServerSettingsService } from './server-settings.service';
import { StorageRuntimeService } from './storage-runtime.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Public()
@UseGuards(MonitorAuthGuard)
@Controller('monitor/settings')
export class ServerSettingsController {
  constructor(
    private readonly settings: ServerSettingsService,
    private readonly storageRuntime: StorageRuntimeService,
  ) {}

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

  @Get('storage-runtime')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Runtime-editable storage keys (no secret values)' })
  getStorageRuntime() {
    return this.storageRuntime.list();
  }

  @Patch('storage-runtime')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Update one runtime storage setting (audited, no restart)' })
  updateStorageRuntime(
    @Req() req: any,
    @Body() body: { key: string; value?: string; clear?: boolean },
  ) {
    const user = req.monitorUser;
    return this.storageRuntime.update(
      { id: user.sub, name: user.name, role: user.role },
      body,
    );
  }

  @Get('storage-runtime/history')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Version history of runtime storage config (metadata only)' })
  getStorageRuntimeHistory() {
    return this.storageRuntime.history();
  }

  @Post('storage-runtime/rollback')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Roll runtime storage config back to a stored version' })
  rollbackStorageRuntime(@Req() req: any, @Body() body: { version: number }) {
    const user = req.monitorUser;
    return this.storageRuntime.rollback(
      { id: user.sub, name: user.name, role: user.role },
      Number(body?.version),
    );
  }
}
