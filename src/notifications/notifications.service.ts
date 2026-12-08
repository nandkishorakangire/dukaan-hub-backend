import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as http2 from 'http2';
type WebPushModule = typeof import('web-push');
import type { VerificationPurpose } from '../auth/verification-token';
import { EmailSenderProviderService } from '../auth/providers/email-sender.provider';
import type { PhoneOtpDelivery } from '../auth/providers/phone-otp.provider';
import { PhoneOtpProviderService } from '../auth/providers/phone-otp.provider';
import { PrismaService } from '../prisma/prisma.service';

type NotifPrefs = { in_app_enabled?: boolean; email_enabled?: boolean; push_enabled?: boolean; routing?: Record<string, { in_app?: boolean; email?: boolean; push?: boolean }> };

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private fcmAccessToken: { token: string; exp: number } | null = null;
  private apnsJwt: { token: string; exp: number } | null = null;
  private webpushMod: WebPushModule | null = null;

  private async getWebPush(): Promise<WebPushModule> {
    if (!this.webpushMod) {
      // web-push v4 is ESM-only; keep runtime dynamic import while TS compiles to CJS.
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<any>;
      const mod = await dynamicImport('web-push');
      this.webpushMod = ((mod as any).default ?? mod) as WebPushModule;
    }
    return this.webpushMod;
  }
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

  getPublicPushConfig() {
    const vapidPublicKey = this.config.get<string>('VAPID_PUBLIC_KEY') || '';
    const fcmConfigured = !!this.getFcmServiceAccount();
    const apnsConfigured = !!(this.config.get<string>('APNS_KEY_ID') && this.config.get<string>('APNS_TEAM_ID') && this.config.get<string>('APNS_BUNDLE_ID') && this.config.get<string>('APNS_PRIVATE_KEY'));
    const webPushConfigured = !!(vapidPublicKey && this.config.get<string>('VAPID_PRIVATE_KEY'));
    return {
      vapidPublicKey: vapidPublicKey || null,
      providers: {
        expo: true,
        fcm: fcmConfigured,
        apns: apnsConfigured,
        webpush: webPushConfigured,
      },
    };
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
        const result = await this.sendPushToToken(t, title, body, data);
        if (result.ok) anySent = true;
        if (result.permanentFail) await this.disablePushToken(t.id, result.reason);
      } catch (e) {
        this.logger.warn(`Push send failed for token ${t.id}: ${(e as any)?.message || e}`);
      }
    }
    return anySent;
  }

  private async disablePushToken(id: string, reason?: string) {
    await (this.prisma as any).pushDeviceToken.updateMany({ where: { id }, data: { enabled: false } }).catch(() => {});
    this.logger.warn(`Disabled push token ${id}${reason ? ': ' + reason : ''}`);
  }

  private async sendPushToToken(t: any, title: string, body?: string, data?: any): Promise<{ ok: boolean; permanentFail?: boolean; reason?: string }> {
    const token = String(t.token || '');
    const isExpo = t.provider === 'expo' || token.startsWith('ExponentPushToken[') || token.startsWith('ExpoPushToken[');
    if (isExpo) return this.sendExpoPush(token, title, body, data);
    if (t.provider === 'fcm') return this.sendFcmPush(token, title, body, data);
    if (t.provider === 'apns') return this.sendApnsPush(token, title, body, data);
    if (t.provider === 'webpush') return this.sendWebPush(token, title, body, data);
    this.logger.debug(`Push skipped: unknown provider ${t.provider}`);
    return { ok: false };
  }

  private async sendExpoPush(token: string, title: string, body?: string, data?: any): Promise<{ ok: boolean; permanentFail?: boolean; reason?: string }> {
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Accept-Encoding': 'gzip, deflate', 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: token, sound: 'default', title, body: body || '', data: data || {} }),
    });
    if (!res.ok) { this.logger.warn(`Expo push responded ${res.status}`); return { ok: false }; }
    const json: any = await res.json().catch(() => null);
    if (json?.data?.status === 'error') {
      const errCode = json.data.details?.error || '';
      const permanent = errCode === 'DeviceNotRegistered';
      this.logger.warn(`Expo push error: ${json.data.message || errCode}`);
      return { ok: false, permanentFail: permanent, reason: errCode || 'expo_error' };
    }
    return { ok: true };
  }

  private getFcmServiceAccount(): { projectId: string; clientEmail: string; privateKey: string } | null {
    const json = this.config.get<string>('FCM_SERVICE_ACCOUNT_JSON');
    if (json) {
      try {
        const sa = JSON.parse(json);
        if (sa.project_id && sa.client_email && sa.private_key) return { projectId: sa.project_id, clientEmail: sa.client_email, privateKey: String(sa.private_key).replace(/\\n/g, '\n') };
      } catch {}
    }
    const projectId = this.config.get<string>('FCM_PROJECT_ID') || '';
    const clientEmail = this.config.get<string>('FCM_CLIENT_EMAIL') || '';
    const privateKey = (this.config.get<string>('FCM_PRIVATE_KEY') || '').replace(/\\n/g, '\n');
    if (projectId && clientEmail && privateKey) return { projectId, clientEmail, privateKey };
    return null;
  }

  private async getFcmAccessToken(sa: { clientEmail: string; privateKey: string }): Promise<string | null> {
    const now = Math.floor(Date.now() / 1000);
    if (this.fcmAccessToken && this.fcmAccessToken.exp > now + 60) return this.fcmAccessToken.token;
    try {
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const claim = Buffer.from(JSON.stringify({ iss: sa.clientEmail, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })).toString('base64url');
      const unsigned = `${header}.${claim}`;
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(unsigned);
      signer.end();
      const sig = signer.sign(sa.privateKey).toString('base64url');
      const jwt = `${unsigned}.${sig}`;
      const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
      if (!res.ok) { this.logger.warn(`FCM OAuth token exchange failed ${res.status}`); return null; }
      const json: any = await res.json();
      if (!json.access_token) return null;
      this.fcmAccessToken = { token: json.access_token, exp: now + (Number(json.expires_in) || 3600) };
      return json.access_token;
    } catch (e) {
      this.logger.warn(`FCM OAuth failed: ${(e as any)?.message || e}`);
      return null;
    }
  }

  private async sendFcmPush(token: string, title: string, body?: string, data?: any): Promise<{ ok: boolean; permanentFail?: boolean; reason?: string }> {
    const sa = this.getFcmServiceAccount();
    if (!sa) { this.logger.debug('FCM push skipped: service account not configured'); return { ok: false }; }
    const accessToken = await this.getFcmAccessToken(sa);
    if (!accessToken) return { ok: false };
    const message: any = {
      message: {
        token,
        notification: { title, body: body || '' },
        data: Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])),
        android: { priority: 'HIGH' },
        apns: { headers: { 'apns-priority': '10' } },
      },
    };
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.projectId)}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      let errStatus = '';
      try { errStatus = JSON.parse(txt)?.error?.status || ''; } catch {}
      const permanent = res.status === 404 || errStatus === 'UNREGISTERED' || errStatus === 'INVALID_ARGUMENT';
      this.logger.warn(`FCM send failed ${res.status}: ${txt.slice(0,200)}`);
      return { ok: false, permanentFail: permanent, reason: errStatus || `http_${res.status}` };
    }
    return { ok: true };
  }

  private async sendApnsPush(deviceToken: string, title: string, body?: string, data?: any): Promise<{ ok: boolean; permanentFail?: boolean; reason?: string }> {
    const keyId = this.config.get<string>('APNS_KEY_ID') || '';
    const teamId = this.config.get<string>('APNS_TEAM_ID') || '';
    const bundleId = this.config.get<string>('APNS_BUNDLE_ID') || '';
    const privateKey = (this.config.get<string>('APNS_PRIVATE_KEY') || '').replace(/\\n/g, '\n');
    if (!keyId || !teamId || !bundleId || !privateKey) { this.logger.debug('APNs push skipped: APNs credentials not configured'); return { ok: false }; }
    try {
      const now = Math.floor(Date.now() / 1000);
      if (!this.apnsJwt || this.apnsJwt.exp < now + 60) {
        const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: keyId })).toString('base64url');
        const claims = Buffer.from(JSON.stringify({ iss: teamId, iat: now })).toString('base64url');
        const unsigned = `${header}.${claims}`;
        // APNs requires JOSE-format ECDSA signatures (raw R||S), not Node's default DER encoding.
        const sig = crypto.sign(null, Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
        this.apnsJwt = { token: `${unsigned}.${sig}`, exp: now + 3500 };
      }
      const prod = String(this.config.get<string>('APNS_PRODUCTION') || 'false') === 'true';
      const host = prod ? 'api.push.apple.com' : 'api.sandbox.push.apple.com';
      const payload = JSON.stringify({ aps: { alert: { title, body: body || '' }, sound: 'default' }, ...(data || {}) });
      const result = await new Promise<{ status: number; body: string }>((resolve) => {
        const client = http2.connect(`https://${host}`);
        client.on('error', () => { try { client.close(); } catch {} resolve({ status: 0, body: '' }); });
        const req = client.request({ ':method': 'POST', ':path': `/3/device/${deviceToken}`, 'authorization': `bearer ${this.apnsJwt!.token}`, 'apns-topic': bundleId, 'apns-push-type': 'alert', 'apns-priority': '10' });
        let code = 0; let body = '';
        req.on('response', (headers) => { code = Number(headers[':status'] || 0); });
        req.on('data', (chunk) => { body += chunk.toString(); });
        req.on('end', () => { try { client.close(); } catch {} resolve({ status: code, body }); });
        req.on('error', () => { try { client.close(); } catch {} resolve({ status: 0, body: '' }); });
        req.write(payload); req.end();
      });
      if (result.status >= 200 && result.status < 300) return { ok: true };
      let reason = '';
      try { reason = JSON.parse(result.body)?.reason || ''; } catch {}
      const permanent = result.status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered';
      this.logger.warn(`APNs push failed status ${result.status} ${reason}`);
      return { ok: false, permanentFail: permanent, reason: reason || `http_${result.status}` };
    } catch (e) {
      this.logger.warn(`APNs push failed: ${(e as any)?.message || e}`);
      return { ok: false };
    }
  }

  private async sendWebPush(token: string, title: string, body?: string, data?: any): Promise<{ ok: boolean; permanentFail?: boolean; reason?: string }> {
    const publicKey = this.config.get<string>('VAPID_PUBLIC_KEY') || '';
    const privateKey = this.config.get<string>('VAPID_PRIVATE_KEY') || '';
    const subject = this.config.get<string>('VAPID_SUBJECT') || 'mailto:admin@dukaanhub.com';
    let subscription: any = null;
    try { subscription = typeof token === 'string' ? JSON.parse(token) : token; } catch { subscription = null; }
    if (!subscription?.endpoint) {
      // Plain token (e.g. web FCM token) - try FCM if configured.
      return this.sendFcmPush(token, title, body, data);
    }
    if (!publicKey || !privateKey) { this.logger.debug('WebPush skipped: VAPID keys not configured'); return { ok: false }; }
    try {
      const webpush = await this.getWebPush();
      webpush.setVapidDetails(subject, publicKey, privateKey);
      await webpush.sendNotification(subscription, JSON.stringify({ title, body: body || '', data: data || {} }));
      return { ok: true };
    } catch (e: any) {
      const status = e?.statusCode || e?.status;
      const permanent = status === 404 || status === 410;
      this.logger.warn(`WebPush send failed: ${e?.message || e}`);
      return { ok: false, permanentFail: permanent, reason: `http_${status || 'error'}` };
    }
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
