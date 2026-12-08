import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { DisputeStatus, Prisma, Role } from '@prisma/client';
import { paginate } from '../common/dto/pagination.dto';
import { AuthenticatedUser, isAdmin } from '../common/types/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { UploadsService } from '../uploads/uploads.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AddDisputeEvidenceDto, CreateDisputeDto, UpdateDisputeDto } from './dto/dispute.dto';

@Injectable()
export class DisputesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly uploads: UploadsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async adminList(query: { page: number; limit: number; status?: DisputeStatus }, actor?: AuthenticatedUser) {
    const where: Prisma.DisputeWhereInput = { ...(query.status ? { status: query.status } : {}) };
    if (actor && !isAdmin(actor)) {
      where.order = { marketplace: { owner_id: actor.id } } as any;
    }
    const [data, total] = await this.prisma.$transaction([
      this.prisma.dispute.findMany({
        where,
        include: {
          order: { select: { id: true, order_number: true, buyer: { select: { id: true, name: true, email: true } }, marketplace: { select: { id: true, name: true, owner_id: true } } } },
          payment: { select: { id: true, reference: true, provider: true, status: true } },
        },
        orderBy: { created_at: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.dispute.count({ where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  async getById(id: string, actor?: AuthenticatedUser) {
    const dispute = await this.prisma.dispute.findUnique({ where: { id }, include: { order: { include: { marketplace: { select: { owner_id: true } } } }, payment: true } });
    if (!dispute) throw new NotFoundException('Dispute not found');
    if (actor && !isAdmin(actor) && (dispute.order as any)?.marketplace?.owner_id !== actor.id) throw new ForbiddenException('Access denied');
    return dispute;
  }

  async create(dto: CreateDisputeDto, actorId: string) {
    return this.prisma.dispute.create({
      data: {
        order_id: dto.order_id,
        payment_id: dto.payment_id,
        provider: dto.provider,
        provider_dispute_id: dto.provider_dispute_id,
        reason: dto.reason,
        amount: dto.amount,
        currency: dto.currency ?? 'INR',
        evidence_due_at: dto.evidence_due_at ? new Date(dto.evidence_due_at) : undefined,
        opened_by_id: actorId,
      },
    });
  }

  async update(id: string, dto: UpdateDisputeDto, actorId: string) {
    const existing = await this.prisma.dispute.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Dispute not found');
    const data: Prisma.DisputeUpdateInput = {};
    const existingMetadata = (existing.metadata as any || {});
    if (dto.status !== undefined) data.status = dto.status;
    if (dto.reason !== undefined) data.reason = dto.reason;
    if (dto.resolution_note !== undefined) data.resolution_note = dto.resolution_note;
    if (dto.evidence_due_at !== undefined) data.evidence_due_at = new Date(dto.evidence_due_at);
    if (dto.penalty_amount !== undefined) (data as any).penalty_amount = dto.penalty_amount;
    if (dto.recovery_amount !== undefined) (data as any).recovery_amount = dto.recovery_amount;
    if (dto.recovery_status !== undefined) (data as any).recovery_status = dto.recovery_status;
    if (dto.manual_refund_link !== undefined) (data as any).manual_refund_link = dto.manual_refund_link;
    if (dto.assigned_to_id !== undefined) (data as any).assigned_to_id = dto.assigned_to_id;
    if (dto.notes !== undefined) (data as any).notes = dto.notes;
    const metadataPatch: Record<string, unknown> = {};
    if (dto.seller_evidence_enabled !== undefined) metadataPatch.seller_evidence_enabled = dto.seller_evidence_enabled;
    if (dto.seller_evidence_types !== undefined) {
      const allowed = new Set(['text', 'image', 'pdf', 'link']);
      metadataPatch.seller_evidence_types = dto.seller_evidence_types.filter((t) => allowed.has(t));
    }
    if (Object.keys(metadataPatch).length > 0 || dto.status === DisputeStatus.lost) {
      data.metadata = { ...existingMetadata, ...metadataPatch } as any;
    }
    if (dto.status && ['won', 'lost', 'closed', 'recovered'].includes(dto.status)) {
      data.resolved_at = new Date();
      data.resolved_by_id = actorId;
    }
    if (dto.status === DisputeStatus.lost) {
      // Policy: lost dispute must not auto-cancel fulfilled customer order or auto-refund.
      data.metadata = { ...existingMetadata, ...metadataPatch, lost_dispute_handled_at: new Date().toISOString(), lost_dispute_policy: 'no_auto_cancel_no_auto_refund' } as any;
    }
    return this.prisma.dispute.update({ where: { id }, data });
  }

  async listOverdue(query: { page: number; limit: number }) {
    const cfg = await this.settings.list().catch(() => ({} as Record<string, string>));
    if (cfg.dispute_evidence_due_dates_enabled === 'false') return paginate([], 0, query.page, query.limit);
    const where: Prisma.DisputeWhereInput = {
      evidence_due_at: { lt: new Date() },
      status: { in: [DisputeStatus.open, DisputeStatus.needs_evidence, DisputeStatus.under_review] },
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.dispute.findMany({ where, include: { order: { select: { id: true, order_number: true } }, payment: { select: { id: true, reference: true } } }, orderBy: { evidence_due_at: 'asc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
      this.prisma.dispute.count({ where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  async runSlaCheck(actorId: string) {
    void actorId;
    const now = new Date();
    const cfg = await this.settings.list().catch(() => ({} as Record<string, string>));
    if (cfg.dispute_evidence_due_dates_enabled === 'false') return { checked_at: now.toISOString(), overdue: 0, flagged_needs_evidence: 0, reminders_sent: 0, disabled: true };
    const overdue = await this.prisma.dispute.findMany({
      where: { evidence_due_at: { lt: now }, status: { in: [DisputeStatus.open, DisputeStatus.needs_evidence, DisputeStatus.under_review] } },
      include: { order: { select: { id: true, marketplace: { select: { owner_id: true } } } } },
    });
    let flagged = 0;
    let remindersSent = 0;
    const remindersEnabled = cfg.dispute_sla_reminders_enabled !== 'false';
    let adminIds: string[] = [];
    if (remindersEnabled && this.notifications && overdue.length) {
      const admins = await (this.prisma as any).user?.findMany?.({
        where: { OR: [{ role: { in: [Role.admin, Role.finance, Role.support] } }, { roles: { hasSome: [Role.admin, Role.finance, Role.support] } }] },
        select: { id: true },
      }).catch(() => []) ?? [];
      adminIds = (admins as any[]).map((a) => a.id).filter(Boolean);
    }
    for (const d of overdue) {
      let currentMetadata = (d.metadata as any || {});
      if (d.status === DisputeStatus.open) {
        await this.prisma.dispute.update({ where: { id: d.id }, data: { status: DisputeStatus.needs_evidence } });
        flagged++;
      }
      if (!remindersEnabled || !this.notifications || !d.evidence_due_at) continue;
      const dueKey = new Date(d.evidence_due_at).toISOString();
      if (currentMetadata.sla_reminder_sent_for_due_at === dueKey) continue;
      const recipientIds = new Set<string>(adminIds);
      const ownerId = (d.order as any)?.marketplace?.owner_id;
      if (ownerId) recipientIds.add(ownerId);
      if (d.assigned_to_id) recipientIds.add(d.assigned_to_id);
      if (!recipientIds.size) continue;
      const title = 'Dispute evidence due';
      const body = `Dispute ${d.id} evidence was due at ${dueKey}. Please review and submit required evidence.`;
      await this.notifications.dispatchMany([...recipientIds].map((user_id) => ({ user_id, type: 'dispute.sla_reminder', title, body, data: { dispute_id: d.id, evidence_due_at: dueKey } })));
      remindersSent++;
      currentMetadata = { ...currentMetadata, sla_reminder_sent_for_due_at: dueKey, sla_reminder_sent_at: new Date().toISOString() };
      await this.prisma.dispute.update({ where: { id: d.id }, data: { metadata: currentMetadata as any } }).catch(() => undefined);
    }
    return { checked_at: now.toISOString(), overdue: overdue.length, flagged_needs_evidence: flagged, reminders_sent: remindersSent };
  }

  async addEvidence(id: string, dto: AddDisputeEvidenceDto, actor: AuthenticatedUser) {
    const dispute = await this.prisma.dispute.findUnique({ where: { id }, include: { order: { include: { marketplace: { select: { owner_id: true } } } } } });
    if (!dispute) throw new NotFoundException('Dispute not found');
    const cfg = await this.settings.list().catch(() => ({} as Record<string, string>));
    const disputeMetadata = (dispute.metadata as any) || {};
    if (actor && !isAdmin(actor)) {
      if ((dispute.order as any)?.marketplace?.owner_id !== actor.id) throw new ForbiddenException('Access denied');
      if (cfg.dispute_seller_evidence_enabled !== 'true') throw new ForbiddenException('Seller evidence submission is disabled by policy');
      if (disputeMetadata.seller_evidence_enabled === false) throw new ForbiddenException('Seller evidence submission is disabled for this dispute');
      const globallyAllowed = (cfg.dispute_seller_evidence_types || 'text,image,pdf,link').split(',').map((s) => s.trim()).filter(Boolean);
      const caseAllowed = Array.isArray(disputeMetadata.seller_evidence_types) && disputeMetadata.seller_evidence_types.length > 0 ? disputeMetadata.seller_evidence_types.map(String) : null;
      const allowedSellerTypes = caseAllowed ? globallyAllowed.filter((t) => caseAllowed.includes(t)) : globallyAllowed;
      if (!allowedSellerTypes.includes(dto.type)) throw new BadRequestException(`Evidence type ${dto.type} is not permitted for sellers`);
    }
    if (['won', 'lost', 'recovered', 'closed'].includes(dispute.status)) throw new BadRequestException('Cannot add evidence to a resolved dispute');
    const typeEnabled = (t: string) => {
      if (t === 'text') return cfg.dispute_evidence_text_enabled !== 'false';
      if (t === 'image') return cfg.dispute_evidence_image_enabled !== 'false';
      if (t === 'pdf') return cfg.dispute_evidence_pdf_enabled !== 'false';
      if (t === 'link') return cfg.dispute_evidence_link_enabled !== 'false';
      return true;
    };
    if (!typeEnabled(dto.type)) throw new BadRequestException(`Evidence type ${dto.type} is disabled by policy`);
    const metadata = disputeMetadata;
    const evidence = Array.isArray(metadata.evidence) ? metadata.evidence : [];
    let evidenceUrl = dto.url;
    if (dto.asset_id) {
      const asset = await this.uploads.getAssetForUser(dto.asset_id, actor.id, actor.role);
      evidenceUrl = asset.visibility === 'public'
        ? (asset.access_url || asset.url || `/api/v1/uploads/assets/${asset.id}/content`)
        : `/api/v1/uploads/assets/${asset.id}/content`;
    }
    evidence.push({ ...dto, url: evidenceUrl, added_by: actor.id, added_by_role: isAdmin(actor) ? 'admin' : 'seller', added_at: new Date().toISOString() });
    return this.prisma.dispute.update({ where: { id }, data: { metadata: { ...metadata, evidence } as any } });
  }
}
