import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import * as ExcelJS from 'exceljs';
import {
  type Payment,
  DisputeStatus,
  PaymentProvider,
  PaymentStatus,
  Prisma,
  ReconciliationMismatchStatus,
  Role,
  RefundStatus,
  SavedPaymentMethodKind,
} from '@prisma/client';
import { AuthenticatedUser, isAdmin } from '../common/types/authenticated-user';
import { orderInclude } from '../orders/order.include';
import { OrdersService } from '../orders/orders.service';
import { DbService } from '../db/db.service';
import { paginate, PaginatedResult } from '../common/dto/pagination.dto';
import { ConfirmPaymentDto, PaymentIntentDto, PaymentWebhookDto } from './dto/payment.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentGatewayService } from './providers/payment-gateway.service';
import type { PaymentIntentOutcome } from './providers/payment-gateway.types';
import { RAZORPAY_PROVIDERS } from './providers/razorpay-providers';
import { verifyHmacSha256 } from './providers/signature';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: DbService,
    private readonly orders: OrdersService,
    private readonly config: ConfigService,
    private readonly gateways: PaymentGatewayService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  async createIntent(orderId: string, user: AuthenticatedUser, dto: PaymentIntentDto) {
    const order = await this.orders.findOrder(orderId);
    if (
      !isAdmin(user) &&
      order.buyer_id !== user.id &&
      order.marketplace.owner_id !== user.id
    ) {
      throw new ForbiddenException('You do not have access to this order');
    }
    if (order.payment_mode === 'external') {
      throw new BadRequestException('External payments are confirmed by the seller');
    }
    if (order.payment_status === 'paid') throw new ConflictException('Order is already paid');
    if (order.status === 'cancelled') throw new BadRequestException('Order was cancelled');

    const savedMethod = dto.saved_method_id
      ? await this.db.findFirst('savedPaymentMethod', {
          where: { id: dto.saved_method_id, user_id: user.id },
        })
      : null;
    if (dto.saved_method_id && !savedMethod) {
      throw new NotFoundException('Saved payment method not found');
    }

    const provider = savedMethod
      ? this.providerForSavedKind(savedMethod.kind)
      : (dto.provider ?? PaymentProvider.mock);

    if (savedMethod && dto.provider && dto.provider !== provider) {
      throw new BadRequestException(
        'The selected payment provider does not match the saved payment method',
      );
    }

    if (provider === PaymentProvider.cod && order.marketplace.accepts_cod === false) {
      throw new BadRequestException('This store does not accept cash on delivery');
    }

    const adapter = this.gateways.get(provider);
    const outcome = await adapter.createIntent({
      order,
      user,
      provider,
      savedMethod,
      dto,
    });
    return this.shapeIntentResponse(outcome);
  }

  /** Maps a saved instrument to the rail that charges it. */
  private providerForSavedKind(kind: SavedPaymentMethodKind): PaymentProvider {
    switch (kind) {
      case SavedPaymentMethodKind.upi:
        return PaymentProvider.upi;
      case SavedPaymentMethodKind.card:
        return PaymentProvider.card;
      case SavedPaymentMethodKind.netbanking:
        return PaymentProvider.netbanking;
      case SavedPaymentMethodKind.wallet:
        return PaymentProvider.wallet;
    }
  }

  /** Monthly pay-later quota for the signed-in shopper. */
  async payLaterEligibility(buyerId: string) {
    return this.gateways.payLaterEligibility(buyerId);
  }

  async confirm(orderId: string, user: AuthenticatedUser, dto: ConfirmPaymentDto) {
    const order = await this.orders.findOrder(orderId);
    const isSeller = isAdmin(user) || order.marketplace.owner_id === user.id;
    const isBuyer = order.buyer_id === user.id;
    if (!isSeller && !isBuyer) {
      throw new ForbiddenException('You do not have access to this order');
    }

    if (order.payment_mode === 'external' && !isSeller) {
      throw new ForbiddenException('Only the seller can confirm an external payment');
    }
    if (order.payment_mode === 'internal' && !isSeller) {
      const autoConfirm = this.config.getOrThrow<boolean>('payments.autoConfirm');
      if (!autoConfirm) {
        throw new ForbiddenException('Payments must be confirmed by the payment webhook');
      }
    }
    if (order.payment_status === 'paid') return order;

    let payment = await this.db.findFirst('payment', {
      where: { order_id: order.id, reference: dto.reference },
    });
    if (!payment && isSeller) {
      payment = await this.db.create('payment', {
        data: {
          order_id: order.id,
          provider: dto.provider ?? PaymentProvider.vendor_qr,
          reference: dto.reference,
          amount: order.total,
          currency: order.currency,
          status: PaymentStatus.pending,
        },
      });
    }
    if (!payment) throw new NotFoundException('Payment reference not found for this order');

    // While a gateway attempt is outstanding, buyers must confirm that attempt.
    // Otherwise auto-confirm could mark the order paid through an unrelated
    // local rail without the signature check. Sellers stay authoritative.
    const currentIsRazorpay =
      payment.provider === PaymentProvider.razorpay ||
      (payment.payload &&
        typeof payment.payload === 'object' &&
        !Array.isArray(payment.payload) &&
        (payment.payload as Record<string, unknown>).gateway === 'razorpay');
    if (!isSeller && !currentIsRazorpay) {
      const pendingRazorpay = await this.db.findFirst('payment', {
        where: {
          order_id: order.id,
          id: { not: payment.id },
          status: PaymentStatus.pending,
          OR: [
            { provider: PaymentProvider.razorpay },
            {
              provider: { in: [...RAZORPAY_PROVIDERS] },
              payload: { path: ['gateway'], equals: 'razorpay' },
            },
          ],
        },
        orderBy: { created_at: 'desc' },
      });
      if (pendingRazorpay) {
        throw new ForbiddenException('Razorpay payment must be confirmed first');
      }
    }

    const adapter = this.gateways.find(payment.provider);
    let verification;
    if (adapter?.verifyConfirm) {
      verification = await adapter.verifyConfirm({ order, user, payment, dto });
    }

    const paymentUpdate: Prisma.PaymentUpdateInput = { status: PaymentStatus.paid };
    const payload = this.mergedPayload(payment.payload, verification?.payloadPatch);
    if (payload) paymentUpdate.payload = payload;

    const updated = await this.db.transaction(async (tx: any) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: paymentUpdate,
      });

      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          payment_status: PaymentStatus.paid,
          payment_reference: payment.reference,
          status: order.status === 'pending' ? 'confirmed' : order.status,
        },
        include: orderInclude,
      });
      await tx.orderStatusHistory?.create({
        data: {
          order_id: order.id,
          status: updatedOrder.status,
          payment_status: PaymentStatus.paid,
          actor_id: user.id,
          actor_role: isAdmin(user) ? 'admin' : isSeller ? 'seller' : 'buyer',
          actor_name: user.name ?? null,
          note: `Payment confirmed (${payment.provider})`,
        },
      });
      return updatedOrder;
    });

    const refreshed = await this.orders.refreshOrderNumber(updated.id);
    this.orders.broadcastOrder(refreshed, `Payment confirmed for ${refreshed.order_number}`);
    return refreshed;
  }

  async list(orderId: string, user: AuthenticatedUser) {
    await this.orders.getById(orderId, user);
    return this.db.findMany('payment', {
      where: { order_id: orderId },
      orderBy: { created_at: 'desc' },
    });
  }

  /** Existing internal webhook contract; unchanged for current clients. */
  async handleWebhook(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    dto: PaymentWebhookDto,
  ): Promise<{ received: true }> {
    const secret = this.config.getOrThrow<string>('payments.webhookSecret');
    if (!secret) {
      throw new ServiceUnavailableException('Payment webhook is not configured');
    }
    verifyHmacSha256(rawBody ?? Buffer.from(JSON.stringify(dto)), signature, secret, {
      missing: 'Missing webhook signature',
      invalid: 'Invalid webhook signature',
    });

    const payment = await this.db.findOne('payment', { where: { reference: dto.reference } });
    if (!payment) throw new NotFoundException('Payment not found');

    const status =
      dto.status === 'paid'
        ? PaymentStatus.paid
        : dto.status === 'failed'
          ? PaymentStatus.failed
          : PaymentStatus.refunded;

    return this.applyPaymentEvent(payment, status, dto.status);
  }

  /** Provider webhooks (currently Razorpay) normalize their own payload first. */
  async handleGatewayWebhook(
    slug: string,
    rawBody: Buffer | undefined,
    signature: string | undefined,
    headers?: Record<string, string | string[] | undefined>,
  ): Promise<{ received: true }> {
    const raw = rawBody ?? Buffer.alloc(0);
    const payloadHash = createHash('sha256').update(raw).digest('hex');

    const adapter = this.gateways.webhook(slug);
    let event;
    try {
      event = await adapter.normalizeWebhook!({
        rawBody: raw,
        signature,
        headers,
      });
    } catch (e: any) {
      await this.db.create('webhookEventLog', {
        data: {
          provider: slug,
          event_id: `rejected-${payloadHash}`,
          payload_hash: payloadHash,
          event_type: 'rejected',
          status: 'rejected',
          error: String(e?.message || 'webhook rejected').slice(0, 500),
          processed_at: new Date(),
        },
      }).catch(() => undefined);
      throw e;
    }
    const eventId = event?.eventId || payloadHash;
    try {
      await this.db.create('webhookEventLog', { data: { provider: slug, event_id: eventId, payload_hash: payloadHash, event_type: event?.event, status: 'received' } });
    } catch (e: any) {
      if (e?.code === 'P2002') {
        // Duplicate delivery: ack only when the first attempt finished.
        // A log stuck in received/processing means processing may have
        // crashed mid-flight — fall through and reprocess (handlers are
        // idempotent: payment events recheck status under row lock).
        let existingStatus: string | null = null;
        try {
          const existing = await this.db.findOne('webhookEventLog', {
            where: { provider_event_id: { provider: slug, event_id: eventId } },
            select: { status: true },
          });
          existingStatus = existing?.status ?? null;
        } catch {
          existingStatus = null;
        }
        if (existingStatus !== 'received' && existingStatus !== 'processing') {
          return { received: true }; // duplicate webhook (already processed/ignored/rejected, or status unknown)
        }
      } else {
        throw e;
      }
    }

    if (!event) {
      await this.db.updateOne('webhookEventLog', { where: { provider_event_id: { provider: slug, event_id: eventId } }, data: { status: 'ignored', processed_at: new Date() } }).catch(() => undefined);
      return { received: true };
    }
    await this.db.updateOne('webhookEventLog', { where: { provider_event_id: { provider: slug, event_id: eventId } }, data: { event_type: event.event, status: 'processing' } }).catch(() => undefined);

    // Refund webhook events: update Refund record + sync payment status (idempotent).
    if (event.refund) {
      const providerRefundId = event.refund.providerRefundId;
      if (providerRefundId) {
        const refund = await this.db.findFirst('refund', { where: { provider_refund_id: providerRefundId } });
        if (refund) {
          const nextStatus = event.refund.status === 'processed' ? RefundStatus.succeeded : event.refund.status === 'failed' ? RefundStatus.failed : RefundStatus.processing;
          if (refund.status !== nextStatus) {
            await this.db.updateOne('refund', {
              where: { id: refund.id },
              data: { status: nextStatus, processed_at: nextStatus === RefundStatus.succeeded || nextStatus === RefundStatus.failed ? new Date() : null, metadata: { ...(refund.metadata as any || {}), last_webhook_event: event.event, last_webhook_at: new Date().toISOString() } as any },
            });
            await this.syncRefundPaymentStatus(refund.payment_id);
          }
          await this.db.updateOne('webhookEventLog', { where: { provider_event_id: { provider: slug, event_id: eventId } }, data: { status: 'processed', processed_at: new Date() } }).catch(() => undefined);
          return { received: true };
        }
      }
      // No matching refund record - ignore to avoid corrupting payment state.
      await this.db.updateOne('webhookEventLog', { where: { provider_event_id: { provider: slug, event_id: eventId } }, data: { status: 'ignored', processed_at: new Date() } }).catch(() => undefined);
      return { received: true };
    }

    // Provider dispute/chargeback events create or update dispute records when
    // enabled. They never automatically cancel fulfilled orders or issue refunds.
    if (event.dispute) {
      const cfg = await this.db.findOne('appSetting', { where: { key: 'dispute_provider_integration_enabled' } }).catch(() => null);
      if (cfg?.value === 'false') {
        await this.db.updateOne('webhookEventLog', { where: { provider_event_id: { provider: slug, event_id: eventId } }, data: { status: 'ignored', processed_at: new Date(), error: 'provider_disputes_disabled' } }).catch(() => undefined);
        return { received: true };
      }

      let payment: Payment | null = null;
      if (event.reference) payment = await this.db.findOne('payment', { where: { reference: event.reference } });
      if (!payment && adapter.findWebhookPayment) payment = await adapter.findWebhookPayment(event);
      if (!payment && event.dispute.providerPaymentId) {
        payment = await this.db.findFirst('payment', { where: { payload: { path: ['razorpay_payment_id'], equals: event.dispute.providerPaymentId } } });
      }
      if (!payment) {
        await this.db.updateOne('webhookEventLog', { where: { provider_event_id: { provider: slug, event_id: eventId } }, data: { status: 'ignored', processed_at: new Date(), error: 'payment_not_found' } }).catch(() => undefined);
        return { received: true };
      }

      const providerDisputeId = event.dispute.providerDisputeId;
      const existing = providerDisputeId
        ? await this.db.findFirst('dispute', { where: { provider_dispute_id: providerDisputeId, provider: payment.provider } })
        : null;
      const disputeStatus = (event.dispute.status ?? 'open') as DisputeStatus;
      const terminal = ['won', 'lost', 'closed', 'recovered'].includes(disputeStatus);
      const disputeData = {
        order_id: payment.order_id,
        payment_id: payment.id,
        provider: payment.provider,
        provider_dispute_id: providerDisputeId,
        status: disputeStatus,
        reason: event.dispute.reason ?? existing?.reason ?? null,
        amount: event.dispute.amount ?? Number(existing?.amount ?? payment.amount ?? 0),
        currency: event.dispute.currency ?? existing?.currency ?? payment.currency,
        evidence_due_at: event.dispute.evidenceDueAt ? new Date(event.dispute.evidenceDueAt) : existing?.evidence_due_at ?? null,
        resolved_at: terminal ? new Date() : existing?.resolved_at ?? null,
      };
      const existingMetadata = (existing?.metadata as any || {});
      const metadata = { ...existingMetadata, provider_event: event.event, provider_dispute: event.dispute.metadata ?? existingMetadata.provider_dispute ?? null, provider_last_webhook_at: new Date().toISOString() } as any;
      if (existing) {
        await this.db.updateOne('dispute', { where: { id: existing.id }, data: { ...disputeData, metadata } });
      } else {
        await this.db.create('dispute', { data: { ...disputeData, metadata, opened_by_id: null } });
      }
      await this.db.updateOne('webhookEventLog', { where: { provider_event_id: { provider: slug, event_id: eventId } }, data: { status: 'processed', processed_at: new Date() } }).catch(() => undefined);
      return { received: true };
    }

    if (event.status === null) {
      await this.db.updateOne('webhookEventLog', { where: { provider_event_id: { provider: slug, event_id: eventId } }, data: { status: 'ignored', processed_at: new Date() } }).catch(() => undefined);
      return { received: true };
    }

    let payment: Payment | null = null;
    if (event.reference) {
      payment = await this.db.findOne('payment', { where: { reference: event.reference } });
    }
    if (!payment && adapter.findWebhookPayment) {
      payment = await adapter.findWebhookPayment(event);
    }
    if (!payment) {
      await this.db.updateOne('webhookEventLog', { where: { provider_event_id: { provider: slug, event_id: eventId } }, data: { status: 'ignored', processed_at: new Date(), error: 'payment_not_found' } }).catch(() => undefined);
      throw new NotFoundException('Payment not found for webhook event');
    }

    const result = await this.applyPaymentEvent(payment, event.status, event.event, event.payloadPatch);
    await this.db.updateOne('webhookEventLog', { where: { provider_event_id: { provider: slug, event_id: eventId } }, data: { status: 'processed', processed_at: new Date() } }).catch(() => undefined);
    return result;
  }

  private shapeIntentResponse(outcome: PaymentIntentOutcome) {
    return {
      ...(outcome.extra ?? {}),
      payment: outcome.payment,
      reference: outcome.reference,
      amount: outcome.amount,
      currency: outcome.currency,
      ...(outcome.upi_uri ? { upi_uri: outcome.upi_uri } : {}),
      ...(outcome.razorpay ? { razorpay: outcome.razorpay } : {}),
    };
  }

  private mergedPayload(
    existing: Prisma.JsonValue | null | undefined,
    patch?: Record<string, unknown>,
  ): Prisma.InputJsonValue | undefined {
    if (!patch || Object.keys(patch).length === 0) return undefined;
    const base = existing && typeof existing === 'object' && !Array.isArray(existing) ? (existing as Record<string, unknown>) : {};
    return { ...base, ...patch } as Prisma.InputJsonValue;
  }

  private async syncRefundPaymentStatus(paymentId: string) {
    await this.db.transaction(async (tx: any) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "payments" WHERE id = ${paymentId} FOR UPDATE`);
      }
      const payment = await tx.payment.findUnique({ where: { id: paymentId }, select: { id: true, order_id: true, amount: true, status: true } });
      if (!payment) return;
      const agg = await tx.refund.aggregate({
        where: { payment_id: paymentId, status: { in: [RefundStatus.succeeded, RefundStatus.recorded] } },
        _sum: { amount: true },
      });
      const succeeded = Number(agg._sum.amount ?? 0);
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
        const updatedOrder = await tx.order.update({ where: { id: payment.order_id }, data: { payment_status: nextStatus } });
        await tx.orderStatusHistory?.create({
          data: {
            order_id: payment.order_id,
            status: updatedOrder?.status ?? '',
            payment_status: String(nextStatus),
            actor_id: null,
            actor_role: 'system',
            actor_name: null,
            note: 'Payment status synced after refund',
          },
        });
      }
    });
  }

  private async applyPaymentEvent(payment: Payment, status: PaymentStatus, event: string, payloadPatch?: Record<string, unknown>) {
    if (payment.status === status) return { received: true as const };
    const outcome = await this.db.transaction(async (tx: any) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "payments" WHERE id = ${payment.id} FOR UPDATE`);
      }
      const current = (await tx.payment.findUnique({ where: { id: payment.id } })) ?? payment;
      if (current.status === status) return null;
      const data: Prisma.PaymentUpdateInput = { status };
      const merged = this.mergedPayload(current.payload, { ...(payloadPatch ?? {}), last_event: event, last_event_at: new Date().toISOString() });
      if (merged) data.payload = merged;
      const updatedPayment = await tx.payment.update({ where: { id: payment.id }, data });
      if (status === PaymentStatus.paid) {
        const order = await tx.order.update({
          where: { id: current.order_id },
          data: { payment_status: PaymentStatus.paid, payment_reference: current.reference, status: 'confirmed' },
          include: orderInclude,
        });
        await tx.orderStatusHistory?.create({
          data: {
            order_id: order.id,
            status: order.status,
            payment_status: PaymentStatus.paid,
            actor_id: null,
            actor_role: 'system',
            actor_name: null,
            note: `Payment confirmed via ${event}`,
          },
        });
        return { updatedPayment, orderId: order.id, paid: true };
      }
      const order = await tx.order.update({
        where: { id: current.order_id },
        data: { payment_status: status },
        include: orderInclude,
      });
      await tx.orderStatusHistory?.create({
        data: {
          order_id: order.id,
          status: order.status,
          payment_status: String(status),
          actor_id: null,
          actor_role: 'system',
          actor_name: null,
          note: `Payment ${status} via ${event}`,
        },
      });
      return { updatedPayment, orderId: order.id, paid: false };
    });

    if (!outcome) return { received: true as const };
    if (outcome.paid) {
      const refreshed = await this.orders.refreshOrderNumber(outcome.orderId);
      if (refreshed.status === 'confirmed') {
        this.orders.broadcastOrder(refreshed, `Payment confirmed for ${refreshed.order_number}`);
      }
    }
    return { received: true as const, payment: outcome.updatedPayment };
  }

  async adminList(query: { page: number; limit: number; status?: PaymentStatus; provider?: PaymentProvider }) {
    const where: Prisma.PaymentWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.provider ? { provider: query.provider } : {}),
    };
    const [rows, total] = await this.db.transaction([
      this.db.findMany('payment', {
        where,
        include: { order: { select: { id: true, order_number: true, buyer: { select: { id: true, name: true, email: true } } } } },
        orderBy: { created_at: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.count('payment', { where }),
    ]);
    const ids = rows.map((r: any) => r.id);
    const refundGroups = ids.length ? await this.db.groupBy('refund', {
      by: ['payment_id', 'status'],
      where: { payment_id: { in: ids }, status: { in: [RefundStatus.succeeded, RefundStatus.recorded, RefundStatus.requested, RefundStatus.approved, RefundStatus.processing] } },
      _sum: { amount: true },
    }) : [];
    const refundByPayment = new Map<string, number>();
    for (const g of refundGroups) {
      refundByPayment.set(g.payment_id, (refundByPayment.get(g.payment_id) ?? 0) + Number(g._sum.amount ?? 0));
    }
    const data = rows.map((p: any) => {
      const refundedAmount = refundByPayment.get(p.id) ?? 0;
      return { ...p, refunded_amount: refundedAmount, refundable_remaining: Math.max(0, Number(p.amount) - refundedAmount) };
    });
    return paginate(data, total, query.page, query.limit);
  }

  async adminMarkRefunded(id: string, actorId: string, body: { amount?: number; reason?: string } = {}) {
    return this.db.transaction(async (tx: any) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await (tx as any).$queryRaw(Prisma.sql`SELECT id FROM "payments" WHERE id = ${id} FOR UPDATE`);
      }
      const payment = await tx.payment.findUnique({ where: { id } });
      if (!payment) throw new NotFoundException('Payment not found');
      if (![PaymentStatus.paid, PaymentStatus.partially_refunded].includes(payment.status as any)) {
        throw new BadRequestException('Only paid/partially refunded payments can be refunded');
      }
      const countedAgg = await tx.refund.aggregate({ where: { payment_id: id, status: { in: [RefundStatus.requested, RefundStatus.approved, RefundStatus.processing, RefundStatus.succeeded, RefundStatus.recorded] } }, _sum: { amount: true } });
      const counted = Number(countedAgg._sum.amount ?? 0);
      const remaining = Number(payment.amount) - counted;
      const amount = body.amount != null ? Number(body.amount) : remaining;
      if (!(amount > 0) || amount > remaining + 0.0001) throw new BadRequestException('Invalid refund amount');

      const refund = await tx.refund.create({
        data: {
          order_id: payment.order_id,
          payment_id: payment.id,
          amount,
          currency: payment.currency,
          reason: body.reason,
          status: RefundStatus.recorded,
          mode: 'manual_record',
          provider: payment.provider,
          requested_by_id: actorId,
          processed_by_id: actorId,
          processed_at: new Date(),
          metadata: { source: 'admin_mark_refunded', manual_override: true, override_action: 'record_refund', actor_id: actorId, created_at_override: new Date().toISOString() } as any,
        },
      });
      const succeededAgg = await tx.refund.aggregate({ where: { payment_id: id, status: { in: [RefundStatus.succeeded, RefundStatus.recorded] } }, _sum: { amount: true } });
      const succeeded = Number(succeededAgg._sum.amount ?? 0);
      const nextStatus = succeeded >= Number(payment.amount) - 0.0001 ? PaymentStatus.refunded : succeeded > 0 ? PaymentStatus.partially_refunded : payment.status;
      await tx.payment.update({ where: { id }, data: { status: nextStatus } });
      const updatedOrder = await tx.order.update({ where: { id: payment.order_id }, data: { payment_status: nextStatus } });
      try {
        await tx.orderStatusHistory?.create({
          data: {
            order_id: payment.order_id,
            status: updatedOrder.status,
            payment_status: nextStatus,
            actor_id: actorId,
            actor_role: 'admin',
            actor_name: null,
            note: 'Refund recorded by admin',
          },
        });
      } catch {}
      return { refund, payment_status: nextStatus };
    });
  }

  private async notifyCriticalReconciliationMismatch(mismatch: { id?: string; order_id?: string | null; payment_id?: string | null; type?: string }) {
    if (!this.notifications) return;
    const admins = await this.db.findMany('user', {
      where: { OR: [{ role: { in: [Role.admin, Role.finance, Role.support] } }, { roles: { hasSome: [Role.admin, Role.finance, Role.support] } }] },
      select: { id: true },
    }).catch(() => []);
    if (!admins.length) return;
    await this.notifications.dispatchMany(admins.map((a) => ({
      user_id: a.id,
      type: 'reconciliation.critical_mismatch',
      title: 'Critical payment reconciliation mismatch',
      body: `Critical mismatch ${mismatch.type ?? 'db_paid_gateway_failed'} needs review${mismatch.payment_id ? ` for payment ${mismatch.payment_id}` : ''}.`,
      data: { mismatch_id: mismatch.id, order_id: mismatch.order_id, payment_id: mismatch.payment_id, type: mismatch.type, severity: 'critical' },
    }))).catch(() => undefined);
  }

  async adminReconciliationSummary() {
    const [paymentsByStatus, refundedPayments, partiallyRefundedPayments, refundRecords, openDisputes, paidOrdersRefunded, refundAmountAgg, requestedRefunds, openMismatches, failedRefunds, processingRefunds] = await Promise.all([
      this.db.groupBy('payment', { by: ['status'], _count: { _all: true }, _sum: { amount: true } }),
      this.db.count('payment', { where: { status: PaymentStatus.refunded } }),
      this.db.count('payment', { where: { status: PaymentStatus.partially_refunded } }),
      this.db.count('refund', ),
      this.db.count('dispute', { where: { status: { in: ['open', 'needs_evidence', 'under_review'] as any } } }),
      this.db.count('order', { where: { payment_status: PaymentStatus.refunded } }),
      this.db.aggregate('refund', { where: { status: { in: [RefundStatus.succeeded, RefundStatus.recorded] } }, _sum: { amount: true } }),
      this.db.count('refund', { where: { status: RefundStatus.requested } }),
      this.db.count('reconciliationMismatch', { where: { status: { in: [ReconciliationMismatchStatus.open, ReconciliationMismatchStatus.manual_review, ReconciliationMismatchStatus.suggested] } } }),
      this.db.count('refund', { where: { status: RefundStatus.failed } }),
      this.db.count('refund', { where: { status: RefundStatus.processing } }),
    ]);
    return {
      paymentsByStatus: paymentsByStatus.map((r: any) => ({ status: r.status, count: r._count._all, total: r._sum.amount })),
      refundedPayments,
      partiallyRefundedPayments,
      refundRecords,
      openDisputes,
      paidOrdersRefunded,
      totalRefundedAmount: refundAmountAgg._sum.amount ?? 0,
      requestedRefunds,
      openMismatches,
      failedRefunds,
      processingRefunds,
    };
  }

  async adminReconciliationRun(actorId: string, source: 'manual' | 'scheduler' = 'manual') {
    const summary = await this.adminReconciliationSummary();
    // Basic mismatch detection (DB-first foundation). Provider auto-sync is next slice.
    const paidPayments = await this.db.findMany('payment', {
      where: { status: { in: [PaymentStatus.paid, PaymentStatus.partially_refunded, PaymentStatus.refunded] } },
      include: { order: { select: { id: true, payment_status: true, status: true } } },
      take: 500,
    });
    let created = 0;
    let criticalMismatchesCreated = 0;
    for (const p of paidPayments) {
      const issues: Array<{ type: string; severity: string; details: any }> = [];
      if (p.status === PaymentStatus.paid && p.order.payment_status === PaymentStatus.failed) {
        issues.push({ type: 'db_paid_gateway_or_order_failed', severity: 'critical', details: { payment_status: p.status, order_payment_status: p.order.payment_status } });
      }
      if (p.status === PaymentStatus.refunded) {
        const succeeded = await this.db.count('refund', { where: { payment_id: p.id, status: { in: [RefundStatus.succeeded, RefundStatus.recorded] } } });
        if (succeeded === 0) issues.push({ type: 'refunded_without_refund_record', severity: 'high', details: { payment_id: p.id } });
      }
      if (p.status === PaymentStatus.paid) {
        const succeeded = await this.db.count('refund', { where: { payment_id: p.id, status: { in: [RefundStatus.succeeded, RefundStatus.recorded] } } });
        if (succeeded > 0) issues.push({ type: 'payment_paid_but_has_succeeded_refunds', severity: 'medium', details: { payment_id: p.id, succeeded_refunds: succeeded } });
      }
      for (const issue of issues) {
        const existing = await this.db.findFirst('reconciliationMismatch', { where: { payment_id: p.id, type: issue.type, status: { in: [ReconciliationMismatchStatus.open, ReconciliationMismatchStatus.manual_review, ReconciliationMismatchStatus.suggested] } } });
        if (!existing) {
          const mismatch = await this.db.create('reconciliationMismatch', { data: { order_id: p.order_id, payment_id: p.id, type: issue.type, severity: issue.severity, status: ReconciliationMismatchStatus.open, source_of_truth: 'db', details: issue.details as any } });
          created++;
          if (issue.severity === 'critical') {
            criticalMismatchesCreated++;
            await this.notifyCriticalReconciliationMismatch({ id: mismatch.id, order_id: p.order_id, payment_id: p.id, type: issue.type });
          }
        }
      }
    }
    // Priority mismatch: DB/order says paid but latest gateway payment failed
    const failedPayments = await this.db.findMany('payment', { where: { status: PaymentStatus.failed }, include: { order: { select: { id: true, payment_status: true } } }, take: 500 });
    for (const p of failedPayments) {
      if ([PaymentStatus.paid, PaymentStatus.partially_refunded].includes(p.order.payment_status as any)) {
        const type = 'db_paid_gateway_failed';
        const existing = await this.db.findFirst('reconciliationMismatch', { where: { payment_id: p.id, type, status: { in: [ReconciliationMismatchStatus.open, ReconciliationMismatchStatus.manual_review, ReconciliationMismatchStatus.suggested] } } });
        if (!existing) {
          const mismatch = await this.db.create('reconciliationMismatch', { data: { order_id: p.order_id, payment_id: p.id, type, severity: 'critical', status: ReconciliationMismatchStatus.open, source_of_truth: 'db', details: { payment_status: p.status, order_payment_status: p.order.payment_status } as any } });
          created++;
          criticalMismatchesCreated++;
          await this.notifyCriticalReconciliationMismatch({ id: mismatch.id, order_id: p.order_id, payment_id: p.id, type });
        }
      }
    }
    const mismatchCount = await this.db.count('reconciliationMismatch', { where: { status: { in: [ReconciliationMismatchStatus.open, ReconciliationMismatchStatus.manual_review, ReconciliationMismatchStatus.suggested] } } });
    return { ran_at: new Date().toISOString(), actor_id: actorId, mode: source, summary, mismatches_created: created, critical_mismatches_created: criticalMismatchesCreated, open_mismatches: mismatchCount };
  }

  async adminListMismatches(query: { page: number; limit: number; status?: ReconciliationMismatchStatus }) {
    const where: Prisma.ReconciliationMismatchWhereInput = { ...(query.status ? { status: query.status } : {}) };
    const [data, total] = await this.db.transaction([
      this.db.findMany('reconciliationMismatch', { where, orderBy: { created_at: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
      this.db.count('reconciliationMismatch', { where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  async adminResolveMismatch(id: string, actorId: string, body: { status: ReconciliationMismatchStatus; resolution_note?: string; notes?: string; action_note?: string; assigned_to_id?: string; flag?: string; is_hold?: boolean }) {
    const existing = await this.db.findOne('reconciliationMismatch', { where: { id } });
    if (!existing) throw new NotFoundException('Mismatch not found');
    const terminal = ['resolved', 'auto_fixed', 'ignored', 'rejected'].includes(body.status as any);
    const isHold = body.status === ('hold' as any) ? true : body.is_hold ?? (existing as any).is_hold ?? false;
    return this.db.updateOne('reconciliationMismatch', {
      where: { id },
      data: {
        status: body.status,
        resolution_note: body.resolution_note,
        notes: body.notes !== undefined ? body.notes : (existing as any).notes,
        action_note: body.action_note !== undefined ? body.action_note : (existing as any).action_note,
        assigned_to_id: body.assigned_to_id !== undefined ? body.assigned_to_id : (existing as any).assigned_to_id,
        flag: body.flag !== undefined ? body.flag : (existing as any).flag,
        is_hold: isHold,
        resolved_by_id: actorId,
        resolved_at: terminal ? new Date() : null,
      } as any,
    });
  }

  async adminSuggestMismatchFix(id: string) {
    const m = await this.db.findOne('reconciliationMismatch', { where: { id } });
    if (!m) throw new NotFoundException('Mismatch not found');
    if (m.type === 'db_paid_gateway_failed' || m.type === 'db_paid_gateway_or_order_failed') {
      return { mismatch_id: id, suggestion: 'manual_review', safe_auto_fix: false, severity: 'critical', recommended_actions: ['verify_provider_status', 'hold_fulfillment', 'manual_reconcile_with_approval_log'], note: 'Critical: DB/order indicates paid while gateway/order indicates failed. Do not auto-fix. Verify provider status, hold fulfillment-sensitive actions, then reconcile/refund/cancel with approval log.' };
    }
    if (m.type === 'refunded_without_refund_record') {
      if (m.payment_id) {
        const existingRecorded = await this.db.count('refund', { where: { payment_id: m.payment_id, status: { in: [RefundStatus.succeeded, RefundStatus.recorded] } } });
        if (existingRecorded > 0) return { mismatch_id: id, suggestion: 'resolve_stale', safe_auto_fix: true, recommended_actions: ['resolve_stale'], note: 'Refund record now exists; mismatch is stale and can be resolved safely.' };
        const existingCounted = await this.db.count('refund', { where: { payment_id: m.payment_id, status: { in: [RefundStatus.requested, RefundStatus.approved, RefundStatus.processing, RefundStatus.succeeded, RefundStatus.recorded] } } });
        if (existingCounted > 0) return { mismatch_id: id, suggestion: 'manual_review', safe_auto_fix: false, recommended_actions: ['inspect_pending_or_processing_refunds', 'avoid_duplicate_refund'], note: 'Pending/approved/processing refunds already reserve refundable amount; auto-creating another recorded refund would risk over-refund.' };
      }
      return { mismatch_id: id, suggestion: 'create_recorded_refund', safe_auto_fix: true, recommended_actions: ['create_recorded_refund', 'sync_payment_status'], note: 'Payment marked refunded but no succeeded/recorded refund record exists. Safe to create a recorded refund record and sync status.' };
    }
    if (m.type === 'payment_paid_but_has_succeeded_refunds') {
      return { mismatch_id: id, suggestion: 'sync_payment_status', safe_auto_fix: true, recommended_actions: ['sync_payment_status'], note: 'Payment is marked paid but succeeded/recorded refunds exist. Safe to sync payment status from refund records.' };
    }
    return { mismatch_id: id, suggestion: 'manual_review', safe_auto_fix: false, note: 'No safe automatic fix available. Review details and resolve manually.' };
  }

  async adminAutoFixMismatch(id: string, actorId: string) {
    const m = await this.db.findOne('reconciliationMismatch', { where: { id } });
    if (!m) throw new NotFoundException('Mismatch not found');
    const suggestion = await this.adminSuggestMismatchFix(id);
    if (!suggestion.safe_auto_fix) throw new BadRequestException('Mismatch is not safe for auto-fix; manual review required');

    if (suggestion.suggestion === 'create_recorded_refund' && m.payment_id) {
      const payment = await this.db.findOne('payment', { where: { id: m.payment_id } });
      if (!payment) throw new NotFoundException('Payment not found');
      const existingRecorded = await this.db.count('refund', { where: { payment_id: payment.id, status: { in: [RefundStatus.succeeded, RefundStatus.recorded] } } });
      if (existingRecorded === 0) {
        const countedAgg = await this.db.aggregate('refund', {
          where: { payment_id: payment.id, status: { in: [RefundStatus.requested, RefundStatus.approved, RefundStatus.processing, RefundStatus.succeeded, RefundStatus.recorded] } },
          _sum: { amount: true },
        });
        const counted = Number(countedAgg._sum.amount ?? 0);
        const paymentAmount = Number(payment.amount);
        const remaining = Math.max(0, paymentAmount - counted);
        if (remaining > 0.0001 && counted <= 0.0001) {
          await this.db.create('refund', {
            data: {
              order_id: payment.order_id,
              payment_id: payment.id,
              amount: remaining,
              currency: payment.currency,
              reason: 'Auto-fix reconciliation: refunded_without_refund_record',
              status: RefundStatus.recorded,
              mode: 'manual_record',
              provider: payment.provider,
              requested_by_id: actorId,
              processed_by_id: actorId,
              processed_at: new Date(),
              metadata: { source: 'reconciliation_auto_fix', mismatch_id: id } as any,
            },
          });
          await this.syncRefundPaymentStatus(payment.id);
        } else {
          throw new BadRequestException('Cannot auto-fix recorded refund because counted refunds already reserve payment; manual review required');
        }
      }
      await this.db.updateOne('reconciliationMismatch', { where: { id }, data: { status: ReconciliationMismatchStatus.auto_fixed, resolved_by_id: actorId, resolved_at: new Date(), resolution_note: 'Auto-fixed: created recorded refund record and synced payment status.' } });
      return { ok: true, action: 'create_recorded_refund' };
    }

    if (suggestion.suggestion === 'sync_payment_status' && m.payment_id) {
      const payment = await this.db.findOne('payment', { where: { id: m.payment_id } });
      if (!payment) throw new NotFoundException('Payment not found');
      await this.syncRefundPaymentStatus(payment.id);
      await this.db.updateOne('reconciliationMismatch', { where: { id }, data: { status: ReconciliationMismatchStatus.auto_fixed, resolved_by_id: actorId, resolved_at: new Date(), resolution_note: 'Auto-fixed: synced payment status from succeeded refund records.' } });
      return { ok: true, action: 'sync_payment_status' };
    }

    if (suggestion.suggestion === 'resolve_stale') {
      await this.db.updateOne('reconciliationMismatch', { where: { id }, data: { status: ReconciliationMismatchStatus.auto_fixed, resolved_by_id: actorId, resolved_at: new Date(), resolution_note: 'Auto-fixed: mismatch condition no longer present (stale).' } });
      return { ok: true, action: 'resolve_stale' };
    }

    throw new BadRequestException('No auto-fix handler for this mismatch');
  }

  async adminAutoFixSafeMismatches(actorId: string, limit = 50) {
    const take = Math.min(200, Math.max(1, Number(limit) || 50));
    const candidates = await this.db.findMany('reconciliationMismatch', {
      where: { status: { in: [ReconciliationMismatchStatus.open, ReconciliationMismatchStatus.suggested] } },
      orderBy: { created_at: 'asc' },
      take,
    });
    const results: Array<{ id: string; ok: boolean; action?: string; error?: string; skipped?: boolean }> = [];
    for (const m of candidates) {
      try {
        const suggestion = await this.adminSuggestMismatchFix(m.id);
        if (!suggestion.safe_auto_fix) { results.push({ id: m.id, ok: true, skipped: true, action: suggestion.suggestion }); continue; }
        const r = await this.adminAutoFixMismatch(m.id, actorId);
        results.push({ id: m.id, ok: true, action: (r as any).action });
      } catch (e: any) {
        results.push({ id: m.id, ok: false, error: e?.message || 'failed' });
      }
    }
    return { requested: candidates.length, fixed: results.filter((r) => r.ok && !r.skipped).length, skipped: results.filter((r) => r.skipped).length, failed: results.filter((r) => !r.ok).length, results };
  }

  async adminListWebhookEvents(query: { page: number; limit: number; provider?: string }) {
    const where: Prisma.WebhookEventLogWhereInput = { ...(query.provider ? { provider: query.provider } : {}) };
    const [data, total] = await this.db.transaction([
      this.db.findMany('webhookEventLog', { where, orderBy: { created_at: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
      this.db.count('webhookEventLog', { where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  async adminReconciliationExport(format: 'csv' | 'json' | 'ai' | 'excel' | 'excel_html' | 'xlsx' = 'csv') {
    const rows = await this.db.findMany('payment', {
      include: { order: { select: { id: true, order_number: true, payment_status: true, status: true } }, refunds: { select: { id: true, amount: true, status: true, mode: true } } },
      orderBy: { created_at: 'desc' },
      take: 1000,
    });
    if (format === 'json') return { format, rows };
    const header = ['payment_id', 'order_number', 'provider', 'reference', 'amount', 'currency', 'payment_status', 'order_payment_status', 'order_status', 'refund_count', 'refunded_amount', 'created_at'];
    const mapped = rows.map((p) => {
      const refundedAmount = (p.refunds || []).filter((r: any) => ['succeeded', 'recorded'].includes(r.status)).reduce((s: number, r: any) => s + Number(r.amount), 0);
      return [p.id, p.order?.order_number, p.provider, p.reference, String(p.amount), p.currency, p.status, p.order?.payment_status, p.order?.status, String((p.refunds || []).length), String(refundedAmount), p.created_at.toISOString()];
    });
    if (format === 'ai') {
      const lines = ['# Reconciliation Export (AI/tabular)', '', `Generated: ${new Date().toISOString()}`, '', '| ' + header.join(' | ') + ' |', '| ' + header.map(() => '---').join(' | ') + ' |'];
      for (const r of mapped) lines.push('| ' + r.map((v) => String(v ?? '').replace(/\|/g, '\\|')).join(' | ') + ' |');
      return { format: 'ai', filename: `reconciliation-${new Date().toISOString().slice(0, 10)}.md`, content: lines.join('\n') };
    }
    if (format === 'excel_html') {
      const escHtml = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const headCells = header.map((h) => `<th>${escHtml(h)}</th>`).join('');
      const bodyRows = mapped.map((r) => `<tr>${r.map((v) => `<td>${escHtml(v)}</td>`).join('')}</tr>`).join('\n');
      const content = `<!DOCTYPE html><html xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>Reconciliation</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--></head><body><table border="1"><thead><tr>${headCells}</tr></thead><tbody>${bodyRows}</tbody></table></body></html>`;
      return { format: 'excel_html', filename: `reconciliation-${new Date().toISOString().slice(0, 10)}.xls`, content, contentType: 'application/vnd.ms-excel', note: 'Excel-compatible HTML worksheet; use XLSX export for native Excel workbook.' };
    }
    if (format === 'excel' || format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      wb.creator = 'DukaanHub';
      wb.created = new Date();
      const ws = wb.addWorksheet('Reconciliation');
      ws.columns = header.map((h) => ({ header: h, key: h, width: Math.max(14, h.length + 2) }));
      ws.getRow(1).font = { bold: true };
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      for (const r of mapped) {
        const row: any = {};
        header.forEach((h, i) => { row[h] = r[i]; });
        ws.addRow(row);
      }
      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      return { format: 'xlsx', filename: `reconciliation-${new Date().toISOString().slice(0, 10)}.xlsx`, contentBase64: buf.toString('base64'), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    }
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [header.join(','), ...mapped.map((r) => r.map(esc).join(','))];
    return { format: 'csv', filename: `reconciliation-${new Date().toISOString().slice(0, 10)}.csv`, content: lines.join('\n') };
  }
}
