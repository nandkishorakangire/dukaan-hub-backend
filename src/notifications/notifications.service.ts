import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { VerificationPurpose } from '../auth/verification-token';
import { EmailSenderProviderService } from '../auth/providers/email-sender.provider';
import type { PhoneOtpDelivery } from '../auth/providers/phone-otp.provider';
import { PhoneOtpProviderService } from '../auth/providers/phone-otp.provider';
import { PrismaService } from '../prisma/prisma.service';

type NotifPrefs = { in_app_enabled?: boolean; email_enabled?: boolean; push_enabled?: boolean; routing?: Record<string, { in_app?: boolean; email?: boolean; push?: boolean }> };

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  constructor(
    private readonly emailSender: EmailSenderProviderService,
    private readonly phoneOtp: PhoneOtpProviderService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async sendEmailCode(email: string, code: string, purpose: VerificationPurpose): Promise<void> {
    await this.emailSender.sendVerificationCode(email, code, purpose);
  }

  async sendPasswordResetEmail(email: string, code: string, resetToken: string, expiresInMinutes: number): Promise<void> {
    await this.emailSender.sendPasswordReset(email, code, resetToken, expiresInMinutes);
  }

  async sendSmsCode(phone: string, code: string): Promise<PhoneOtpDelivery> {
    return this.phoneOtp.send(phone, code);
  }

  async getPreferences(userId: string) {
    const row = await (this.prisma as any).notificationPreference.findUnique({ where: { user_id: userId } }).catch(() => null);
    return {
      user_id: userId,
      in_app_enabled: row?.in_app_enabled ?? true,
      email_enabled: row?.email_enabled ?? false,
      push_enabled: row?.push_enabled ?? false,
      routing: (row?.routing as any) ?? {},
    };
  }

  async upsertPreferences(userId: string, prefs: NotifPrefs) {
    const data: any = {};
    if (prefs.in_app_enabled !== undefined) data.in_app_enabled = !!prefs.in_app_enabled;
    if (prefs.email_enabled !== undefined) data.email_enabled = !!prefs.email_enabled;
    if (prefs.push_enabled !== undefined) data.push_enabled = !!prefs.push_enabled;
    if (prefs.routing !== undefined) data.routing = prefs.routing;
    const row = await (this.prisma as any).notificationPreference.upsert({
      where: { user_id: userId },
      create: { user_id: userId, in_app_enabled: data.in_app_enabled ?? true, email_enabled: data.email_enabled ?? false, push_enabled: data.push_enabled ?? false, routing: data.routing ?? {} },
      update: data,
    });
    return { user_id: userId, in_app_enabled: row.in_app_enabled, email_enabled: row.email_enabled, push_enabled: row.push_enabled, routing: row.routing ?? {} };
  }

  private resolveChannels(prefs: any, type: string) {
    const r = (prefs.routing || {})[type] || {};
    return {
      in_app: r.in_app ?? prefs.in_app_enabled ?? true,
      email: r.email ?? prefs.email_enabled ?? false,
      push: r.push ?? prefs.push_enabled ?? false,
    };
  }

  async dispatch(input: { user_id: string; type: string; title: string; body?: string; data?: any }) {
    const prefs = await this.getPreferences(input.user_id);
    const ch = this.resolveChannels(prefs, input.type);
    const result: any = { in_app: false, email: false, push: false };

    if (ch.in_app) {
      const row = await this.createNotification(input);
      result.in_app = !!row;
    }
    if (ch.email) {
      result.email = await this.sendNotificationEmail(input.user_id, input.title, input.body);
    }
    if (ch.push) {
      result.push = await this.sendPushNotification(input.user_id, input.title, input.body, input.data);
    }
    return result;
  }

  async dispatchMany(inputs: Array<{ user_id: string; type: string; title: string; body?: string; data?: any }>) {
    await Promise.all(inputs.map((i) => this.dispatch(i).catch(() => null)));
    return { count: inputs.length };
  }

  private async sendNotificationEmail(userId: string, title: string, body?: string) {
    try {
      const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
      if (!user?.email) return false;
      await this.emailSender.send({ to: user.email, subject: `[DukaanHub] ${title}`, text: body || title });
      return true;
    } catch (e) {
      this.logger.warn(`Email notification failed for ${userId}: ${(e as any)?.message || e}`);
      return false;
    }
  }

  async registerPushToken(userId: string, dto: { token: string; platform: string; provider?: string; device_id?: string }) {
    const token = String(dto.token || '').trim();
    if (!token) throw new BadRequestException('token is required');
    const platform = ['ios','android','web'].includes(dto.platform) ? dto.platform : 'web';
    const provider = dto.provider || (token.startsWith('ExponentPushToken[') || token.startsWith('ExpoPushToken[') ? 'expo' : 'fcm');
    const row = await (this.prisma as any).pushDeviceToken.upsert({
      where: { user_id_token: { user_id: userId, token } },
      create: { user_id: userId, token, platform, provider, device_id: dto.device_id, enabled: true, last_seen_at: new Date() },
      update: { platform, provider, device_id: dto.device_id, enabled: true, last_seen_at: new Date() },
    });
    return row;
  }

  async unregisterPushToken(userId: string, token: string) {
    await (this.prisma as any).pushDeviceToken.updateMany({ where: { user_id: userId, token }, data: { enabled: false } });
    return { ok: true };
  }

  async listPushTokens(userId: string) {
    return (this.prisma as any).pushDeviceToken.findMany({ where: { user_id: userId, enabled: true }, orderBy: { last_seen_at: 'desc' } });
  }

  private async sendPushNotification(userId: string, title: string, body?: string, data?: any) {
    const tokens = await (this.prisma as any).pushDeviceToken.findMany({ where: { user_id: userId, enabled: true } }).catch(() => []);
    if (!tokens.length) { this.logger.debug(`Push skipped for ${userId}: no enabled tokens`); return false; }
    let anySent = false;
    for (const t of tokens) {
      try {
        const ok = await this.sendPushToToken(t, title, body, data);
        anySent = anySent || ok;
      } catch (e) {
        this.logger.warn(`Push send failed for token ${t.id}: ${(e as any)?.message || e}`);
      }
    }
    return anySent;
  }

  private async sendPushToToken(t: any, title: string, body?: string, data?: any) {
    const token = String(t.token || '');
    const isExpo = t.provider === 'expo' || token.startsWith('ExponentPushToken[') || token.startsWith('ExpoPushToken[');
    if (isExpo) return this.sendExpoPush(token, title, body, data);
    if (t.provider === 'fcm') return this.sendFcmPush(token, title, body, data);
    if (t.provider === 'webpush') return this.sendWebPush(token, title, body, data);
    this.logger.debug(`Push skipped: unknown provider ${t.provider}`);
    return false;
  }

  private async sendExpoPush(token: string, title: string, body?: string, data?: any) {
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Accept-Encoding': 'gzip, deflate', 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: token, sound: 'default', title, body: body || '', data: data || {} }),
    });
    if (!res.ok) { this.logger.warn(`Expo push responded ${res.status}`); return false; }
    const json: any = await res.json().catch(() => null);
    if (json?.data?.status === 'error') { this.logger.warn(`Expo push error: ${json.data.message || json.data.details?.error}`); return false; }
    return true;
  }

  private async sendFcmPush(_token: string, _title: string, _body?: string, _data?: any) {
    // Config-dependent: requires FCM service account credentials (FCM_PROJECT_ID, FCM_CLIENT_EMAIL, FCM_PRIVATE_KEY or FCM_SERVICE_ACCOUNT_JSON).
    const projectId = this.config.get<string>('FCM_PROJECT_ID');
    if (!projectId) { this.logger.debug('FCM push skipped: FCM_PROJECT_ID not configured'); return false; }
    this.logger.warn('FCM push provider is configured partially; full FCM HTTP v1 delivery requires service-account OAuth implementation and credentials.');
    return false;
  }

  private async sendWebPush(_token: string, _title: string, _body?: string, _data?: any) {
    // Config-dependent: requires VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT and web-push library integration.
    const vapid = this.config.get<string>('VAPID_PUBLIC_KEY');
    if (!vapid) { this.logger.debug('WebPush skipped: VAPID_PUBLIC_KEY not configured'); return false; }
    this.logger.warn('WebPush provider is configured partially; full WebPush delivery requires web-push integration and credentials.');
    return false;
  }

  async createNotification(input: { user_id: string; type: string; title: string; body?: string; data?: any }) {
    return (this.prisma as any).notification.create({ data: { ...input } }).catch(() => null);
  }

  async createManyNotifications(inputs: Array<{ user_id: string; type: string; title: string; body?: string; data?: any }>) {
    if (!inputs.length) return { count: 0 };
    return (this.prisma as any).notification.createMany({ data: inputs }).catch(() => ({ count: 0 }));
  }

  async listForUser(userId: string, query: { page: number; limit: number; unreadOnly?: boolean }) {
    const where: any = { user_id: userId, ...(query.unreadOnly ? { read_at: null } : {}) };
    const [data, total, unreadCount] = await Promise.all([
      (this.prisma as any).notification.findMany({ where, orderBy: { created_at: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
      (this.prisma as any).notification.count({ where }),
      (this.prisma as any).notification.count({ where: { user_id: userId, read_at: null } }),
    ]);
    return { data, meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) }, unreadCount };
  }

  async unreadCount(userId: string) {
    const count = await (this.prisma as any).notification.count({ where: { user_id: userId, read_at: null } });
    return { count };
  }

  async markRead(userId: string, id: string) {
    await (this.prisma as any).notification.updateMany({ where: { id, user_id: userId, read_at: null }, data: { read_at: new Date() } });
    return { ok: true };
  }

  async markAllRead(userId: string) {
    const r = await (this.prisma as any).notification.updateMany({ where: { user_id: userId, read_at: null }, data: { read_at: new Date() } });
    return { ok: true, count: r.count };
  }
}
