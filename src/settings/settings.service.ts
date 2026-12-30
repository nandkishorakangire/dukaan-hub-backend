import { BadRequestException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import defaultFestivalConfig from './default-festival-config.json';
import defaultSplashAdsConfig from './default-splash-ads-config.json';

const ALLOWED_KEYS = new Set([
  'category_icon_mode',
  'support_email',
  'support_phone',
  'support_whatsapp',
  'terms_url',
  'privacy_url',
  'announcement_text',
  'important_messages',
  'maintenance_mode',
  'festival_config',
  'splash_ads_config',
  'festival_banner_dismiss_ttl_ms',
  // Refund/dispute/reconciliation policy config
  'refund_auto_enabled',
  'refund_auto_max_amount',
  'refund_approval_threshold_direct',
  'refund_approval_threshold_admin',
  'refund_allow_partial',
  'refund_allow_multiple_partial',
  'refund_shipping_refundable',
  'refund_tip_refundable',
  'refund_donations_refundable',
  'refund_platform_fee_refundable',
  'dispute_provider_integration_enabled',
  'dispute_seller_evidence_enabled',
  'dispute_seller_evidence_types',
  'dispute_evidence_text_enabled',
  'dispute_evidence_image_enabled',
  'dispute_evidence_pdf_enabled',
  'dispute_evidence_link_enabled',
  'dispute_evidence_due_dates_enabled',
  'dispute_sla_reminders_enabled',
  'reconciliation_auto_sync_enabled',
  'reconciliation_source_of_truth',
  // Marketplace settlement split config (percent strings; unset = 0)
  'platform_commission_percent',
  'commission_gst_percent',
  'razorpay_route_enabled',
  'default_payment_gateway',
  'platform_route_account_id',
  // Legal document content/config (editable in Admin; public pages render these)
  'legal_entity_name',
  'legal_trading_name',
  'refund_timeline_business_days',
  'legal_terms_content',
  'legal_privacy_content',
  'legal_refund_policy_content',
  'legal_shipping_policy_content',
  'legal_contact_content',
  // RBAC / permissions (JSON)
  'admin_role_assignments',
  'refund_seller_permissions',
]);

@Injectable()
export class SettingsService {
  constructor(private readonly db: DbService) {}

  async list() {
    const rows = await this.db.findMany('appSetting', { orderBy: { key: 'asc' } });
    const map: Record<string, string> = {};
    for (const row of rows) {
      if (ALLOWED_KEYS.has(row.key)) map[row.key] = row.value;
    }
    // ensure known keys are present
    for (const key of ALLOWED_KEYS) {
      if (!(key in map)) {
        map[key] =
          key === 'category_icon_mode'
            ? 'emoji'
            : key === 'festival_config'
              ? JSON.stringify(defaultFestivalConfig)
              : key === 'splash_ads_config'
                ? JSON.stringify(defaultSplashAdsConfig)
                : key === 'important_messages'
                  ? '[]'
                  : key === 'platform_commission_percent'
                    ? '10'
                    : key === 'commission_gst_percent'
                      ? '18'
                      : key === 'razorpay_route_enabled'
                        ? 'true'
                        : key === 'refund_timeline_business_days'
                          ? '5-7 business days'
                          : key === 'default_payment_gateway'
                            ? 'razorpay'
                            : key === 'support_email'
                              ? 'support@dukaanhub.example'
                              : '';
      }
    }
    return map;
  }

  /** Internal read-only view used only by callers that apply their own strict allowlist. */
  async listAll() {
    const rows = await this.db.findMany('appSetting', { orderBy: { key: 'asc' } });
    return Object.fromEntries(rows.map((row: any) => [row.key, row.value])) as Record<
      string,
      string
    >;
  }

  /** One setting by key (null when absent). */
  async get(key: string): Promise<string | null> {
    const row = await this.db.findOne('appSetting', { where: { key } });
    return (row as any)?.value ?? null;
  }

  async listPublic() {
    const all = await this.list();
    const publicKeys = new Set([
      'category_icon_mode',
      'support_email',
      'support_phone',
      'support_whatsapp',
      'terms_url',
      'privacy_url',
      'announcement_text',
      'important_messages',
      'maintenance_mode',
      'festival_config',
      'splash_ads_config',
      'festival_banner_dismiss_ttl_ms',
      'legal_entity_name',
      'legal_trading_name',
      'refund_timeline_business_days',
      'legal_terms_content',
      'legal_privacy_content',
      'legal_refund_policy_content',
      'legal_shipping_policy_content',
      'legal_contact_content',
    ]);
    return Object.fromEntries(Object.entries(all).filter(([key]) => publicKeys.has(key)));
  }

  async set(key: string, value: string) {
    await this.db.upsert('appSetting', {
      where: { key },
      create: { key, value: String(value) },
      update: { value: String(value) },
    });
    return { key, value: String(value) };
  }

  async update(values: Record<string, string>) {
    const entries = Object.entries(values);
    for (const [key, value] of entries) {
      if (!ALLOWED_KEYS.has(key)) throw new BadRequestException(`Unknown setting: ${key}`);
      if (key === 'category_icon_mode' && !['emoji', 'icons'].includes(value)) {
        throw new BadRequestException('Invalid category_icon_mode');
      }
      if (key === 'important_messages' && value) {
        let parsed: any;
        try {
          parsed = JSON.parse(value);
        } catch {
          throw new BadRequestException('important_messages must be valid JSON');
        }
        if (!Array.isArray(parsed)) {
          throw new BadRequestException('important_messages must be an array');
        }
        const ids = new Set<string>();
        for (const m of parsed) {
          const ok =
            m &&
            typeof m.id === 'string' &&
            m.id.trim().length > 0 &&
            !ids.has(m.id.trim()) &&
            typeof m.label === 'string' &&
            m.label.trim().length > 0 &&
            (m.level === undefined || ['info', 'sale', 'update', 'warning'].includes(m.level)) &&
            (m.priority === undefined || typeof m.priority === 'number') &&
            (m.leadDays === undefined || (typeof m.leadDays === 'number' && m.leadDays >= 0)) &&
            (m.platform === undefined || ['all', 'mobile', 'desktop'].includes(m.platform)) &&
            (m.startsAt === undefined ||
              m.startsAt === null ||
              !Number.isNaN(Date.parse(m.startsAt))) &&
            (m.endsAt === undefined || m.endsAt === null || !Number.isNaN(Date.parse(m.endsAt)));
          if (!ok) {
            throw new BadRequestException(
              'Each important message needs a unique id and label, with optional level (info|sale|update|warning), priority, leadDays, platform (all|mobile|desktop), startsAt and endsAt',
            );
          }
          ids.add(m.id.trim());
        }
      }
      if (key === 'festival_banner_dismiss_ttl_ms' && value) {
        const v = Number(value);
        if (!Number.isFinite(v) || !Number.isInteger(v) || v < 0 || v > 24 * 60 * 60 * 1000) {
          throw new BadRequestException(
            'festival_banner_dismiss_ttl_ms must be an integer between 0 and 86400000',
          );
        }
      }
      if (key === 'festival_config' && value) {
        let parsed: any;
        try {
          parsed = JSON.parse(value);
        } catch {
          throw new BadRequestException('festival_config must be valid JSON');
        }
        if (!Array.isArray(parsed)) {
          throw new BadRequestException('festival_config must be an array');
        }
        for (const f of parsed) {
          const ok =
            f &&
            typeof f.name === 'string' &&
            typeof f.label === 'string' &&
            typeof f.emoji === 'string' &&
            typeof f.color === 'string' &&
            typeof f.tint === 'string' &&
            typeof f.border === 'string' &&
            Number.isInteger(f.month) &&
            f.month >= 1 &&
            f.month <= 12 &&
            Number.isInteger(f.dayStart) &&
            Number.isInteger(f.dayEnd) &&
            f.dayStart >= 1 &&
            f.dayEnd <= 31 &&
            f.dayStart <= f.dayEnd;
          if (!ok) {
            throw new BadRequestException(
              'Each festival needs name, label, emoji, color, tint, border, month (1-12) and dayStart <= dayEnd',
            );
          }
        }
      }
      if (key === 'splash_ads_config' && value) {
        let parsed: any;
        try {
          parsed = JSON.parse(value);
        } catch {
          throw new BadRequestException('splash_ads_config must be valid JSON');
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new BadRequestException('splash_ads_config must be an object');
        }
        if (
          parsed.adsPerRun !== undefined &&
          parsed.adsPerRun !== 'all' &&
          !(Number.isInteger(parsed.adsPerRun) && parsed.adsPerRun >= 1)
        ) {
          throw new BadRequestException(
            'splash_ads_config.adsPerRun must be "all" or a positive integer',
          );
        }
        if (parsed.adOrder !== undefined && !['priority', 'random'].includes(parsed.adOrder)) {
          throw new BadRequestException('splash_ads_config.adOrder must be priority or random');
        }
        if (
          parsed.blockingMode !== undefined &&
          !['gate', 'overlay'].includes(parsed.blockingMode)
        ) {
          throw new BadRequestException('splash_ads_config.blockingMode must be gate or overlay');
        }
        if (parsed.resumeEnabled !== undefined && typeof parsed.resumeEnabled !== 'boolean') {
          throw new BadRequestException('splash_ads_config.resumeEnabled must be boolean');
        }
        for (const [k, max] of [
          ['resumeCooldownMs', 24 * 60 * 60 * 1000],
          ['resumeMinBackgroundMs', 60 * 60 * 1000],
          ['adsCacheTtlMs', 24 * 60 * 60 * 1000],
        ] as const) {
          const v = (parsed as any)[k];
          if (v !== undefined && !(Number.isInteger(v) && v >= 0 && v <= max)) {
            throw new BadRequestException(
              `splash_ads_config.${k} must be an integer between 0 and ${max}`,
            );
          }
        }
        for (const [k, min, max] of [
          ['resumeMaxShowsPerAdInCooldown', 1, 20],
          ['resumeMinEligibleAdsForStrictCooldown', 1, 20],
        ] as const) {
          const v = (parsed as any)[k];
          if (v !== undefined && !(Number.isInteger(v) && v >= min && v <= max)) {
            throw new BadRequestException(
              `splash_ads_config.${k} must be an integer between ${min} and ${max}`,
            );
          }
        }
        if (parsed.adPlan !== undefined) {
          if (!Array.isArray(parsed.adPlan))
            throw new BadRequestException('splash_ads_config.adPlan must be an array');
          for (const entry of parsed.adPlan) {
            const ok =
              typeof entry === 'string' ||
              (Array.isArray(entry) && entry.every((x: any) => typeof x === 'string'));
            if (!ok)
              throw new BadRequestException(
                'splash_ads_config.adPlan entries must be strings or string arrays',
              );
          }
        }
      }
      if (['admin_role_assignments', 'refund_seller_permissions'].includes(key) && value) {
        let parsed: any;
        try {
          parsed = JSON.parse(value);
        } catch {
          throw new BadRequestException(`${key} must be valid JSON`);
        }
        if (key === 'refund_seller_permissions') {
          const validatePerm = (p: any, label: string) => {
            if (p == null || typeof p !== 'object')
              throw new BadRequestException(`${label} must be an object`);
            for (const k of ['max_amount', 'direct_threshold', 'admin_threshold']) {
              if (p[k] != null && !(Number(p[k]) >= 0))
                throw new BadRequestException(`${label}.${k} must be a non-negative number`);
            }
            for (const k of ['allowed_reasons', 'allowed_modes', 'allowed_refund_types']) {
              if (p[k] != null && !Array.isArray(p[k]))
                throw new BadRequestException(`${label}.${k} must be an array`);
            }
          };
          if (parsed.default) validatePerm(parsed.default, 'refund_seller_permissions.default');
          if (parsed.sellers && typeof parsed.sellers === 'object') {
            for (const [sid, sp] of Object.entries(parsed.sellers))
              validatePerm(sp, `refund_seller_permissions.sellers.${sid}`);
          }
        }
      }
      await this.db.upsert('appSetting', {
        where: { key },
        create: { key, value: String(value) },
        update: { value: String(value) },
      });
    }
    return this.list();
  }
}
