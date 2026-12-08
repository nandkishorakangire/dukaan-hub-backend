import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';

export interface SettingItem {
  key: string;
  value: string;
  note?: string;
}

export interface SettingsGroup {
  title: string;
  description: string;
  items: SettingItem[];
}

export interface SettingsResponse {
  generatedAt: string;
  groups: SettingsGroup[];
}

/** Never echo secrets or full connection strings to the public dashboard. */
function secretState(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || /^change-me/i.test(text)) return 'Not configured';
  return 'Configured';
}

const SECRET_KEY_RE = /(SECRET|TOKEN|PASSWORD|PRIVATE|DATABASE_URL|JWT|API_KEY|SERVICE_ACCOUNT|WEBHOOK_SECRET|RAZORPAY_KEY_SECRET|SMTP_PASS|FIREBASE|VAPID_PRIVATE)/i;
const EDITABLE_PREFIXES = ['CLIENT_POLICY_', 'STORE_UPDATE_', 'FEATURE_', 'MAINTENANCE_', 'APP_'];
const EDITABLE_KEYS = new Set([
  'CLIENT_POLICY_FORCE_UPDATE','CLIENT_POLICY_MIN_APP_VERSION','CLIENT_POLICY_MIN_BUILD_VERSION','CLIENT_POLICY_MESSAGE','CLIENT_POLICY_WEB_FALLBACK_URL',
  'STORE_UPDATE_LATEST_VERSION','STORE_UPDATE_ANDROID_URL','STORE_UPDATE_IOS_URL','STORE_UPDATE_WEB_URL','STORE_UPDATE_MESSAGE',
  'MAINTENANCE_MODE','APP_ANNOUNCEMENT',
]);

@Injectable()
export class ServerSettingsService {
  constructor(private readonly config: ConfigService, private readonly settings: SettingsService, private readonly audit: AuditService) {}

  getSettings(): SettingsResponse {
    const text = (key: string) => this.config.get<string>(key) ?? '';
    const count = (key: string) => this.config.get<number>(key) ?? 0;
    const flag = (key: string) => (this.config.get<boolean>(key) === true ? 'Enabled' : 'Disabled');
    const list = (key: string) => (this.config.get<string[]>(key) ?? []).join(', ') || 'None';

    return {
      generatedAt: new Date().toISOString(),
      groups: [
        {
          title: 'Runtime',
          description: 'Process and deployment basics',
          items: [
            { key: 'NODE_ENV', value: text('nodeEnv') || 'development' },
            { key: 'API version', value: process.env.npm_package_version ?? '1.0.0' },
            { key: 'PORT', value: String(count('port') || 4000) },
            { key: 'Public base URL', value: text('publicBaseUrl') || '—' },
            { key: 'Process uptime', value: `${Math.floor(process.uptime())}s` },
            { key: 'Global prefix', value: 'api/v1' },
          ],
        },
        {
          title: 'HTTP & uploads',
          description: 'CORS, upload limits and rate limiting',
          items: [
            {
              key: 'CORS origins',
              value: list('corsOrigins'),
              note: 'Deployed web client is always allowed',
            },
            { key: 'Upload directory', value: text('uploadDir') || 'uploads' },
            { key: 'Max upload size', value: `${count('maxUploadMb') || 5} MB` },
            { key: 'Rate limit window', value: `${count('throttle.ttl') || 60}s` },
            { key: 'Rate limit requests', value: String(count('throttle.limit') || 120) },
          ],
        },
        {
          title: 'Authentication',
          description: 'Token lifetimes and enabled sign-in providers',
          items: [
            { key: 'Access token TTL', value: text('jwt.accessTtl') || '—' },
            { key: 'Refresh token TTL', value: text('jwt.refreshTtl') || '—' },
            { key: 'OTP TTL', value: `${count('auth.otpTtlMinutes') || 10} min` },
            { key: 'OTP max attempts', value: String(count('auth.otpMaxAttempts') || 5) },
            { key: 'Password reset TTL', value: `${count('auth.resetTtlMinutes') || 30} min` },
            { key: 'Expose codes (non-prod)', value: flag('auth.exposeCodes') },
            { key: 'Password providers', value: text('auth.passwordProviders') || '—' },
            { key: 'Phone OTP providers', value: text('auth.phoneOtpProviders') || '—' },
            { key: 'Email providers', value: text('email.providers') || '—' },
            { key: 'Email sender', value: text('email.from') || '—' },
          ],
        },
        {
          title: 'Commerce',
          description: 'Delivery, payment and settlement policy',
          items: [
            { key: 'Payments auto-confirm', value: flag('payments.autoConfirm') },
            {
              key: 'Free delivery threshold',
              value: `₹${count('payments.freeDeliveryThreshold')}`,
            },
            { key: 'Delivery fee', value: `₹${count('payments.deliveryFee')}` },
            { key: 'Handling fee', value: `₹${count('payments.handlingFee')}` },
            { key: 'Fast delivery surcharge', value: `₹${count('payments.fastDeliveryFee')}` },
            {
              key: 'Pay-later monthly limit',
              value: String(count('payments.payLaterMonthlyLimit')),
            },
          ],
        },
        {
          title: 'Refunds & Reconciliation',
          description: 'Safe operational status (no secrets)',
          items: [
            { key: 'Razorpay configured', value: secretState(text('payments.razorpayKeyId')) },
            { key: 'Webhook signature verification', value: secretState(text('payments.razorpayWebhookSecret')) !== 'Not configured' || secretState(text('payments.webhookSecret')) !== 'Not configured' ? 'Configured' : 'Not configured' },
            { key: 'Reconciliation mode', value: 'DB-preferred (manual/auto-sync endpoints available)' },
            { key: 'Audit logs', value: 'Append-only (DB trigger), 90d hot / 7y archive policy' },
          ],
        },
        {
          title: 'Client policy & updates',
          description: 'Rules served to installed DukaanHub apps',
          items: [
            { key: 'Policy version', value: String(count('clientPolicy.policyVersion') || 1) },
            { key: 'Force update', value: flag('clientPolicy.force') },
            { key: 'Force OTA update', value: flag('clientPolicy.forceOtaUpdate') },
            { key: 'Min app version', value: text('clientPolicy.minAppVersion') || 'Not enforced' },
            {
              key: 'Min build version',
              value: text('clientPolicy.minBuildVersion') || 'Not enforced',
            },
            {
              key: 'Min runtime version',
              value: text('clientPolicy.minRuntimeVersion') || 'Not enforced',
            },
            {
              key: 'Expected API origin',
              value: text('clientPolicy.expectedApiOrigin') || 'Not enforced',
            },
            { key: 'Latest store version', value: text('storeUpdate.latestVersion') || '—' },
            { key: 'Latest store build', value: text('storeUpdate.latestBuildVersion') || '—' },
          ],
        },
        {
          title: 'Automated testing',
          description: 'Frontend Jest suite used by the monitoring tab',
          items: [
            { key: 'Project path', value: text('automatedTesting.projectPath') || '—' },
            { key: 'Run timeout', value: `${count('automatedTesting.timeoutMs') || 180000} ms` },
          ],
        },
        {
          title: 'Integrations',
          description: 'Only presence is reported; values are never shown',
          items: [
            { key: 'Database URL', value: secretState(process.env.DATABASE_URL) },
            {
              key: 'JWT access secret',
              value: secretState(text('jwt.accessSecret') || process.env.JWT_ACCESS_SECRET),
            },
            {
              key: 'JWT refresh secret',
              value: secretState(text('jwt.refreshSecret') || process.env.JWT_REFRESH_SECRET),
            },
            {
              key: 'Google OAuth',
              value: secretState(text('auth.googleWebClientId') || process.env.GOOGLE_CLIENT_ID),
            },
            { key: 'Apple sign-in', value: secretState(text('auth.appleClientId')) },
            {
              key: 'Firebase',
              value: secretState(
                text('auth.firebaseWebApiKey') || text('auth.firebaseServiceAccountJson'),
              ),
            },
            { key: 'Razorpay key', value: secretState(text('payments.razorpayKeyId')) },
            { key: 'Razorpay secret', value: secretState(text('payments.razorpayKeySecret')) },
            { key: 'Razorpay webhook secret', value: secretState(text('payments.razorpayWebhookSecret')) },
            { key: 'Internal payment webhook secret', value: secretState(text('payments.webhookSecret')) },
            { key: 'Resend email', value: secretState(process.env.RESEND_API_KEY) },
            { key: 'SMTP', value: secretState(text('notifications.smtpHost')) },
            { key: 'Fast2SMS', value: secretState(text('notifications.fast2smsApiKey')) },
            {
              key: 'Video analytics signing',
              value: secretState(text('videoAnalytics.signingSecret')),
            },
          ],
        },
      ],
    };
  }

  async getEditableConfig() {
    const rows = await this.settings.listAll();
    const editable = Object.keys(rows)
      .filter((k) => (EDITABLE_KEYS.has(k) || EDITABLE_PREFIXES.some((p) => k.startsWith(p))) && !SECRET_KEY_RE.test(k))
      .sort()
      .map((key) => ({ key, value: rows[key], editable: true }));
    return { generatedAt: new Date().toISOString(), items: editable, allowlistPrefixes: EDITABLE_PREFIXES, allowlistKeys: Array.from(EDITABLE_KEYS) };
  }

  async updateEditableConfig(actor: { id: string; name?: string; role?: string }, key: string, value: string) {
    if (!key || typeof key !== 'string') throw new BadRequestException('key is required');
    if (SECRET_KEY_RE.test(key)) throw new BadRequestException('Secret keys cannot be edited via monitor');
    const allowed = EDITABLE_KEYS.has(key) || EDITABLE_PREFIXES.some((p) => key.startsWith(p));
    if (!allowed) throw new BadRequestException('Key is not allowlisted for monitor config editing');
    if (typeof value !== 'string') throw new BadRequestException('value must be a string');
    const next = value.trim();
    await this.settings.set(key, next);
    await this.audit.log({ actorId: actor.id, actorName: actor.name, actorType: actor.role as any, source: 'api', action: 'monitor.config.update', entityType: 'setting', entityId: key, details: { key, valueLength: next.length } as any });
    return { ok: true, key, value: next };
  }
}
