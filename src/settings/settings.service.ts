import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const ALLOWED_KEYS = new Set([
  'category_icon_mode',
  'support_email',
  'support_phone',
  'support_whatsapp',
  'terms_url',
  'privacy_url',
  'announcement_text',
  'maintenance_mode',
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
  // RBAC / permissions (JSON)
  'admin_role_assignments',
  'refund_seller_permissions',
]);

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const rows = await this.prisma.appSetting.findMany({ orderBy: { key: 'asc' } });
    const map: Record<string, string> = {};
    for (const row of rows) {
      if (ALLOWED_KEYS.has(row.key)) map[row.key] = row.value;
    }
    // ensure known keys are present
    for (const key of ALLOWED_KEYS) {
      if (!(key in map)) map[key] = key === 'category_icon_mode' ? 'emoji' : '';
    }
    return map;
  }

  /** Internal read-only view used only by callers that apply their own strict allowlist. */
  async listAll() {
    const rows = await this.prisma.appSetting.findMany({ orderBy: { key: 'asc' } });
    return Object.fromEntries(rows.map((row) => [row.key, row.value])) as Record<string, string>;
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
      'maintenance_mode',
    ]);
    return Object.fromEntries(Object.entries(all).filter(([key]) => publicKeys.has(key)));
  }

  async set(key: string, value: string) {
    await this.prisma.appSetting.upsert({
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
      if (['admin_role_assignments', 'refund_seller_permissions'].includes(key) && value) {
        let parsed: any;
        try { parsed = JSON.parse(value); } catch { throw new BadRequestException(`${key} must be valid JSON`); }
        if (key === 'refund_seller_permissions') {
          const validatePerm = (p: any, label: string) => {
            if (p == null || typeof p !== 'object') throw new BadRequestException(`${label} must be an object`);
            for (const k of ['max_amount','direct_threshold','admin_threshold']) { if (p[k] != null && !(Number(p[k]) >= 0)) throw new BadRequestException(`${label}.${k} must be a non-negative number`); }
            for (const k of ['allowed_reasons','allowed_modes','allowed_refund_types']) { if (p[k] != null && !Array.isArray(p[k])) throw new BadRequestException(`${label}.${k} must be an array`); }
          };
          if (parsed.default) validatePerm(parsed.default, 'refund_seller_permissions.default');
          if (parsed.sellers && typeof parsed.sellers === 'object') {
            for (const [sid, sp] of Object.entries(parsed.sellers)) validatePerm(sp, `refund_seller_permissions.sellers.${sid}`);
          }
        }
      }
      await this.prisma.appSetting.upsert({
        where: { key },
        create: { key, value: String(value) },
        update: { value: String(value) },
      });
    }
    return this.list();
  }
}
