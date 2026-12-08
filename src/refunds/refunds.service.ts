import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PaymentStatus, Prisma, RefundStatus, Role } from '@prisma/client';
import { paginate } from '../common/dto/pagination.dto';
import { AuthenticatedUser, isAdmin } from '../common/types/authenticated-user';
import { orderInclude } from '../orders/order.include';
import { PaymentGatewayService } from '../payments/providers/payment-gateway.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateRefundDto, UpdateRefundDto } from './dto/refund.dto';

const COUNTED_REFUND_STATUSES: RefundStatus[] = [
  RefundStatus.requested,
  RefundStatus.approved,
  RefundStatus.processing,
  RefundStatus.succeeded,
  RefundStatus.recorded,
];

function num(val: string | undefined, fallback: number) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

type RefundComponentPolicy = { shippingRefundable: boolean; tipRefundable: boolean; donationsRefundable: boolean; platformFeeRefundable: boolean };

function maxRefundableAmountForPayment(paymentAmount: number, order: any, policy: RefundComponentPolicy): number {
  const amount = Math.max(0, Number(paymentAmount) || 0);
  const orderTotal = Math.max(0, Number(order?.total || paymentAmount || 0));
  const paymentShare = orderTotal > 0 ? Math.min(1, amount / orderTotal) : 1;
  const scaled = (field: string) => Math.max(0, Number(order?.[field] || 0)) * paymentShare;
  const nonRefundable =
    (policy.shippingRefundable ? 0 : scaled('delivery_fee')) +
    (policy.tipRefundable ? 0 : scaled('tip_amount')) +
    (policy.donationsRefundable ? 0 : scaled('donation_amount')) +
    (policy.platformFeeRefundable ? 0 : scaled('handling_fee'));
  return Math.max(0, Math.min(amount, amount - nonRefundable));
}

@Injectable()
export class RefundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly gateways: PaymentGatewayService,
    private readonly notifications: NotificationsService,
  ) {}

  private async notifyAdmins(type: string, title: string, body: string, data: any) {
    const adminRoles = [Role.admin, Role.finance, Role.support];
    const admins = await this.prisma.user
      .findMany({
        where: { OR: [{ role: { in: adminRoles } }, { roles: { hasSome: adminRoles } }] },
        select: { id: true },
      })
      .catch(() => []);
    await this.notifications.dispatchMany(admins.map((a: any) => ({ user_id: a.id, type, title, body, data })));
  }

  private async notifyUser(userId: string | null | undefined, type: string, title: string, body: string, data: any) {
    if (!userId) return;
    await this.notifications.dispatch({ user_id: userId, type, title, body, data });
  }

  async adminList(query: { page: number; limit: number; status?: RefundStatus }, actor: AuthenticatedUser) {
    const where: Prisma.RefundWhereInput = { ...(query.status ? { status: query.status } : {}) };
    if (!isAdmin(actor)) {
      // Seller: only refunds for orders in marketplaces they own
      where.order = { marketplace: { owner_id: actor.id } } as any;
    }
    const [data, total] = await this.prisma.$transaction([
      this.prisma.refund.findMany({
        where,
        include: {
          order: { select: { id: true, order_number: true, buyer: { select: { id: true, name: true, email: true } }, marketplace: { select: { id: true, name: true, owner_id: true } } } },
          payment: { select: { id: true, reference: true, provider: true, status: true, amount: true, currency: true } },
        },
        orderBy: { created_at: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.refund.count({ where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  async summary(actor: AuthenticatedUser) {
    const where: Prisma.RefundWhereInput = {};
    if (!isAdmin(actor)) where.order = { marketplace: { owner_id: actor.id } } as any;
    const [requested, approved, processing, succeeded, failed] = await Promise.all([
      this.prisma.refund.count({ where: { ...where, status: RefundStatus.requested } }),
      this.prisma.refund.count({ where: { ...where, status: RefundStatus.approved } }),
      this.prisma.refund.count({ where: { ...where, status: RefundStatus.processing } }),
      this.prisma.refund.count({ where: { ...where, status: RefundStatus.succeeded } }),
      this.prisma.refund.count({ where: { ...where, status: RefundStatus.failed } }),
    ]);
    return { requested, approved, processing, succeeded, failed };
  }

  async getById(id: string, actor: AuthenticatedUser) {
    const refund = await this.prisma.refund.findUnique({
      where: { id },
      include: { order: { select: { id: true, order_number: true, marketplace: { select: { id: true, owner_id: true } }, buyer: { select: { id: true, name: true, email: true } } } }, payment: true },
    });
    if (!refund) throw new NotFoundException('Refund not found');
    if (!isAdmin(actor) && refund.order.marketplace.owner_id !== actor.id) throw new ForbiddenException('Access denied');
    return refund;
  }

  private async getRefundedTotals(tx: Prisma.TransactionClient, paymentId: string, excludeRefundId?: string) {
    const rows = await tx.refund.findMany({
      where: { payment_id: paymentId, status: { in: COUNTED_REFUND_STATUSES }, ...(excludeRefundId ? { id: { not: excludeRefundId } } : {}) },
      select: { amount: true, status: true },
    });
    let counted = 0;
    let succeeded = 0;
    for (const r of rows) {
      const amt = Number(r.amount);
      counted += amt;
      if (r.status === RefundStatus.succeeded || r.status === RefundStatus.recorded) succeeded += amt;
    }
    return { counted, succeeded };
  }

  private async syncPaymentRefundStatus(tx: Prisma.TransactionClient, paymentId: string) {
    const payment = await tx.payment.findUnique({ where: { id: paymentId }, select: { id: true, order_id: true, amount: true, status: true } });
    if (!payment) return;
    const { succeeded } = await this.getRefundedTotals(tx, paymentId);
    const paymentAmount = Number(payment.amount);
    let nextStatus = payment.status;
    if (succeeded <= 0) {
      if (payment.status === PaymentStatus.refunded || payment.status === PaymentStatus.partially_refunded) nextStatus = PaymentStatus.paid;
    } else if (succeeded >= paymentAmount - 0.0001) {
      nextStatus = PaymentStatus.refunded;
    } else {
      nextStatus = PaymentStatus.partially_refunded;
    }
    if (nextStatus !== payment.status) {
      await tx.payment.update({ where: { id: paymentId }, data: { status: nextStatus } });
      await tx.order.update({ where: { id: payment.order_id }, data: { payment_status: nextStatus } });
    }
  }

  private async tryExecuteProviderRefund(refundId: string) {
    const refund = await this.prisma.refund.findUnique({ where: { id: refundId }, include: { payment: true, order: { include: orderInclude } } });
    if (!refund) return;
    if (refund.mode !== 'provider') return;
    const executable: RefundStatus[] = [RefundStatus.approved, RefundStatus.processing, RefundStatus.requested];
    if (!executable.includes(refund.status)) return;
    if (refund.payment.provider === 'cod') return;

    const adapter = this.gateways.get(refund.payment.provider);
    if (!adapter.executeRefund) {
      await this.prisma.refund.update({ where: { id: refundId }, data: { status: RefundStatus.failed, processed_at: new Date(), metadata: { ...(refund.metadata as any || {}), failure_reason: 'Provider refund execution not supported' } as any } });
      await this.prisma.$transaction(async (tx) => this.syncPaymentRefundStatus(tx, refund.payment_id));
      return;
    }

    await this.prisma.refund.update({ where: { id: refundId }, data: { status: RefundStatus.processing } });
    try {
      const result = await adapter.executeRefund({ refund: { id: refund.id, amount: refund.amount as any, currency: refund.currency, reason: refund.reason }, payment: refund.payment, order: refund.order as any });
      const nextStatus = result.status === 'succeeded' ? RefundStatus.succeeded : result.status === 'failed' ? RefundStatus.failed : RefundStatus.processing;
      await this.prisma.refund.update({
        where: { id: refundId },
        data: {
          status: nextStatus,
          provider_refund_id: result.providerRefundId ?? refund.provider_refund_id,
          processed_at: nextStatus === RefundStatus.succeeded || nextStatus === RefundStatus.failed ? new Date() : null,
          metadata: { ...(refund.metadata as any || {}), provider_result: result.payloadPatch ?? null, failure_reason: result.failureReason ?? null } as any,
        },
      });
    } catch (e: any) {
      await this.prisma.refund.update({ where: { id: refundId }, data: { status: RefundStatus.failed, processed_at: new Date(), metadata: { ...(refund.metadata as any || {}), failure_reason: e?.message || 'Refund execution failed' } as any } });
    }
    await this.prisma.$transaction(async (tx) => this.syncPaymentRefundStatus(tx, refund.payment_id));
  }

  private async getApprovalPolicy() {
    const s = await this.settings.list();
    let sellerPermissions: any = {};
    try { sellerPermissions = JSON.parse(s.refund_seller_permissions || '{}'); } catch {}
    return {
      directThreshold: num(s.refund_approval_threshold_direct, 5000),
      adminThreshold: num(s.refund_approval_threshold_admin, 20000),
      allowPartial: s.refund_allow_partial !== 'false',
      allowMultiplePartial: s.refund_allow_multiple_partial !== 'false',
      shippingRefundable: s.refund_shipping_refundable !== 'false',
      tipRefundable: s.refund_tip_refundable === 'true',
      donationsRefundable: s.refund_donations_refundable === 'true',
      platformFeeRefundable: s.refund_platform_fee_refundable === 'true',
      sellerPermissions,
    };
  }

  async create(dto: CreateRefundDto, actor: AuthenticatedUser) {
    const policy = await this.getApprovalPolicy();
    return this.prisma.$transaction(async (tx) => {
      // Serialize concurrent refunds for the same payment so the cumulative
      // requested/approved/processing/succeeded/recorded cap cannot race.
      if (typeof (tx as any).$queryRaw === 'function') {
        await (tx as any).$queryRaw(Prisma.sql`SELECT id FROM "payments" WHERE id = ${dto.payment_id} FOR UPDATE`);
      }
      const payment = await tx.payment.findUnique({ where: { id: dto.payment_id }, include: { order: { include: { marketplace: { select: { owner_id: true } }, items: true } } } });
      if (!payment) throw new NotFoundException('Payment not found');
      if (payment.order_id !== dto.order_id) throw new BadRequestException('Payment does not belong to order');
      if (![PaymentStatus.paid, PaymentStatus.partially_refunded].includes(payment.status as any)) {
        throw new BadRequestException('Only paid/partially refunded payments can be refunded');
      }

      const admin = isAdmin(actor);
      const sellerPerms = (policy.sellerPermissions?.sellers?.[actor.id]) ?? policy.sellerPermissions?.default ?? { can_request: true, requires_approval: true };
      if (dto.mode === 'provider' && payment.provider === 'cod') throw new BadRequestException('COD payments require manual_record; no gateway refund is available');
      if (!admin) {
        if (payment.order.marketplace.owner_id !== actor.id) throw new ForbiddenException('You can only request refunds for your marketplace orders');
        if (sellerPerms.can_request === false) throw new ForbiddenException('Seller refund requests are disabled by policy');
        const allowedModes: string[] | undefined = Array.isArray(sellerPerms.allowed_modes) ? sellerPerms.allowed_modes : undefined;
        const mode = dto.mode ?? 'manual_record';
        if (allowedModes && allowedModes.length > 0 && !allowedModes.includes(mode)) throw new BadRequestException('Refund mode is not permitted for this seller');
        const allowedTypes: string[] | undefined = Array.isArray(sellerPerms.allowed_refund_types) ? sellerPerms.allowed_refund_types : undefined;
        const rtype = dto.refund_type ?? 'amount';
        if (allowedTypes && allowedTypes.length > 0 && !allowedTypes.includes(rtype)) throw new BadRequestException('Refund type is not permitted for this seller');
      }

      let amount = Number(dto.amount);
      if (dto.refund_type === 'items' && Array.isArray(dto.items) && dto.items.length > 0) {
        const existingRefunds = await tx.refund.findMany({
          where: { payment_id: dto.payment_id, status: { in: COUNTED_REFUND_STATUSES } },
          select: { metadata: true },
        });
        const refundedQtyByItem = new Map<string, number>();
        for (const r of existingRefunds) {
          const metaItems = (r.metadata as any)?.items;
          if (!Array.isArray(metaItems)) continue;
          for (const mi of metaItems) {
            const matchingOrderItem = (payment.order.items || []).find((oi: any) => oi.id === mi.order_item_id || oi.id === mi.product_id || (mi.product_id && oi.product_id === mi.product_id) || (mi.order_item_id && oi.product_id === mi.order_item_id));
            const key = String(matchingOrderItem?.id || mi.order_item_id || mi.product_id || '');
            if (!key) continue;
            refundedQtyByItem.set(key, (refundedQtyByItem.get(key) ?? 0) + Math.max(0, Number(mi.quantity ?? 0)));
          }
        }
        let computed = 0;
        for (const item of dto.items) {
          const orderItems = payment.order.items || [];
          const orderItem = orderItems.find((oi: any) => oi.id === item.order_item_id || (item.product_id && oi.product_id === item.product_id));
          if (!orderItem) throw new BadRequestException('Refund item does not belong to order');
          const qty = Math.max(1, Number(item.quantity ?? 1));
          if (qty > orderItem.quantity) throw new BadRequestException('Refund quantity exceeds ordered quantity');
          const key = String(orderItem.id || orderItem.product_id || '');
          const already = key ? (refundedQtyByItem.get(key) ?? 0) : 0;
          if (key && already + qty > orderItem.quantity + 0.0001) {
            throw new BadRequestException(`Refund quantity exceeds remaining refundable quantity for item ${orderItem.name}`);
          }
          const lineAmount = item.amount != null ? Number(item.amount) : (Number(orderItem.price) * qty);
          if (!(lineAmount > 0)) throw new BadRequestException('Invalid refund item amount');
          const maxLine = Number(orderItem.price) * qty;
          if (lineAmount > maxLine + 0.01) throw new BadRequestException(`Refund item amount exceeds line total for ${orderItem.name}`);
          computed += lineAmount;
        }
        // If client sent amount, ensure it matches computed (within small tolerance); else use computed.
        if (amount > 0 && Math.abs(amount - computed) > 0.01) throw new BadRequestException('Refund amount does not match item breakdown');
        amount = computed;
      }
      if (!(amount > 0)) throw new BadRequestException('Refund amount must be positive');
      if (!admin && sellerPerms.max_amount != null && amount > Number(sellerPerms.max_amount)) {
        throw new BadRequestException(`Seller refund amount exceeds allowed maximum (${sellerPerms.max_amount})`);
      }
      const reason = String(dto.reason ?? '').trim();
      if (!admin) {
        const allowedReasons: string[] | undefined = sellerPerms.allowed_reasons;
        if (Array.isArray(allowedReasons) && allowedReasons.length > 0 && reason && !allowedReasons.includes(reason)) {
          throw new BadRequestException('Refund reason is not permitted for this seller');
        }
        if (sellerPerms.require_reason !== false && !reason) {
          throw new BadRequestException('Refund reason is required');
        }
      }

      const { counted, succeeded } = await this.getRefundedTotals(tx, dto.payment_id);
      const componentRefundableMax = maxRefundableAmountForPayment(Number(payment.amount), payment.order as any, policy);
      const remaining = componentRefundableMax - counted;
      if (amount > remaining + 0.0001) throw new BadRequestException(`Refund amount exceeds remaining refundable amount (${Math.max(0, remaining).toFixed(2)}); non-refundable components are excluded by policy`);
      if (succeeded > 0 && !policy.allowMultiplePartial) throw new BadRequestException('Multiple partial refunds are disabled by policy');
      if (amount < componentRefundableMax - counted - 0.0001 && !policy.allowPartial) throw new BadRequestException('Partial refunds are disabled by policy');
      const order = payment.order as any;
      const orderTotal = Number(order.total || payment.amount || 0);
      const ratio = orderTotal > 0 ? Math.min(1, amount / orderTotal) : 0;
      const proportional = {
        shipping: Number(order.delivery_fee || 0) * ratio,
        tip: Number(order.tip_amount || 0) * ratio,
        donation: Number(order.donation_amount || 0) * ratio,
        platform_fee: Number(order.handling_fee || 0) * ratio,
        discount: Number(order.discount || 0) * ratio,
        tax: 0,
      };
      const breakdown = { ...proportional, ...(dto.breakdown || {}) };
      // Enforce policy caps/defaults
      if (!policy.shippingRefundable) breakdown.shipping = 0;
      if (!policy.tipRefundable) breakdown.tip = 0;
      if (!policy.donationsRefundable) breakdown.donation = 0;
      if (!policy.platformFeeRefundable) breakdown.platform_fee = 0;
      // Cap components to proportional maxima to avoid over-allocation
      for (const k of ['shipping','tip','donation','platform_fee','discount','tax'] as const) {
        const max = (proportional as any)[k] ?? 0;
        const v = Number((breakdown as any)[k] ?? 0);
        if (v < 0) throw new BadRequestException(`Invalid refund breakdown: ${k}`);
        if (v > max + 0.01) (breakdown as any)[k] = max;
      }
      if (!policy.tipRefundable && Number(dto.breakdown?.tip || 0) > 0) throw new BadRequestException('Tip refunds are disabled by policy');
      if (!policy.donationsRefundable && Number(dto.breakdown?.donation || 0) > 0) throw new BadRequestException('Donation refunds are disabled by policy');
      if (!policy.platformFeeRefundable && Number(dto.breakdown?.platform_fee || 0) > 0) throw new BadRequestException('Platform fee refunds are disabled by policy');
      if (!policy.shippingRefundable && Number(dto.breakdown?.shipping || 0) > 0) throw new BadRequestException('Shipping refunds are disabled by policy');

      const directThreshold = num(sellerPerms.direct_threshold != null ? String(sellerPerms.direct_threshold) : undefined, policy.directThreshold);
      const adminThreshold = num(sellerPerms.admin_threshold != null ? String(sellerPerms.admin_threshold) : undefined, policy.adminThreshold);
      let status: RefundStatus = RefundStatus.requested;
      let approvalMeta: any = { direct_threshold: directThreshold, admin_threshold: adminThreshold, amount, policy_direct_threshold: policy.directThreshold, policy_admin_threshold: policy.adminThreshold };
      if (admin) {
        // Admin full rights, but high-value refunds follow configurable approval threshold
        const needsApproval = amount > adminThreshold;
        approvalMeta = { ...approvalMeta, actor: 'admin', needs_approval: needsApproval, override: !needsApproval };
        if (dto.mode === 'provider') status = needsApproval ? RefundStatus.requested : RefundStatus.approved;
        else status = needsApproval ? RefundStatus.requested : RefundStatus.recorded;
      } else {
        // Seller: default requires admin approval; configurable per-seller.
        const canDirect = sellerPerms.requires_approval === false && amount <= directThreshold;
        approvalMeta = { ...approvalMeta, actor: 'seller', seller_direct_allowed: canDirect, seller_permissions_applied: sellerPerms };
        status = canDirect ? RefundStatus.approved : RefundStatus.requested;
      }

      const refund = await tx.refund.create({
        data: {
          order_id: dto.order_id,
          payment_id: dto.payment_id,
          amount,
          currency: dto.currency ?? payment.currency,
          reason: dto.reason,
          status,
          mode: dto.mode ?? 'manual_record',
          provider: dto.provider ?? payment.provider,
          provider_refund_id: dto.provider_refund_id,
          requested_by_id: actor.id,
          approved_by_id: status === RefundStatus.approved || status === RefundStatus.recorded ? actor.id : null,
          processed_by_id: status === RefundStatus.recorded ? actor.id : null,
          processed_at: status === RefundStatus.recorded ? new Date() : null,
          metadata: {
            ...(admin ? {} : { requested_by_role: 'seller' }),
            refund_type: dto.refund_type ?? 'amount',
            items: dto.items ?? undefined,
            breakdown,
            approval: approvalMeta,
          } as any,
        },
      });
      await this.syncPaymentRefundStatus(tx, dto.payment_id);
      return { refund, remainingAfterRequest: Math.max(0, remaining - amount) };
    }).then(async (out) => {
      let finalRefund = out.refund as any;
      if (out.refund.mode === 'provider' && out.refund.status === RefundStatus.approved) {
        await this.tryExecuteProviderRefund(out.refund.id);
        const fresh = await this.prisma.refund.findUnique({ where: { id: out.refund.id } });
        finalRefund = fresh ?? out.refund;
      }
      if (finalRefund.status === RefundStatus.requested) {
        await this.notifyAdmins('refund.requested', 'Refund approval requested', `Refund ${finalRefund.id} for ₹${Number(finalRefund.amount).toFixed(2)} needs approval.`, { refund_id: finalRefund.id, order_id: finalRefund.order_id, amount: finalRefund.amount, actor_id: actor.id });
      }
      return { ...finalRefund, remaining_after_request: out.remainingAfterRequest };
    });
  }

  async approve(id: string, actor: AuthenticatedUser, note?: string) {
    if (!isAdmin(actor)) throw new ForbiddenException('Only admins can approve refunds');
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.refund.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Refund not found');
      const approvable: RefundStatus[] = [RefundStatus.requested];
      if (!approvable.includes(existing.status)) throw new BadRequestException('Only requested refunds can be approved');
      const prevMeta = (existing.metadata as any) || {};
      const approval = prevMeta.approval || {};
      const updated = await tx.refund.update({
        where: { id },
        data: { status: RefundStatus.approved, approved_by_id: actor.id, metadata: { ...prevMeta, approval: { ...approval, approved_by_admin: actor.id, approved_at: new Date().toISOString(), override: approval.needs_approval === true }, approval_note: note, approved_at: new Date().toISOString(), previous_status: existing.status } as any },
      });
      await this.syncPaymentRefundStatus(tx, existing.payment_id);
      return updated;
    }).then(async (updated) => {
      if (updated.mode === 'provider') {
        await this.tryExecuteProviderRefund(updated.id);
        const fresh = (await this.prisma.refund.findUnique({ where: { id: updated.id } })) ?? updated;
        await this.notifyUser(fresh.requested_by_id, 'refund.approved', 'Refund approved', `Your refund ${fresh.id} was approved.`, { refund_id: fresh.id, status: fresh.status });
        return fresh;
      }
      await this.notifyUser(updated.requested_by_id, 'refund.approved', 'Refund approved', `Your refund ${updated.id} was approved.`, { refund_id: updated.id, status: updated.status });
      return updated;
    });
  }

  async reject(id: string, actor: AuthenticatedUser, reason?: string) {
    if (!isAdmin(actor)) throw new ForbiddenException('Only admins can reject refunds');
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.refund.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Refund not found');
      const rejectable: RefundStatus[] = [RefundStatus.requested, RefundStatus.approved];
      if (!rejectable.includes(existing.status)) throw new BadRequestException('Only requested/approved refunds can be rejected');
      const prevMeta = (existing.metadata as any) || {};
      const updated = await tx.refund.update({
        where: { id },
        data: { status: RefundStatus.cancelled, processed_by_id: actor.id, processed_at: new Date(), metadata: { ...prevMeta, rejection_reason: reason, rejected_at: new Date().toISOString(), rejected_by: actor.id, previous_status: existing.status } as any },
      });
      await this.syncPaymentRefundStatus(tx, existing.payment_id);
      return updated;
    }).then(async (updated) => {
      await this.notifyUser(updated.requested_by_id, 'refund.rejected', 'Refund rejected', `Your refund ${updated.id} was rejected.${reason ? ' Reason: ' + reason : ''}`, { refund_id: updated.id, status: updated.status, reason });
      return updated;
    });
  }

  async retry(id: string, actor: AuthenticatedUser) {
    if (!isAdmin(actor)) throw new ForbiddenException('Only admins can retry refunds');
    const existing = await this.prisma.refund.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Refund not found');
    if (existing.mode !== 'provider') throw new BadRequestException('Only provider refunds can be retried');
    const retryable: RefundStatus[] = [RefundStatus.failed, RefundStatus.processing, RefundStatus.approved];
    if (!retryable.includes(existing.status)) {
      throw new BadRequestException('Only failed/processing/approved provider refunds can be retried');
    }
    await this.prisma.refund.update({ where: { id }, data: { status: RefundStatus.approved, processed_at: null, metadata: { ...(existing.metadata as any || {}), retried_at: new Date().toISOString(), retried_by: actor.id } as any } });
    await this.tryExecuteProviderRefund(id);
    return this.prisma.refund.findUnique({ where: { id } });
  }

  async retryFailedProviderRefunds(actor: AuthenticatedUser, limit = 20) {
    if (!isAdmin(actor)) throw new ForbiddenException('Only admins can retry refunds');
    const take = Math.min(100, Math.max(1, Number(limit) || 20));
    const candidates = await this.prisma.refund.findMany({
      where: { mode: 'provider', status: { in: [RefundStatus.failed, RefundStatus.processing] } },
      orderBy: { updated_at: 'asc' },
      take,
      select: { id: true },
    });
    const results: Array<{ id: string; ok: boolean; status?: string; error?: string }> = [];
    for (const r of candidates) {
      try {
        const updated = await this.retry(r.id, actor);
        results.push({ id: r.id, ok: true, status: updated?.status });
      } catch (e: any) {
        results.push({ id: r.id, ok: false, error: e?.message || 'retry failed' });
      }
    }
    if (candidates.length) {
      await this.notifyUser(actor.id, 'refund.batch_retry', 'Batch refund retry completed', `Retried ${candidates.length} provider refund(s).`, { requested: candidates.length, ok: results.filter(r=>r.ok).length, failed: results.filter(r=>!r.ok).length });
    }
    return { requested: candidates.length, results };
  }

  async update(id: string, dto: UpdateRefundDto, actor: AuthenticatedUser) {
    if (!isAdmin(actor)) throw new ForbiddenException('Only admins can update refunds');
    return this.prisma.$transaction(async (tx) => {
      let existing = await tx.refund.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('Refund not found');
      if (typeof (tx as any).$queryRaw === 'function') {
        await (tx as any).$queryRaw(Prisma.sql`SELECT id FROM "payments" WHERE id = ${existing.payment_id} FOR UPDATE`);
        existing = await tx.refund.findUnique({ where: { id } });
        if (!existing) throw new NotFoundException('Refund not found');
      }

      if (dto.status) {
        const countableStatuses: RefundStatus[] = [RefundStatus.succeeded, RefundStatus.recorded, RefundStatus.approved, RefundStatus.processing, RefundStatus.requested];
        if (countableStatuses.includes(dto.status)) {
          const payment = await tx.payment.findUnique({ where: { id: existing.payment_id }, select: { amount: true } });
          if (payment) {
            const { counted } = await this.getRefundedTotals(tx, existing.payment_id, id);
            const wouldCount = COUNTED_REFUND_STATUSES.includes(dto.status);
            if (wouldCount && counted + Number(existing.amount) > Number(payment.amount) + 0.0001) {
              throw new BadRequestException('Refund amount exceeds remaining refundable amount');
            }
          }
        }
      }

      const data: Prisma.RefundUpdateInput = {};
      if (dto.status !== undefined) data.status = dto.status;
      if (dto.reason !== undefined) data.reason = dto.reason;
      if (dto.provider_refund_id !== undefined) data.provider_refund_id = dto.provider_refund_id;
      if (dto.status === RefundStatus.approved) data.approved_by_id = actor.id;
      const terminalStatuses: RefundStatus[] = [RefundStatus.succeeded, RefundStatus.failed, RefundStatus.cancelled, RefundStatus.recorded];
      if (dto.status && terminalStatuses.includes(dto.status)) {
        data.processed_at = new Date();
        data.processed_by_id = actor.id;
      }
      const meta = { ...(existing.metadata as any || {}) } as any;
      if (dto.resolution_note) meta.resolution_note = dto.resolution_note;
      if (dto.status !== undefined && dto.status !== existing.status) {
        meta.previous_status = existing.status;
        meta.status_changed_at = new Date().toISOString();
        meta.status_changed_by = actor.id;
        meta.manual_override = true;
        meta.override_action = `status:${existing.status}->${dto.status}`;
        if (([RefundStatus.approved, RefundStatus.recorded, RefundStatus.succeeded] as RefundStatus[]).includes(dto.status)) {
          const approval = meta.approval || {};
          meta.approval = { ...approval, manual_status_override_by: actor.id, manual_status_override_at: new Date().toISOString() };
        }
      }
      if (Object.keys(meta).length > 0) data.metadata = meta;
      const updated = await tx.refund.update({ where: { id }, data });
      await this.syncPaymentRefundStatus(tx, existing.payment_id);
      return updated;
    }).then(async (updated) => {
      if (dto.status !== undefined) {
        await this.notifyUser(updated.requested_by_id, 'refund.updated', 'Refund status updated', `Refund ${updated.id} status is now ${updated.status}.`, { refund_id: updated.id, status: updated.status, previous_status: (updated.metadata as any)?.previous_status });
      }
      return updated;
    });
  }

  async orderContext(orderId: string, actor: AuthenticatedUser) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: { orderBy: [{ name: 'asc' }] },
        marketplace: { select: { id: true, name: true, owner_id: true } },
        payments: {
          orderBy: { created_at: 'desc' },
          include: { refunds: { select: { id: true, amount: true, status: true, metadata: true, created_at: true } } },
        },
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (!isAdmin(actor) && order.marketplace.owner_id !== actor.id) throw new ForbiddenException('Access denied');
    const policy = await this.getApprovalPolicy();

    const payments = order.payments.map((p) => {
      const counted = p.refunds
        .filter((r) => COUNTED_REFUND_STATUSES.includes(r.status as RefundStatus))
        .reduce((s, r) => s + Number(r.amount), 0);
      const succeeded = p.refunds
        .filter((r) => r.status === RefundStatus.succeeded || r.status === RefundStatus.recorded)
        .reduce((s, r) => s + Number(r.amount), 0);
      return {
        id: p.id,
        reference: p.reference,
        provider: p.provider,
        status: p.status,
        amount: Number(p.amount),
        currency: p.currency,
        refunded_counted: counted,
        refunded_succeeded: succeeded,
        remaining_refundable: Math.max(0, maxRefundableAmountForPayment(Number(p.amount), order as any, policy) - counted),
        remaining_payment_amount: Math.max(0, Number(p.amount) - counted),
        refunds: p.refunds,
      };
    });

    const refundedQtyByItem = new Map<string, number>();
    for (const p of order.payments) {
      for (const r of p.refunds) {
        if (!COUNTED_REFUND_STATUSES.includes(r.status as RefundStatus)) continue;
        const metaItems = (r.metadata as any)?.items;
        if (!Array.isArray(metaItems)) continue;
        for (const mi of metaItems) {
          const matchingOrderItem = order.items.find((oi: any) => oi.id === mi.order_item_id || oi.id === mi.product_id || (mi.product_id && oi.product_id === mi.product_id) || (mi.order_item_id && oi.product_id === mi.order_item_id));
          const key = String(matchingOrderItem?.id || mi.order_item_id || mi.product_id || '');
          if (!key) continue;
          refundedQtyByItem.set(key, (refundedQtyByItem.get(key) ?? 0) + Math.max(0, Number(mi.quantity ?? 0)));
        }
      }
    }

    const items = order.items.map((it) => {
      const key = it.id || it.product_id || '';
      const refundedQty = refundedQtyByItem.get(key) ?? (it.product_id ? refundedQtyByItem.get(it.product_id) ?? 0 : 0);
      return {
        id: it.id,
        product_id: it.product_id,
        name: it.name,
        quantity: it.quantity,
        price: Number(it.price),
        line_total: Number(it.price) * it.quantity,
        refunded_qty: refundedQty,
        remaining_qty: Math.max(0, it.quantity - refundedQty),
      };
    });

    return {
      order: {
        id: order.id,
        order_number: order.order_number,
        status: order.status,
        payment_status: order.payment_status,
        total: Number(order.total),
        delivery_fee: Number(order.delivery_fee),
        tip_amount: Number(order.tip_amount),
        donation_amount: Number(order.donation_amount),
        handling_fee: Number(order.handling_fee),
        discount: Number(order.discount),
        marketplace: order.marketplace,
      },
      items,
      payments,
      policy: {
        allow_partial: policy.allowPartial,
        allow_multiple_partial: policy.allowMultiplePartial,
        shipping_refundable: policy.shippingRefundable,
        tip_refundable: policy.tipRefundable,
        donations_refundable: policy.donationsRefundable,
        platform_fee_refundable: policy.platformFeeRefundable,
        direct_threshold: policy.directThreshold,
        admin_threshold: policy.adminThreshold,
      },
    };
  }
}
