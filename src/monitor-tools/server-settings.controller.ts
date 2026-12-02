import { Controller, Get } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator';
import { ServerSettingsService } from './server-settings.service';

@Controller('monitor/settings')
export class ServerSettingsController {
  constructor(private readonly settings: ServerSettingsService) {}

  @Public()
  @Get()
  get() {
    return this.settings.getSettings();
  }
}
