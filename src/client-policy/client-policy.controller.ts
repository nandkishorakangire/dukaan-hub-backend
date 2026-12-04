import { Body, Controller, Get, Header, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Public } from '../common/decorators/public.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { AdminScopes } from '../common/decorators/admin-scope.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { AuditService } from '../audit/audit.service';
import type { AppConfig } from '../config/configuration';
import { Role } from '@prisma/client';
import { ClientPolicyService } from './client-policy.service';
import { AppUpdateNotificationDto } from './dto/app-update-notification.dto';

@ApiTags('app')
@Controller()
export class ClientPolicyController {
  constructor(private readonly config: ConfigService) {}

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
}

@ApiTags('admin-client-policy')
@ApiBearerAuth()
@Roles(Role.admin)
@AdminScopes('all')
@Controller('admin/client-policy')
export class AdminClientPolicyController {
  constructor(
    private readonly service: ClientPolicyService,
    private readonly audit: AuditService,
  ) {}

  @Post('notify')
  @ApiOperation({ summary: 'Broadcast an app-update notice to installed apps (admin)' })
  async notify(@CurrentUser() user: AuthenticatedUser, @Body() dto: AppUpdateNotificationDto) {
    const result = await this.service.broadcast(dto);
    await this.audit.log({
      actorId: user.id,
      actorName: user.name,
      actorType: (user as any).role, source: 'api',
      action: 'client_policy.notify',
      entityType: 'client_policy',
      details: dto as any,
    });
    return result;
  }
}
