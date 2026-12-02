import { Controller, Get } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { ServerUtilitiesService } from './server-utilities.service';

@Controller('monitor/utilities')
export class ServerUtilitiesController {
  constructor(private readonly utilities: ServerUtilitiesService) {}

  @Public()
  @Get('health')
  health() {
    return this.utilities.getHealth();
  }

  @Public()
  @Get('routes')
  routes() {
    return this.utilities.listRoutes();
  }
}
