import { Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../common/decorators/roles.decorator';
import { CdnService } from './cdn.service';

@ApiTags('cdn-admin')
@ApiBearerAuth()
@Controller('cdn/admin')
export class CdnAdminController {
  constructor(private readonly cdn: CdnService) {}

  @Get('cache')
  @Roles(Role.admin)
  @ApiOperation({ summary: 'Image CDN disk cache statistics (admin)' })
  cacheStats() {
    return this.cdn.getCacheStats();
  }

  @Post('cache/purge')
  @Roles(Role.admin)
  @ApiOperation({ summary: 'Purge the image CDN disk cache (admin)' })
  purgeCache() {
    return this.cdn.purgeCache();
  }
}
