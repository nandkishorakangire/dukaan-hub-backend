import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ROUTES } from '../common/constants/routes';
import { Public } from '../common/decorators/public.decorator';
import { InternalServiceGuard } from '../common/guards/internal-service.guard';

@ApiTags('internal')
@Public()
@UseGuards(InternalServiceGuard)
@ApiHeader({ name: 'x-internal-service-key', required: true, description: 'Shared secret for internal service-to-service calls' })
@Controller(ROUTES.internalBase.replace(/^\//, ''))
export class InternalController {
  @Get('health')
  @ApiOperation({ summary: 'Internal service health (service-to-service namespace)' })
  health() {
    return {
      status: 'ok',
      scope: 'internal',
      timestamp: new Date().toISOString(),
    };
  }

  @Post('workers/heartbeat')
  @ApiOperation({ summary: 'Worker heartbeat callback (placeholder for future worker orchestration)' })
  workerHeartbeat(@Body() body: Record<string, unknown>) {
    return {
      accepted: true,
      type: 'worker.heartbeat',
      receivedAt: new Date().toISOString(),
      workerId: typeof body.workerId === 'string' ? body.workerId : null,
    };
  }

  @Post('callbacks/event')
  @ApiOperation({ summary: 'Generic internal event callback (placeholder for future service-to-service integrations)' })
  internalCallback(@Body() body: Record<string, unknown>) {
    return {
      accepted: true,
      type: 'internal.callback',
      receivedAt: new Date().toISOString(),
      event: typeof body.event === 'string' ? body.event : null,
    };
  }
}
