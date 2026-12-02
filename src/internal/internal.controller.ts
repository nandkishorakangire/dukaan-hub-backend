import { Controller, Get, UseGuards } from '@nestjs/common';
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
}
