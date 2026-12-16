import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { MonitorAuthGuard } from '../monitor-auth/monitor-auth.guard';
import { MonitorRoles } from '../monitor-auth/monitor-auth.decorators';
import { ServerUtilitiesService } from './server-utilities.service';

@ApiTags('monitor')
@ApiBearerAuth()
@Public()
@UseGuards(MonitorAuthGuard)
@Controller('monitor/utilities')
export class ServerUtilitiesController {
  constructor(private readonly utilities: ServerUtilitiesService) {}

  @Get('health')
  health() {
    return this.utilities.getHealth();
  }

  @Get('routes')
  routes() {
    return this.utilities.listRoutes();
  }

  @Get('files')
  @ApiOperation({ summary: 'List application-directory files (read-only, traversal-safe)' })
  listFiles(@Query('path') path?: string) {
    return this.utilities.listFiles(path || '');
  }

  @Get('files/content')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'View a text file (system_admin; secrets/binary denied)' })
  fileContent(@Query('path') path?: string) {
    return this.utilities.readTextFile(path || '');
  }

  @Post('maintenance/media-cleanup')
  @MonitorRoles('system_admin')
  @ApiOperation({ summary: 'Run media orphan cleanup (system_admin, audited by uploads service)' })
  mediaCleanup(@Req() req: any, @Body() body: { dryRun?: boolean; limit?: number; quarantineMissing?: boolean }) {
    const user = req.monitorUser;
    return this.utilities.runMediaCleanup({ id: user?.sub, role: user?.role }, body || {});
  }
}

