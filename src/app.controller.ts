import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from './common/decorators/public.decorator';
import { ROUTES } from './common/constants/routes';

@ApiTags('app')
@Controller()
export class AppController {
  @Public()
  @Get()
  @ApiOperation({ summary: 'API metadata' })
  root() {
    return {
      name: 'DukaanHub API',
      version: '1.0.0',
      docs: ROUTES.docs,
      apiDocs: ROUTES.docsApi,
      webhookDocs: ROUTES.docsWebhooks,
      eventsDocs: ROUTES.docsEvents,
      health: ROUTES.health,
    };
  }
}
