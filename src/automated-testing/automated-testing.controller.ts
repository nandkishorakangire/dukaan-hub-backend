import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { AutomatedTestingService } from './automated-testing.service';

@Controller('monitor/automated-testing')
export class AutomatedTestingController {
  constructor(private readonly service: AutomatedTestingService) {}

  @Public()
  @Get('status')
  status() {
    return this.service.getStatus();
  }

  @Public()
  @Get('results')
  results() {
    return this.service.getResults();
  }

  @Public()
  @Post('run')
  @HttpCode(202)
  run() {
    return this.service.start();
  }
}
