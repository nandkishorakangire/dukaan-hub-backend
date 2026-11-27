import { Body, Controller, Get, Header, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import type { AppConfig } from '../config/configuration';
import { Role } from '@prisma/client';
import { ClientPolicyService } from './client-policy.service';
import { AppUpdateNotificationDto } from './dto/app-update-notification.dto';

/**
 * Public release metadata plus an admin broadcast channel. Installed apps read
 * the policy before any API call, and can still be reached through push when
 * REST/socket access is blocked.
 */
@ApiTags('app')
@Controller()
export class ClientPolicyController {
  constructor(
    private readonly config: ConfigService,
    private readonly service: ClientPolicyService,
  ) {}

  @Public()
  @Get('client-policy')
  @Header('Cache-Control', 'public, max-age=60, must-revalidate')
  @ApiOperation({ summary: 'Public client update/release policy' })
  getPolicy() {
    return { ...(this.config.get<AppConfig['clientPolicy']>('clientPolicy') ?? {}) };
  }

  @Public()
  @Get('store-update')
  @Header('Cache-Control', 'public, max-age=60, must-revalidate')
  @ApiOperation({ summary: 'Platform store-update metadata for the update adapters' })
  getStoreUpdate() {
    const store = this.config.get<AppConfig['storeUpdate']>('storeUpdate');
    const policy = this.config.get<AppConfig['clientPolicy']>('clientPolicy');
    const common = {
      latestVersion: store?.latestVersion || null,
      latestBuildVersion: store?.latestBuildVersion || null,
      force: store?.force ?? false,
      message: store?.message || '',
      downloadUrls: store?.downloadUrls ?? [],
    };

    return {
      policyVersion: policy?.policyVersion ?? 1,
      releases: {
        android: { ...common, platform: 'android', storeUrl: store?.androidStoreUrl || '' },
        ios: { ...common, platform: 'ios', storeUrl: store?.iosStoreUrl || '' },
        web: {
          ...common,
          platform: 'web',
          storeUrl: policy?.webFallbackUrl || policy?.websiteUrl || '',
        },
      },
    };
  }

  @Roles(Role.admin)
  @Post('client-policy/notify')
  @ApiOperation({ summary: 'Broadcast an app-update notice to installed apps' })
  notify(@Body() dto: AppUpdateNotificationDto) {
    return this.service.broadcast(dto);
  }
}
