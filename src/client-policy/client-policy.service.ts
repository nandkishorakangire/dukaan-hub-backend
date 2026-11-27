import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { AppConfig } from '../config/configuration';
import { RealtimeService } from '../realtime/realtime.service';
import {
  AppUpdateNotificationProvider,
  type AppUpdatePushPayload,
} from './app-update-notification.provider';
import type { AppUpdateNotificationDto } from './dto/app-update-notification.dto';

@Injectable()
export class ClientPolicyService {
  constructor(
    private readonly config: ConfigService,
    private readonly realtime: RealtimeService,
    private readonly push: AppUpdateNotificationProvider,
  ) {}

  private allowedDownloadUrls(): Set<string> {
    const policy = this.config.get<AppConfig['clientPolicy']>('clientPolicy');
    const store = this.config.get<AppConfig['storeUpdate']>('storeUpdate');
    const candidates = [
      ...(policy?.downloadUrls ?? []),
      policy?.fallbackDownloadUrl,
      policy?.androidStoreUrl,
      policy?.iosStoreUrl,
      policy?.webFallbackUrl,
      policy?.websiteUrl,
      ...(policy?.policyUrls ?? []),
      ...(store?.downloadUrls ?? []),
      store?.androidStoreUrl,
      store?.iosStoreUrl,
    ];
    return new Set(
      candidates
        .filter((url): url is string => typeof url === 'string' && Boolean(url.trim()))
        .map((url) => url.trim()),
    );
  }

  /**
   * Broadcasts through both channels: Socket.IO for apps that are still online,
   * and a push webhook for installs where only notifications are reachable.
   * The client re-validates the download URL against its installed policy.
   */
  async broadcast(dto: AppUpdateNotificationDto) {
    const store = this.config.get<AppConfig['storeUpdate']>('storeUpdate');
    const requestedUrl = dto.downloadUrl?.trim();
    if (requestedUrl && !this.allowedDownloadUrls().has(requestedUrl)) {
      throw new BadRequestException('downloadUrl must be configured in the client or store policy');
    }

    const payload: AppUpdatePushPayload = {
      type: 'app-update',
      message:
        dto.message || store?.message || 'A new version is required. Update the app to continue.',
      downloadUrl:
        requestedUrl ||
        store?.downloadUrls?.[0] ||
        store?.androidStoreUrl ||
        store?.iosStoreUrl ||
        undefined,
      platforms: dto.platforms,
    };

    this.realtime.emitToRoom('public', 'app-update', payload);
    this.realtime.emitToRoom('public', 'notification:new', payload);
    const push = await this.push.send(payload);

    return { broadcast: true, push, payload };
  }
}
