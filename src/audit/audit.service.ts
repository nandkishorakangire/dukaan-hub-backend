import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { currentRequestId, requestContext } from '../common/request-context';
import { AuthenticatedUser, hasRole, isAdmin, isFullAdmin } from '../common/types/authenticated-user';
import { DbService } from '../db/db.service';
import { SettingsService } from '../settings/settings.service';

type AuditScope = 'all' | 'finance' | 'support' | 'seller_own' | 'none';

const SENSITIVE_AUDIT_KEY_RE = /(password|secret|token|api[-_]?key|authorization|signature|private[-_]?key|service[-_]?account)/i;

function sanitizeAuditValue(value: unknown, key?: string): unknown {
  if (key && SENSITIVE_AUDIT_KEY_RE.test(key)) return '[REDACTED]';
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((v) => sanitizeAuditValue(v));
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = sanitizeAuditValue(v, k);
    return out;
  }
  return value;
}

const FINANCE_ENTITY_TYPES = new Set(['payment', 'refund', 'dispute', 'reconciliation', 'reconciliation_mismatch', 'payment_webhook']);
const SUPPORT_ENTITY_TYPES = new Set(['order', 'customer', 'user', 'chat', 'dispute']);

function scopeFromAssignments(user: AuthenticatedUser, assignmentsRaw?: string): AuditScope | null {
  if (!assignmentsRaw) return null;
  try {
    const parsed = JSON.parse(assignmentsRaw);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.assignments) ? parsed.assignments : [];
    const match = list.find((a: any) => a?.user_id === user.id || (a?.email && a.email === user.email));
    const scope = match?.scope;
    if (scope === 'super' || scope === 'all') return 'all';
    if (scope === 'finance') return 'finance';
    if (scope === 'support') return 'support';
  } catch { /* ignore invalid JSON */ }
  return null;
}

function resolveScope(user: AuthenticatedUser, assignmentsRaw?: string): AuditScope {
  if (isFullAdmin(user)) return 'all';
  if (isAdmin(user)) {
    if (hasRole(user, ('finance' as Role))) return 'finance';
    if (hasRole(user, ('support' as Role))) return 'support';
    return scopeFromAssignments(user, assignmentsRaw) ?? 'all';
  }
  if (hasRole(user, Role.seller)) return 'seller_own';
  return 'none';
}

function scopeCondition(scope: AuditScope, userId: string, requestedEntityType?: string): Prisma.AuditLogWhereInput | null {
  if (scope === 'finance') {
    return { entity_type: requestedEntityType && FINANCE_ENTITY_TYPES.has(requestedEntityType) ? requestedEntityType : { in: [...FINANCE_ENTITY_TYPES] } };
  }
  if (scope === 'support') {
    return { entity_type: requestedEntityType && SUPPORT_ENTITY_TYPES.has(requestedEntityType) ? requestedEntityType : { in: [...SUPPORT_ENTITY_TYPES] } };
  }
  return null;
}

@Injectable()
export class AuditService {
  constructor(private readonly db: DbService, private readonly settings: SettingsService) {}

  async log(input: {
    actorId?: string | null;
    actorName?: string | null;
    actorType?: string | null;
    source?: string | null;
    requestId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    details?: Prisma.InputJsonValue;
  }) {
    const row = await this.db.create('auditLog', {
      data: {
        actor_id: input.actorId ?? null,
        actor_name: input.actorName ?? null,
        actor_type: input.actorType ?? (input.actorId ? 'admin' : 'system'),
        source: input.source ?? 'api',
        request_id: input.requestId ?? currentRequestId() ?? null,
        action: input.action,
        entity_type: input.entityType,
        entity_id: input.entityId ?? null,
        details: (sanitizeAuditValue(input.details) as Prisma.InputJsonValue | undefined) ?? undefined,
      },
    });
    const store = requestContext.getStore();
    if (store) store.auditLogged = true;
    return row;
  }


  private async sellerOwnWhere(userId: string): Promise<Prisma.AuditLogWhereInput> {
    const marketplaces = await this.db.findMany('marketplace', { where: { owner_id: userId }, select: { id: true } });
    const marketplaceIds = marketplaces.map((m: any) => m.id);
    if (marketplaceIds.length === 0) return { actor_id: userId };
    const [orders, payments, refunds, disputes] = await Promise.all([
      this.db.findMany('order', { where: { marketplace_id: { in: marketplaceIds } }, select: { id: true, buyer_id: true } }),
      this.db.findMany('payment', { where: { order: { marketplace_id: { in: marketplaceIds } } }, select: { id: true } }),
      this.db.findMany('refund', { where: { order: { marketplace_id: { in: marketplaceIds } } }, select: { id: true } }),
      this.db.findMany('dispute', { where: { order: { marketplace_id: { in: marketplaceIds } } }, select: { id: true } }),
    ]);
    const ors: Prisma.AuditLogWhereInput[] = [{ actor_id: userId }];
    if (orders.length) ors.push({ entity_type: 'order', entity_id: { in: orders.map((x) => x.id) } });
    if (payments.length) ors.push({ entity_type: 'payment', entity_id: { in: payments.map((x) => x.id) } });
    if (refunds.length) ors.push({ entity_type: 'refund', entity_id: { in: refunds.map((x) => x.id) } });
    if (disputes.length) ors.push({ entity_type: 'dispute', entity_id: { in: disputes.map((x) => x.id) } });
    const customerIds = [...new Set(orders.map((x) => x.buyer_id).filter(Boolean))];
    if (customerIds.length) ors.push({ entity_type: { in: ['customer', 'user'] }, entity_id: { in: customerIds } });
    ors.push({ entity_type: 'marketplace', entity_id: { in: marketplaceIds } });
    return { OR: ors };
  }

  async list(
    user: AuthenticatedUser,
    query: {
      page: number;
      limit: number;
      entityType?: string;
      entityId?: string;
      actorId?: string;
      actorType?: string;
      source?: string;
      action?: string;
      requestId?: string;
      dateFrom?: string;
      dateTo?: string;
    },
  ) {
    const cfg = await this.settings.list().catch(() => ({} as Record<string, string>));
    const scope = resolveScope(user, cfg.admin_role_assignments);
    if (scope === 'none') throw new ForbiddenException('Audit access denied');

    const where: Prisma.AuditLogWhereInput = {
      ...(query.entityType ? { entity_type: query.entityType } : {}),
      ...(query.entityId ? { entity_id: query.entityId } : {}),
      ...(query.requestId ? { request_id: query.requestId } : {}),
      ...(query.actorId ? { actor_id: query.actorId } : {}),
      ...(query.actorType ? { actor_type: query.actorType } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(query.action ? { action: { contains: query.action, mode: 'insensitive' } } : {}),
      ...(query.dateFrom || query.dateTo
        ? {
            created_at: {
              ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
              ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}),
            },
          }
        : {}),
    };

    const scopedWhere: Prisma.AuditLogWhereInput =
      scope === 'finance' || scope === 'support'
        ? { AND: [where, scopeCondition(scope, user.id, query.entityType)!] }
        : scope === 'seller_own'
          ? { AND: [where, await this.sellerOwnWhere(user.id)] }
          : where;

    const [data, total] = await this.db.transaction<any[]>([
      this.db.findMany('auditLog', {
        where: scopedWhere,
        orderBy: { created_at: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.count('auditLog', { where: scopedWhere }),
    ]);
    return { data, meta: { page: query.page, limit: query.limit, total, totalPages: Math.ceil(total / query.limit) }, scope };
  }

  async retentionSummary(user: AuthenticatedUser) {
    const cfg = await this.settings.list().catch(() => ({} as Record<string, string>));
    const scope = resolveScope(user, cfg.admin_role_assignments);
    if (scope === 'none' || scope === 'seller_own') throw new ForbiddenException('Audit access denied');
    const now = Date.now();
    const hotCutoff = new Date(now - 90 * 24 * 60 * 60 * 1000);
    const archiveCutoff = new Date(now - 7 * 365 * 24 * 60 * 60 * 1000);
    const scopeWhere = scope === 'finance' || scope === 'support' ? scopeCondition(scope, user.id) : null;
    const scopeFilter = scopeWhere ? { AND: [scopeWhere] } : {};
    const [total, hot, archiveEligible] = await Promise.all([
      this.db.count('auditLog', { where: scopeFilter }),
      this.db.count('auditLog', { where: { AND: [scopeFilter, { created_at: { gte: hotCutoff } }] } }),
      this.db.count('auditLog', { where: { AND: [scopeFilter, { created_at: { lt: archiveCutoff } }] } }),
    ]);
    return { total, hot_last_90_days: hot, older_than_90_days: total - hot, archive_eligible_older_than_7_years: archiveEligible, policy: { hot_days: 90, archive_years: 7, append_only: true } };
  }

  async export(
    user: AuthenticatedUser,
    query: { entityType?: string; entityId?: string; actorId?: string; actorType?: string; source?: string; action?: string; requestId?: string; dateFrom?: string; dateTo?: string; format?: 'csv' | 'json' },
  ) {
    const cfg = await this.settings.list().catch(() => ({} as Record<string, string>));
    const scope = resolveScope(user, cfg.admin_role_assignments);
    if (scope === 'none') throw new ForbiddenException('Audit access denied');
    const where: Prisma.AuditLogWhereInput = {
      ...(query.entityType ? { entity_type: query.entityType } : {}),
      ...(query.entityId ? { entity_id: query.entityId } : {}),
      ...(query.requestId ? { request_id: query.requestId } : {}),
      ...(query.actorId ? { actor_id: query.actorId } : {}),
      ...(query.actorType ? { actor_type: query.actorType } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(query.action ? { action: { contains: query.action, mode: 'insensitive' } } : {}),
      ...(query.dateFrom || query.dateTo ? { created_at: { ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}), ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}) } } : {}),
    };
    const scopedWhere: Prisma.AuditLogWhereInput =
      scope === 'finance' || scope === 'support'
        ? { AND: [where, scopeCondition(scope, user.id, query.entityType)!] }
        : scope === 'seller_own'
          ? { AND: [where, await this.sellerOwnWhere(user.id)] }
          : where;

    const rows = await this.db.findMany('auditLog', { where: scopedWhere, orderBy: { created_at: 'desc' }, take: 5000 });
    if (query.format === 'json') return { format: 'json', rows };
    const header = ['id', 'created_at', 'actor_id', 'actor_name', 'actor_type', 'source', 'action', 'entity_type', 'entity_id', 'details'];
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [header.join(',')];
    for (const r of rows) lines.push([r.id, r.created_at.toISOString(), r.actor_id, r.actor_name, r.actor_type, r.source, r.action, r.entity_type, r.entity_id, JSON.stringify(r.details ?? '')].map(esc).join(','));
    return { format: 'csv', filename: `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`, content: lines.join('\n') };
  }

  async archiveExport(user: AuthenticatedUser, format: 'csv' | 'json' = 'json') {
    const cfg = await this.settings.list().catch(() => ({} as Record<string, string>));
    const scope = resolveScope(user, cfg.admin_role_assignments);
    if (scope === 'none' || scope === 'seller_own') throw new ForbiddenException('Audit access denied');
    const cutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const scopeWhere = scope === 'finance' || scope === 'support' ? scopeCondition(scope, user.id) : null;
    const rows = await this.db.findMany('auditLog', {
      where: scopeWhere ? { AND: [scopeWhere, { created_at: { lt: cutoff } }] } : { created_at: { lt: cutoff } },
      orderBy: { created_at: 'desc' },
      take: 10000,
    });
    if (format === 'json') {
      return { format: 'json', filename: `audit-archive-${new Date().toISOString().slice(0, 10)}.json`, rows, meta: { count: rows.length, older_than_days: 90, append_only: true, note: 'Archive export only; no DB deletion performed.' } };
    }
    const header = ['id', 'created_at', 'actor_id', 'actor_name', 'actor_type', 'source', 'action', 'entity_type', 'entity_id', 'details'];
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [header.join(',')];
    for (const r of rows) lines.push([r.id, r.created_at.toISOString(), r.actor_id, r.actor_name, r.actor_type, r.source, r.action, r.entity_type, r.entity_id, JSON.stringify(r.details ?? '')].map(esc).join(','));
    return { format: 'csv', filename: `audit-archive-${new Date().toISOString().slice(0, 10)}.csv`, content: lines.join('\n'), meta: { count: rows.length, older_than_days: 90, append_only: true, note: 'Archive export only; no DB deletion performed.' } };
  }
}
