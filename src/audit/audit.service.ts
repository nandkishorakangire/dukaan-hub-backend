import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { AuthenticatedUser, isAdmin } from '../common/types/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

type AuditScope = 'all' | 'finance' | 'support' | 'seller_own' | 'none';

const FINANCE_ENTITY_TYPES = new Set(['payment', 'refund', 'dispute', 'reconciliation']);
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
  if (isAdmin(user)) {
    return scopeFromAssignments(user, assignmentsRaw) ?? 'all';
  }
  if (user.roles?.includes(Role.seller)) return 'seller_own';
  return 'none';
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService, private readonly settings: SettingsService) {}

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
    return this.prisma.auditLog.create({
      data: {
        actor_id: input.actorId ?? null,
        actor_name: input.actorName ?? null,
        actor_type: input.actorType ?? (input.actorId ? 'admin' : 'system'),
        source: input.source ?? 'api',
        request_id: input.requestId ?? null,
        action: input.action,
        entity_type: input.entityType,
        entity_id: input.entityId ?? null,
        details: input.details ?? undefined,
      },
    });
  }


  private async sellerOwnWhere(userId: string): Promise<Prisma.AuditLogWhereInput> {
    const marketplaces = await this.prisma.marketplace.findMany({ where: { owner_id: userId }, select: { id: true } });
    const marketplaceIds = marketplaces.map((m) => m.id);
    if (marketplaceIds.length === 0) return { actor_id: userId };
    const [orders, payments, refunds, disputes] = await Promise.all([
      this.prisma.order.findMany({ where: { marketplace_id: { in: marketplaceIds } }, select: { id: true } }),
      this.prisma.payment.findMany({ where: { order: { marketplace_id: { in: marketplaceIds } } }, select: { id: true } }),
      this.prisma.refund.findMany({ where: { order: { marketplace_id: { in: marketplaceIds } } }, select: { id: true } }),
      this.prisma.dispute.findMany({ where: { order: { marketplace_id: { in: marketplaceIds } } }, select: { id: true } }),
    ]);
    const ors: Prisma.AuditLogWhereInput[] = [{ actor_id: userId }];
    if (orders.length) ors.push({ entity_type: 'order', entity_id: { in: orders.map((x) => x.id) } });
    if (payments.length) ors.push({ entity_type: 'payment', entity_id: { in: payments.map((x) => x.id) } });
    if (refunds.length) ors.push({ entity_type: 'refund', entity_id: { in: refunds.map((x) => x.id) } });
    if (disputes.length) ors.push({ entity_type: 'dispute', entity_id: { in: disputes.map((x) => x.id) } });
    ors.push({ entity_type: 'marketplace', entity_id: { in: marketplaceIds } });
    return { OR: ors };
  }

  async list(
    user: AuthenticatedUser,
    query: {
      page: number;
      limit: number;
      entityType?: string;
      actorId?: string;
      actorType?: string;
      source?: string;
      action?: string;
      dateFrom?: string;
      dateTo?: string;
    },
  ) {
    const cfg = await this.settings.list().catch(() => ({} as Record<string, string>));
    const scope = resolveScope(user, cfg.admin_role_assignments);
    if (scope === 'none') throw new ForbiddenException('Audit access denied');

    const where: Prisma.AuditLogWhereInput = {
      ...(query.entityType ? { entity_type: query.entityType } : {}),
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

    if (scope === 'finance') {
      where.entity_type = query.entityType && FINANCE_ENTITY_TYPES.has(query.entityType) ? query.entityType : { in: [...FINANCE_ENTITY_TYPES] };
    } else if (scope === 'support') {
      where.entity_type = query.entityType && SUPPORT_ENTITY_TYPES.has(query.entityType) ? query.entityType : { in: [...SUPPORT_ENTITY_TYPES] };
    } else if (scope === 'seller_own') {
      const own = await this.sellerOwnWhere(user.id);
      Object.assign(where, own);
    }

    const [data, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.auditLog.count({ where }),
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
    const [total, hot, archiveEligible] = await Promise.all([
      this.prisma.auditLog.count(),
      this.prisma.auditLog.count({ where: { created_at: { gte: hotCutoff } } }),
      this.prisma.auditLog.count({ where: { created_at: { lt: archiveCutoff } } }),
    ]);
    return { total, hot_last_90_days: hot, older_than_90_days: total - hot, archive_eligible_older_than_7_years: archiveEligible, policy: { hot_days: 90, archive_years: 7, append_only: true } };
  }

  async export(
    user: AuthenticatedUser,
    query: { entityType?: string; actorId?: string; actorType?: string; source?: string; action?: string; dateFrom?: string; dateTo?: string; format?: 'csv' | 'json' },
  ) {
    const cfg = await this.settings.list().catch(() => ({} as Record<string, string>));
    const scope = resolveScope(user, cfg.admin_role_assignments);
    if (scope === 'none') throw new ForbiddenException('Audit access denied');
    const where: Prisma.AuditLogWhereInput = {
      ...(query.entityType ? { entity_type: query.entityType } : {}),
      ...(query.actorId ? { actor_id: query.actorId } : {}),
      ...(query.actorType ? { actor_type: query.actorType } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(query.action ? { action: { contains: query.action, mode: 'insensitive' } } : {}),
      ...(query.dateFrom || query.dateTo ? { created_at: { ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}), ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}) } } : {}),
    };
    if (scope === 'finance') where.entity_type = query.entityType && FINANCE_ENTITY_TYPES.has(query.entityType) ? query.entityType : { in: [...FINANCE_ENTITY_TYPES] };
    else if (scope === 'support') where.entity_type = query.entityType && SUPPORT_ENTITY_TYPES.has(query.entityType) ? query.entityType : { in: [...SUPPORT_ENTITY_TYPES] };
    else if (scope === 'seller_own') Object.assign(where, await this.sellerOwnWhere(user.id));

    const rows = await this.prisma.auditLog.findMany({ where, orderBy: { created_at: 'desc' }, take: 5000 });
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
    const rows = await this.prisma.auditLog.findMany({ where: { created_at: { lt: cutoff } }, orderBy: { created_at: 'desc' }, take: 10000 });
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
