import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { DbService } from '../db/db.service';

@ApiTags('health')
@Controller()
export class HealthController {
  constructor(private readonly db: DbService) {}

  @Public()
  @Get('health')
  @ApiOperation({ summary: 'Service and database health' })
  async check() {
    const databaseUp = await this.db.isHealthy();
    return {
      status: databaseUp ? 'ok' : 'degraded',
      database: databaseUp ? 'up' : 'down',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version ?? '1.0.0',
    };
  }

  @Public()
  @Get('livez')
  @ApiOperation({ summary: 'Liveness probe' })
  livez() {
    return { status: 'ok', timestamp: new Date().toISOString() };
  }

  @Public()
  @Get('readyz')
  @ApiOperation({ summary: 'Readiness probe (checks database)' })
  async readyz() {
    const databaseUp = await this.db.isHealthy();
    return {
      status: databaseUp ? 'ok' : 'degraded',
      database: databaseUp ? 'up' : 'down',
      timestamp: new Date().toISOString(),
    };
  }
}
