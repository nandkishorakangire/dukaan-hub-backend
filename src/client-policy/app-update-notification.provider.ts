import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type AppUpdatePushPayload = {
  type: 'app-update';
  message: string;
  downloadUrl?: string;
  platforms?: string[];
};

/**
 * Push delivery adapter. A configured webhook forwards the notice to whatever
 * push provider actually owns the device tokens (FCM/APNs/Expo); when it is not
 * configured, realtime delivery still works and the notice is simply skipped.
 */
@Injectable()
export class AppUpdateNotificationProvider {
  private readonly logger = new Logger(AppUpdateNotificationProvider.name);

  constructor(private readonly config: ConfigService) {}

  async send(payload: AppUpdatePushPayload): Promise<'sent' | 'skipped' | 'failed'> {
    const url = this.config.get<string>('storeUpdate.pushWebhookUrl');
    if (!url) return 'skipped';

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token = this.config.get<string>('storeUpdate.pushWebhookToken');
      if (token) headers.Authorization = `Bearer ${token}`;

      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        this.logger.warn(`App update push webhook returned ${response.status}`);
        return 'failed';
      }
      return 'sent';
    } catch (error) {
      this.logger.warn(`App update push webhook failed: ${String(error).slice(0, 120)}`);
      return 'failed';
    }
  }
}
