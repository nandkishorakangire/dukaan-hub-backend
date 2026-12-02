import { Injectable, Logger } from '@nestjs/common';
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

  /** Push delivery is provider/config dependent. This is an extensible no-op until FCM/APNs/WebPush is configured. */
  private async sendPushNotification(_userId: string, _title: string, _body?: string, _data?: any) {
    // TODO/integration: wire FCM/APNs/WebPush provider when credentials are configured.
    this.logger.debug('Push notification skipped: no push provider configured');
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
