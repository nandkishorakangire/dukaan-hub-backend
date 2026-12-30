import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  DeliverySpeed,
  OrderStatus,
  PaymentMode,
  PaymentStatus,
  Prisma,
  RefundStatus,
} from '@prisma/client';
import { paginate, PaginatedResult } from '../common/dto/pagination.dto';
import { AuthenticatedUser, isAdmin } from '../common/types/authenticated-user';
import { MarketplacesService } from '../marketplaces/marketplaces.service';
import { DbService } from '../db/db.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../outbox/outbox.service';
import { calculateTcs, isInterState } from '../common/gst';
import { CreateOrderDto } from './dto/create-order.dto';
import { ListOrdersQueryDto } from './dto/list-orders-query.dto';
import { UpdateOrderAddressDto } from './dto/update-order-address.dto';
import { orderInclude, OrderWithRelations } from './order.include';
import {
  CANCELLABLE_STATUSES,
  calculateCouponDiscount,
  calculateOrderTotals,
  canTransition,
} from './order-pricing';

type OrderLine = {
  product_id: string;
  name: string;
  price: number;
  quantity: number;
  subtotal: number;
};

@Injectable()
export class OrdersService {
  constructor(
    private readonly db: DbService,
    private readonly marketplaces: MarketplacesService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
  ) {}

  async create(buyer: AuthenticatedUser, dto: CreateOrderDto): Promise<OrderWithRelations> {
    const marketplace = await this.db.findOne('marketplace', {
      where: { id: dto.marketplace_id },
      select: {
        id: true,
        name: true,
        owner_id: true,
        accepts_internal_payments: true,
        delivery_eta_minutes: true,
        seller_gstin: true,
        seller_state: true,
        gst_status: true,
      },
    });
    if (!marketplace) throw new NotFoundException('Marketplace not found');

    if (dto.payment_mode === PaymentMode.internal && !marketplace.accepts_internal_payments) {
      throw new BadRequestException('This marketplace does not accept in-app payments');
    }

    // Merge duplicate lines so a client cannot bypass the per-line quantity cap.
    const quantities = new Map<string, number>();
    for (const item of dto.items) {
      const next = (quantities.get(item.product_id) ?? 0) + item.quantity;
      if (next > 99) throw new BadRequestException('Maximum quantity per product is 99');
      quantities.set(item.product_id, next);
    }
    const productIds = [...quantities.keys()];

    const products = await this.db.findMany('product', {
      where: { id: { in: productIds }, marketplace_id: marketplace.id, is_active: true },
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    if (products.length !== productIds.length) {
      throw new BadRequestException('One or more products are unavailable');
    }

    // Unregistered marketplace sellers (Enrolment ID instead of GSTIN) may
    // supply goods only intra-State through an e-commerce operator. Block
    // inter-State goods orders when both states are known; services are
    // exempt from this guard.
    const sellerRegistered = Boolean(marketplace.seller_gstin);
    const interState = isInterState(marketplace.seller_state, dto.delivery_address?.state);
    const hasGoods = products.some((product: any) => product.listing_type !== 'service');
    if (!sellerRegistered && interState && hasGoods) {
      throw new BadRequestException(
        'This seller can only deliver within their state. Please choose an address in the seller\u2019s state or a GST-registered seller.',
      );
    }

    const lines: OrderLine[] = [];
    for (const [productId, quantity] of quantities) {
      const product = byId.get(productId)!;
      if (product.stock_quantity < quantity) {
        throw new ConflictException(
          product.stock_quantity === 0
            ? `${product.name} is out of stock`
            : `Only ${product.stock_quantity} of ${product.name} left in stock`,
        );
      }
      const price = Number(product.price);
      lines.push({
        product_id: product.id,
        name: product.name,
        price,
        quantity,
        subtotal: price * quantity,
      });
    }

    const subtotal = lines.reduce((sum, line) => sum + line.subtotal, 0);

    let discount = 0;
    let couponCode: string | null = null;
    if (dto.coupon_code) {
      const coupon = await this.db.findOne('coupon', { where: { code: dto.coupon_code } });
      const now = new Date();
      const valid =
        coupon &&
        coupon.is_active &&
        (!coupon.starts_at || coupon.starts_at <= now) &&
        (!coupon.ends_at || coupon.ends_at >= now);
      if (!valid) throw new BadRequestException('Invalid or expired coupon');
      discount = calculateCouponDiscount(subtotal, {
        type: coupon.type,
        value: Number(coupon.value),
        max_discount: coupon.max_discount != null ? Number(coupon.max_discount) : null,
        min_order: Number(coupon.min_order),
      });
      if (discount <= 0) {
        throw new BadRequestException('This coupon is not applicable to this order');
      }
      couponCode = coupon.code;
    }

    const totals = calculateOrderTotals({
      subtotal,
      discount,
      deliveryFee: this.config.getOrThrow<number>('payments.deliveryFee'),
      handlingFee: this.config.getOrThrow<number>('payments.handlingFee'),
      tipAmount: dto.tip_amount ?? 0,
      donationAmount: dto.donation_amount ?? 0,
      freeDeliveryThreshold: this.config.getOrThrow<number>('payments.freeDeliveryThreshold'),
      fastDeliveryFee:
        dto.delivery_speed === DeliverySpeed.fast
          ? this.config.getOrThrow<number>('payments.fastDeliveryFee')
          : 0,
    });

    // Section 52 TCS snapshot: 0.5% of net taxable value only when the
    // platform collects payment (internal mode) for a GST-registered seller.
    // Taxable value excludes exempt/reverse-charge lines, strips GST from
    // GST-inclusive prices (when a rate is set), and allocates the coupon
    // discount pro-rata. External/seller-collected payments carry no TCS.
    const taxableLines = lines.reduce((sum, line) => {
      const product: any = byId.get(line.product_id);
      if (product?.is_gst_exempt || product?.is_reverse_charge) return sum;
      const rate = Number(product?.gst_rate_percent ?? 0);
      return sum + (rate > 0 ? line.subtotal * (100 / (100 + rate)) : line.subtotal);
    }, 0);
    const discountFactor =
      totals.subtotal > 0 ? Math.max(0, (totals.subtotal - totals.discount) / totals.subtotal) : 0;
    const netTaxableValue = Math.round(taxableLines * discountFactor * 100) / 100;
    const tcs = calculateTcs({
      netTaxableValue,
      interState,
      sellerRegistered,
      platformCollects: dto.payment_mode === PaymentMode.internal,
    });

    const order = await this.db.transaction(async (tx: any) => {
      // Serialize per-marketplace order numbering: lock the marketplace row so
      // concurrent creates cannot compute the same count+1 sequence.
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "marketplaces" WHERE id = ${marketplace.id} FOR UPDATE`,
        );
      }
      for (const line of lines) {
        const updated = await tx.product.updateMany({
          where: { id: line.product_id, stock_quantity: { gte: line.quantity } },
          data: { stock_quantity: { decrement: line.quantity }, version: { increment: 1 } },
        });
        if (updated.count === 0) {
          throw new ConflictException(`Insufficient stock for ${line.name}`);
        }
      }

      const createdAt = new Date();
      const sequence =
        (await tx.order.count({
          where: { marketplace_id: marketplace.id, created_at: this.yearRange(createdAt) },
        })) + 1;
      const lineEtas = lines
        .map((line) => byId.get(line.product_id)?.delivery_eta_minutes)
        .filter((v: any) => typeof v === 'number');
      const etaMinutes = lineEtas.length
        ? Math.max(...lineEtas)
        : (marketplace.delivery_eta_minutes ?? null);
      const promisedByAt = etaMinutes ? new Date(createdAt.getTime() + etaMinutes * 60_000) : null;
      const order = await tx.order.create({
        data: {
          order_number: this.buildOrderNumber(
            {
              status: 'pending',
              payment_status: 'pending',
              payment_mode: dto.payment_mode,
              provider: null,
              delivery_speed: dto.delivery_speed ?? DeliverySpeed.standard,
              delivery_address: dto.delivery_address,
              marketplaceName: marketplace.name,
              createdAt,
            },
            sequence,
          ),
          buyer_id: buyer.id,
          marketplace_id: marketplace.id,
          subtotal: totals.subtotal,
          discount: totals.discount,
          delivery_fee: totals.delivery_fee,
          handling_fee: totals.handling_fee,
          tip_amount: totals.tip_amount,
          donation_amount: totals.donation_amount,
          total: totals.total,
          currency: 'INR',
          coupon_code: couponCode,
          net_taxable_value: netTaxableValue,
          tcs_amount: tcs.total,
          tcs_cgst: tcs.cgst,
          tcs_sgst: tcs.sgst,
          tcs_igst: tcs.igst,
          is_inter_state: interState,
          delivery_speed: dto.delivery_speed ?? DeliverySpeed.standard,
          gstin: dto.gstin,
          gift_packaging: dto.gift_packaging ?? false,
          payment_mode: dto.payment_mode,
          payment_status: 'pending',
          status: 'pending',
          promised_by_at: promisedByAt,
          notes: dto.notes,
          delivery_address: dto.delivery_address
            ? (dto.delivery_address as unknown as Prisma.InputJsonValue)
            : undefined,
          items: {
            create: lines.map((line) => ({
              product_id: line.product_id,
              name: line.name,
              price: line.price,
              quantity: line.quantity,
              subtotal: line.subtotal,
            })),
          },
        },
        include: orderInclude,
      });
      await tx.orderStatusHistory.create({
        data: {
          order_id: order.id,
          status: 'pending',
          payment_status: 'pending',
          actor_id: buyer.id,
          actor_role: 'buyer',
          actor_name: buyer.name ?? null,
          note: 'Order placed',
        },
      });
      await this.outbox.enqueueOrderChanged(
        tx,
        order,
        [order.buyer_id, marketplace.owner_id],
        [
          {
            user_id: marketplace.owner_id,
            payload: {
              type: 'order:new',
              order_id: order.id,
              title: 'New order received',
              body: `${order.order_number} · ₹${order.total}`,
            },
          },
        ],
      );
      if (
        dto.attribution?.anon_id ||
        dto.attribution?.utm_source ||
        dto.attribution?.utm_campaign
      ) {
        await tx.campaignEvent.create({
          data: {
            anon_id: dto.attribution?.anon_id ?? null,
            user_id: buyer.id,
            session_id: dto.attribution?.session_id ?? null,
            event_type: 'order_placed',
            utm_source: dto.attribution?.utm_source ?? null,
            utm_medium: dto.attribution?.utm_medium ?? null,
            utm_campaign: dto.attribution?.utm_campaign ?? null,
            utm_term: dto.attribution?.utm_term ?? null,
            utm_content: dto.attribution?.utm_content ?? null,
            landing_path: dto.attribution?.landing_path ?? null,
            referrer: dto.attribution?.referrer ?? null,
            platform: dto.attribution?.platform ?? null,
            app_version: dto.attribution?.app_version ?? null,
            marketplace_id: order.marketplace_id,
            order_id: order.id,
            metadata: {
              total: String(order.total ?? ''),
              currency: order.currency ?? 'INR',
              payment_mode: order.payment_mode,
            },
          },
        });
        if (dto.attribution?.anon_id) {
          await tx.campaignEvent.updateMany({
            where: { anon_id: dto.attribution.anon_id, user_id: null },
            data: { user_id: buyer.id },
          });
        }
      }
      return order;
    });

    await this.outbox.processOnce();
    await this.broadcastStock(productIds);

    return order;
  }

  async list(
    user: AuthenticatedUser,
    query: ListOrdersQueryDto,
  ): Promise<PaginatedResult<OrderWithRelations>> {
    const where: Prisma.OrderWhereInput = {};

    if (query.marketplace_id) {
      await this.marketplaces.assertOwned(query.marketplace_id, user);
      where.marketplace_id = query.marketplace_id;
    } else if (!isAdmin(user)) {
      where.buyer_id = user.id;
    }
    if (query.status) where.status = query.status;

    return this.paginateOrders(where, query);
  }

  async listForSeller(
    user: AuthenticatedUser,
    query: ListOrdersQueryDto,
  ): Promise<PaginatedResult<OrderWithRelations>> {
    const marketplaces = await this.db.findMany('marketplace', {
      where: isAdmin(user) ? {} : { owner_id: user.id },
      select: { id: true },
    });
    const ownedIds = marketplaces.map((marketplace) => marketplace.id);
    if (query.marketplace_id && !isAdmin(user) && !ownedIds.includes(query.marketplace_id)) {
      return paginate([], 0, query.page, query.limit);
    }
    const search = query.search?.trim();
    const where: Prisma.OrderWhereInput = {
      marketplace_id: query.marketplace_id ? query.marketplace_id : { in: ownedIds },
      ...(query.status ? { status: query.status } : {}),
      ...(search
        ? {
            OR: [
              { order_number: { contains: search, mode: 'insensitive' } },
              { buyer: { name: { contains: search, mode: 'insensitive' } } },
              { marketplace: { name: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    return this.paginateOrders(where, query);
  }

  async getById(id: string, user: AuthenticatedUser): Promise<OrderWithRelations> {
    const order = await this.findOrder(id);
    this.assertCanView(order, user);
    return order;
  }

  async updateStatus(
    id: string,
    user: AuthenticatedUser,
    status: OrderStatus,
  ): Promise<OrderWithRelations> {
    const order = await this.findOrder(id);
    this.assertCanSell(order, user);

    if (order.status === status) return order;
    if (!canTransition(order.status, status)) {
      throw new BadRequestException(`Cannot change status from ${order.status} to ${status}`);
    }
    if (status === OrderStatus.cancelled) {
      return this.cancelOrder(order, user, 'Order cancelled by seller');
    }

    const data: Prisma.OrderUpdateInput = {
      status,
      ...(status === OrderStatus.delivered ? { delivered_at: new Date() } : {}),
    };

    // Atomic transition: lock the order row and apply the status change only
    // if it still has the status we validated, with history in the same tx.
    let updated = await this.db.transaction(async (tx: any) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "orders" WHERE id = ${id} FOR UPDATE`);
      }
      const conditional = await tx.order.updateMany({
        where: { id, status: order.status },
        data,
      });
      if (conditional.count === 0) {
        throw new ConflictException(`Order status changed concurrently (expected ${order.status})`);
      }
      const fresh = await tx.order.findUnique({ where: { id }, include: orderInclude });
      await tx.orderStatusHistory.create({
        data: {
          order_id: id,
          status: String(status),
          payment_status: order.payment_status,
          actor_id: user.id,
          actor_role: this.orderActorRole(order, user),
          actor_name: user.name ?? null,
          note: `Order marked ${status}`,
        },
      });
      await this.outbox.enqueueOrderChanged(
        tx,
        fresh,
        [order.buyer_id, order.marketplace.owner_id],
        [
          {
            user_id: order.buyer_id,
            payload: {
              type: 'order:update',
              order_id: id,
              status: String(status),
              title: 'Order updated',
              body: `Order ${fresh.order_number} is now ${status}`,
            },
          },
        ],
      );
      return fresh;
    });
    updated = await this.findOrder(id).catch(() => updated);

    if (status === OrderStatus.delivered) {
      updated = await this.refreshOrderNumber(id);
    }

    await this.outbox.processOnce();
    return updated;
  }

  /** Mark orders as seen by the seller (for notification badge sync across devices). */
  async markSeen(user: AuthenticatedUser, orderIds: string[]): Promise<void> {
    if (!orderIds.length) return;

    const orders = await this.db.findMany('order', {
      where: { id: { in: orderIds } },
      include: { marketplace: { select: { owner_id: true } } },
    });

    const ownedOrderIds = orders
      .filter((o: any) => isAdmin(user) || o.marketplace.owner_id === user.id)
      .map((o: any) => o.id);

    if (!ownedOrderIds.length) return;

    await this.db.updateMany('order', {
      where: { id: { in: ownedOrderIds }, seen_at: null },
      data: { seen_at: new Date() },
    });
  }

  /** Lets the buyer correct the delivery address until the parcel ships. */
  async updateAddress(
    id: string,
    user: AuthenticatedUser,
    dto: UpdateOrderAddressDto,
  ): Promise<OrderWithRelations> {
    const order = await this.findOrder(id);
    if (!isAdmin(user) && order.buyer_id !== user.id) {
      throw new ForbiddenException('Only the buyer can change the delivery address');
    }
    if (
      order.status === OrderStatus.shipped ||
      order.status === OrderStatus.out_for_delivery ||
      order.status === OrderStatus.delivered
    ) {
      throw new BadRequestException('This order has already shipped');
    }
    if (order.status === OrderStatus.cancelled) {
      throw new BadRequestException('This order was cancelled');
    }

    let updated = await this.db.updateOne('order', {
      where: { id },
      data: { delivery_address: dto.delivery_address as unknown as Prisma.InputJsonValue },
      include: orderInclude,
    });
    await this.recordHistory(
      id,
      user,
      this.orderActorRole(order, user),
      order.status,
      order.payment_status,
      'Delivery address updated',
    );
    updated = await this.findOrder(id).catch(() => updated);
    this.emitOrderChanged(updated, `Delivery address updated for ${updated.order_number}`);
    return updated;
  }

  async cancel(id: string, user: AuthenticatedUser, reason?: string): Promise<OrderWithRelations> {
    const order = await this.findOrder(id);
    if (!isAdmin(user) && order.buyer_id !== user.id && order.marketplace.owner_id !== user.id) {
      throw new ForbiddenException('You do not have access to this order');
    }
    if (!CANCELLABLE_STATUSES.includes(order.status)) {
      throw new BadRequestException(`An order that is ${order.status} cannot be cancelled`);
    }
    return this.cancelOrder(order, user, reason ?? 'Order cancelled');
  }

  /** Re-broadcasts an order after a payment update. */
  broadcastOrder(order: OrderWithRelations, message?: string): void {
    this.emitOrderChanged(order, message ?? `Order ${order.order_number} was updated`);
  }

  async findOrder(id: string): Promise<OrderWithRelations> {
    const order = await this.db.findOne('order', { where: { id }, include: orderInclude });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  private async paginateOrders(
    where: Prisma.OrderWhereInput,
    query: ListOrdersQueryDto,
  ): Promise<PaginatedResult<OrderWithRelations>> {
    const [data, total] = await this.db.transaction<any[]>([
      this.db.findMany('order', {
        where,
        include: orderInclude,
        orderBy: { created_at: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.count('order', { where }),
    ]);
    return paginate(data, total, query.page, query.limit);
  }

  private async cancelOrder(
    order: OrderWithRelations,
    actor: AuthenticatedUser,
    reason: string,
  ): Promise<OrderWithRelations> {
    const productIds = order.items
      .map((item) => item.product_id)
      .filter((id): id is string => Boolean(id));

    const settings = await this.settings.list();
    const autoRefundEnabled = settings.refund_auto_enabled === 'true';
    const autoMaxGlobal = Number(settings.refund_auto_max_amount || 0);
    let sellerPerms: any = {};
    try {
      sellerPerms = JSON.parse(settings.refund_seller_permissions || '{}');
    } catch {}
    const ownerPerms =
      sellerPerms?.sellers?.[order.marketplace.owner_id] ?? sellerPerms?.default ?? {};
    const autoMax = ownerPerms.max_amount != null ? Number(ownerPerms.max_amount) : autoMaxGlobal;

    let { updated, autoRefunds } = await this.db.transaction(async (tx: any) => {
      // Lock + re-read inside the tx: a concurrent cancel/transition must not
      // double-restock or double-refund based on the caller's stale snapshot.
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "orders" WHERE id = ${order.id} FOR UPDATE`);
      }
      const freshStatus = (
        await tx.order.findUnique({ where: { id: order.id }, select: { status: true } })
      )?.status;
      if (!freshStatus || !CANCELLABLE_STATUSES.includes(freshStatus as OrderStatus)) {
        throw new BadRequestException(
          `An order that is ${freshStatus ?? 'missing'} cannot be cancelled`,
        );
      }
      for (const item of order.items) {
        if (!item.product_id) continue;
        await tx.product.update({
          where: { id: item.product_id },
          data: { stock_quantity: { increment: item.quantity }, version: { increment: 1 } },
        });
      }

      let paymentStatus = order.payment_status;
      const autoRefunds: Array<{ id: string; payment_id: string; amount: any; status: string }> =
        [];
      const disputeHold = (tx as any).dispute?.findFirst
        ? await (tx as any).dispute
            .findFirst({
              where: {
                order_id: order.id,
                status: {
                  in: [
                    'open',
                    'needs_evidence',
                    'under_review',
                    'recovery_pending',
                    'recovery_in_progress',
                  ],
                },
              },
              select: { id: true },
            })
            .catch(() => null)
        : null;
      const refundablePayments = await tx.payment.findMany({
        where: {
          order_id: order.id,
          status: { in: [PaymentStatus.paid, PaymentStatus.partially_refunded] },
        },
      });
      // Lock payment rows before aggregating remaining refundable amounts so
      // a concurrent manual refund (which locks the same rows) cannot race
      // this auto-refund calculation.
      for (const locked of refundablePayments) {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "payments" WHERE id = ${locked.id} FOR UPDATE`,
        );
      }
      for (const payment of refundablePayments) {
        if (payment.provider === 'cod' || disputeHold) continue;
        const counted = await tx.refund.aggregate({
          where: {
            payment_id: payment.id,
            status: {
              in: [
                RefundStatus.requested,
                RefundStatus.approved,
                RefundStatus.processing,
                RefundStatus.succeeded,
                RefundStatus.recorded,
              ],
            },
          },
          _sum: { amount: true },
        });
        const paymentAmount = Number(payment.amount);
        const orderTotal = Number(order.total || paymentAmount);
        const paymentShare = orderTotal > 0 ? Math.min(1, paymentAmount / orderTotal) : 1;
        const scaled = (
          field: 'delivery_fee' | 'tip_amount' | 'donation_amount' | 'handling_fee',
        ) => Math.max(0, Number(order[field] || 0)) * paymentShare;
        const nonRefundable =
          (settings.refund_shipping_refundable === 'false' ? scaled('delivery_fee') : 0) +
          (settings.refund_tip_refundable === 'true' ? 0 : scaled('tip_amount')) +
          (settings.refund_donations_refundable === 'true' ? 0 : scaled('donation_amount')) +
          (settings.refund_platform_fee_refundable === 'true' ? 0 : scaled('handling_fee'));
        const componentMax = Math.max(0, Math.min(paymentAmount, paymentAmount - nonRefundable));
        const remaining = componentMax - Number(counted._sum.amount ?? 0);
        if (remaining <= 0) continue;
        const eligibleAuto = autoRefundEnabled && (autoMax <= 0 || remaining <= autoMax);
        if (!eligibleAuto) continue;
        const isMock = payment.provider === 'mock';
        const refund = await tx.refund.create({
          data: {
            order_id: order.id,
            payment_id: payment.id,
            amount: remaining,
            currency: payment.currency,
            reason: `Auto-refund on cancellation: ${reason}`,
            status: isMock ? RefundStatus.succeeded : RefundStatus.requested,
            mode: 'manual_record',
            provider: payment.provider,
            requested_by_id: actor.id,
            processed_by_id: isMock ? actor.id : null,
            processed_at: isMock ? new Date() : null,
            metadata: { source: 'order_cancel', auto: true } as any,
          },
        });
        autoRefunds.push({
          id: refund.id,
          payment_id: payment.id,
          amount: remaining,
          status: refund.status,
        });
        const succeeded = await tx.refund.aggregate({
          where: {
            payment_id: payment.id,
            status: { in: [RefundStatus.succeeded, RefundStatus.recorded] },
          },
          _sum: { amount: true },
        });
        const succeededTotal = Number(succeeded._sum.amount ?? 0);
        const next =
          succeededTotal >= Number(payment.amount) - 0.0001
            ? PaymentStatus.refunded
            : succeededTotal > 0
              ? PaymentStatus.partially_refunded
              : payment.status;
        await tx.payment.update({ where: { id: payment.id }, data: { status: next } });
        paymentStatus = next;
      }

      const conditional = await tx.order.updateMany({
        where: { id: order.id, status: freshStatus },
        data: {
          status: 'cancelled',
          payment_status: paymentStatus,
          notes: reason ? `${order.notes ? `${order.notes}\n` : ''}${reason}` : order.notes,
        },
      });
      if (conditional.count === 0) {
        throw new ConflictException('Order status changed concurrently during cancellation');
      }
      const updated = await tx.order.findUnique({ where: { id: order.id }, include: orderInclude });
      if (!updated) throw new ConflictException('Order disappeared during cancellation');
      await tx.orderStatusHistory.create({
        data: {
          order_id: order.id,
          status: 'cancelled',
          payment_status: paymentStatus,
          actor_id: actor.id,
          actor_role: actor.id === order.buyer_id ? 'buyer' : isAdmin(actor) ? 'admin' : 'seller',
          actor_name: actor.name ?? null,
          note: reason,
        },
      });
      await this.outbox.enqueueOrderChanged(
        tx,
        updated,
        [order.buyer_id, order.marketplace.owner_id],
        [
          {
            user_id: order.buyer_id,
            payload: {
              type: 'order:update',
              order_id: order.id,
              status: 'cancelled',
              title: 'Order updated',
              body: `Order ${updated.order_number} was cancelled`,
            },
          },
          ...(actor.id === order.buyer_id
            ? [
                {
                  user_id: order.marketplace.owner_id,
                  payload: {
                    type: 'order:cancelled',
                    order_id: order.id,
                    title: 'Buyer cancelled an order',
                    body: `${updated.order_number}`,
                  },
                },
              ]
            : []),
        ],
      );
      return { updated, autoRefunds };
    });

    updated = await this.findOrder(updated.id).catch(() => updated);
    for (const r of autoRefunds) {
      await this.audit
        .log({
          actorId: actor.id,
          actorName: actor.name,
          actorType: 'system',
          source: 'order_cancel',
          action: 'refund.auto_create',
          entityType: 'refund',
          entityId: r.id,
          details: {
            order_id: updated.id,
            payment_id: r.payment_id,
            amount: r.amount,
            status: r.status,
          } as any,
        })
        .catch(() => undefined);
    }
    await this.outbox.processOnce();
    await this.broadcastStock(productIds);
    return updated;
  }

  /** Role label attributed to an actor for a given order (admin > buyer > seller). */
  private orderActorRole(order: { buyer_id: string }, user: AuthenticatedUser): string {
    if (isAdmin(user)) return 'admin';
    return user.id === order.buyer_id ? 'buyer' : 'seller';
  }

  /**
   * Appends an actor-attributed entry to the order's status-history trail.
   * Best-effort: never fails the originating operation.
   */
  async recordHistory(
    orderId: string,
    actor: { id: string; name?: string | null } | null,
    role: string,
    status: string,
    paymentStatus?: string | null,
    note?: string | null,
  ): Promise<void> {
    try {
      await this.db.create('orderStatusHistory', {
        data: {
          order_id: orderId,
          status,
          payment_status: paymentStatus ?? null,
          actor_id: actor?.id ?? null,
          actor_role: role,
          actor_name: actor?.name ?? null,
          note: note ?? null,
        },
      });
    } catch {}
  }

  private emitOrderChanged(order: OrderWithRelations, message: string): void {
    this.realtime.emitOrderUpdate(order.id, order, [order.buyer_id, order.marketplace.owner_id]);
    this.realtime.emitNotification(order.buyer_id, {
      type: 'order:update',
      order_id: order.id,
      status: order.status,
      title: 'Order updated',
      body: message,
    });
  }

  private async broadcastStock(productIds: string[]): Promise<void> {
    if (productIds.length === 0) return;
    const products = await this.db.findMany('product', {
      where: { id: { in: productIds } },
      select: { id: true, marketplace_id: true, stock_quantity: true },
    });
    for (const product of products) {
      this.realtime.emitProductStock(product.marketplace_id, {
        product_id: product.id,
        stock_quantity: product.stock_quantity,
      });
    }
  }

  private assertCanView(order: OrderWithRelations, user: AuthenticatedUser): void {
    if (!isAdmin(user) && order.buyer_id !== user.id && order.marketplace.owner_id !== user.id) {
      throw new ForbiddenException('You do not have access to this order');
    }
  }

  private assertCanSell(order: OrderWithRelations, user: AuthenticatedUser): void {
    if (!isAdmin(user) && order.marketplace.owner_id !== user.id) {
      throw new ForbiddenException('Only the seller can change this order');
    }
  }

  /**
   * Merged human order number, e.g. DHSPUSKS-20261213-A1B2C3-1:
   * [status][location][delivery][payment status][method][seller tag]
   * -YYYYMMDD-<6 hex derived from the date>-<per-seller yearly sequence>.
   * Letters: status N/C/R/S/D/X, location H/O/T, delivery S/F,
   * payment P/U/F/R, method C/U/Q/D/L/N/W/I. Seller tag is the marketplace
   * name initials (Sharma Kirana Store -> SKS). The number is regenerated
   * when the order becomes delivered or paid (see refreshOrderNumber), so
   * the status/payment letters always reflect the current state; the date,
   * hex and sequence segments never change.
   */
  private buildOrderNumber(
    fields: {
      status: string;
      payment_status: string;
      payment_mode: string;
      provider?: string | null;
      delivery_speed?: string | null;
      delivery_address?: any;
      marketplaceName: string;
      createdAt: Date;
    },
    sequence: number,
  ): string {
    const statusMap: Record<string, string> = {
      pending: 'N',
      confirmed: 'C',
      processing: 'R',
      shipped: 'S',
      out_for_delivery: 'O',
      delivered: 'D',
      cancelled: 'X',
    };
    const payMap: Record<string, string> = {
      paid: 'P',
      pending: 'U',
      failed: 'F',
      refunded: 'R',
      partially_refunded: 'R',
    };
    const methodMap: Record<string, string> = {
      card: 'C',
      upi: 'U',
      vendor_qr: 'Q',
      cod: 'D',
      pay_later: 'L',
      netbanking: 'N',
      wallet: 'W',
      razorpay: 'I',
      mock: 'I',
    };
    const method =
      (fields.provider ? methodMap[fields.provider] : undefined) ??
      (fields.payment_mode === 'external' ? 'Q' : 'I');
    const label =
      fields.delivery_address && typeof fields.delivery_address === 'object'
        ? String((fields.delivery_address as any).label ?? '')
        : '';
    const location = label === 'Office' ? 'O' : label === 'Other' ? 'T' : 'H';
    const delivery = fields.delivery_speed === 'fast' ? 'F' : 'S';
    const tag =
      fields.marketplaceName
        .trim()
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .toUpperCase() || 'S';

    const pad = (n: number) => String(n).padStart(2, '0');
    const datePart = `${fields.createdAt.getFullYear()}${pad(fields.createdAt.getMonth() + 1)}${pad(fields.createdAt.getDate())}`;
    let hash = 5381;
    for (const ch of datePart) hash = ((hash << 5) + hash + ch.charCodeAt(0)) >>> 0;
    const hex6 = hash.toString(16).toUpperCase().padStart(8, '0').slice(-6);

    const statusLetter = statusMap[fields.status] ?? 'N';
    const payLetter = payMap[fields.payment_status] ?? 'U';
    return `${statusLetter}${location}${delivery}${payLetter}${method}${tag}-${datePart}-${hex6}-${sequence}`;
  }

  private yearRange(date: Date) {
    return {
      gte: new Date(date.getFullYear(), 0, 1),
      lt: new Date(date.getFullYear() + 1, 0, 1),
    };
  }

  /** Recompute the merged number from the order's current state (same date/sequence). */
  async refreshOrderNumber(orderId: string): Promise<OrderWithRelations> {
    const order = await this.findOrder(orderId);
    const payments = await this.db.findMany('payment', {
      where: { order_id: order.id },
      orderBy: { created_at: 'desc' },
    });
    const provider =
      payments.find((p: any) => p.status === 'paid')?.provider ?? payments[0]?.provider ?? null;
    const createdAt = new Date(order.created_at);
    const seq = await this.db.count('order', {
      where: {
        marketplace_id: order.marketplace_id,
        created_at: { ...this.yearRange(createdAt), lte: createdAt },
      },
    });
    const next = this.buildOrderNumber(
      {
        status: order.status,
        payment_status: order.payment_status,
        payment_mode: order.payment_mode,
        provider,
        delivery_speed: order.delivery_speed,
        delivery_address: order.delivery_address,
        marketplaceName: order.marketplace?.name ?? '',
        createdAt,
      },
      Math.max(1, seq),
    );
    if (next === order.order_number) return order;
    try {
      return await this.db.updateOne('order', {
        where: { id: order.id },
        data: { order_number: next },
        include: orderInclude,
      });
    } catch {
      return order;
    }
  }
}
