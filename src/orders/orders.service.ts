import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeliverySpeed, OrderStatus, PaymentMode, PaymentStatus, Prisma, RefundStatus } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { paginate, PaginatedResult } from '../common/dto/pagination.dto';
import { AuthenticatedUser, isAdmin } from '../common/types/authenticated-user';
import { MarketplacesService } from '../marketplaces/marketplaces.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { AuditService } from '../audit/audit.service';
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
    private readonly prisma: PrismaService,
    private readonly marketplaces: MarketplacesService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async create(buyer: AuthenticatedUser, dto: CreateOrderDto): Promise<OrderWithRelations> {
    const marketplace = await this.prisma.marketplace.findUnique({
      where: { id: dto.marketplace_id },
      select: {
        id: true,
        name: true,
        owner_id: true,
        accepts_internal_payments: true,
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

    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds }, marketplace_id: marketplace.id, is_active: true },
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    if (products.length !== productIds.length) {
      throw new BadRequestException('One or more products are unavailable');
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
      const coupon = await this.prisma.coupon.findUnique({ where: { code: dto.coupon_code } });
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

    const order = await this.prisma.$transaction(async (tx) => {
      for (const line of lines) {
        const updated = await tx.product.updateMany({
          where: { id: line.product_id, stock_quantity: { gte: line.quantity } },
          data: { stock_quantity: { decrement: line.quantity } },
        });
        if (updated.count === 0) {
          throw new ConflictException(`Insufficient stock for ${line.name}`);
        }
      }

      return tx.order.create({
        data: {
          order_number: this.generateOrderNumber(),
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
          delivery_speed: dto.delivery_speed ?? DeliverySpeed.standard,
          gstin: dto.gstin,
          gift_packaging: dto.gift_packaging ?? false,
          payment_mode: dto.payment_mode,
          payment_status: 'pending',
          status: 'pending',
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
    });

    this.realtime.emitOrderUpdate(order.id, order, [order.buyer_id, marketplace.owner_id]);
    this.realtime.emitNotification(marketplace.owner_id, {
      type: 'order:new',
      order_id: order.id,
      title: 'New order received',
      body: `${order.order_number} · ₹${order.total}`,
    });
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
    const marketplaces = await this.prisma.marketplace.findMany({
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

    const data: Prisma.OrderUpdateInput = { status };

    const updated = await this.prisma.order.update({
      where: { id },
      data,
      include: orderInclude,
    });

    this.emitOrderChanged(updated, `Order ${updated.order_number} is now ${status}`);
    return updated;
  }

  /** Mark orders as seen by the seller (for notification badge sync across devices). */
  async markSeen(user: AuthenticatedUser, orderIds: string[]): Promise<void> {
    if (!orderIds.length) return;

    const orders = await this.prisma.order.findMany({
      where: { id: { in: orderIds } },
      include: { marketplace: { select: { owner_id: true } } },
    });

    const ownedOrderIds = orders
      .filter((o) => isAdmin(user) || o.marketplace.owner_id === user.id)
      .map((o) => o.id);

    if (!ownedOrderIds.length) return;

    await this.prisma.order.updateMany({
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
    if (order.status === OrderStatus.shipped || order.status === OrderStatus.delivered) {
      throw new BadRequestException('This order has already shipped');
    }
    if (order.status === OrderStatus.cancelled) {
      throw new BadRequestException('This order was cancelled');
    }

    const updated = await this.prisma.order.update({
      where: { id },
      data: { delivery_address: dto.delivery_address as unknown as Prisma.InputJsonValue },
      include: orderInclude,
    });
    this.emitOrderChanged(
      updated,
      `Delivery address updated for ${updated.order_number}`,
    );
    return updated;
  }

  async cancel(
    id: string,
    user: AuthenticatedUser,
    reason?: string,
  ): Promise<OrderWithRelations> {    const order = await this.findOrder(id);
    if (
      !isAdmin(user) &&
      order.buyer_id !== user.id &&
      order.marketplace.owner_id !== user.id
    ) {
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
    const order = await this.prisma.order.findUnique({ where: { id }, include: orderInclude });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  private async paginateOrders(
    where: Prisma.OrderWhereInput,
    query: ListOrdersQueryDto,
  ): Promise<PaginatedResult<OrderWithRelations>> {
    const [data, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        include: orderInclude,
        orderBy: { created_at: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.order.count({ where }),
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
    try { sellerPerms = JSON.parse(settings.refund_seller_permissions || '{}'); } catch {}
    const ownerPerms = (sellerPerms?.sellers?.[order.marketplace.owner_id]) ?? sellerPerms?.default ?? {};
    const autoMax = ownerPerms.max_amount != null ? Number(ownerPerms.max_amount) : autoMaxGlobal;

    const { updated, autoRefunds } = await this.prisma.$transaction(async (tx) => {
      for (const item of order.items) {
        if (!item.product_id) continue;
        await tx.product.update({
          where: { id: item.product_id },
          data: { stock_quantity: { increment: item.quantity } },
        });
      }

      let paymentStatus = order.payment_status;
      const autoRefunds: Array<{ id: string; payment_id: string; amount: any; status: string }> = [];
      const disputeHold = (tx as any).dispute?.findFirst
        ? await (tx as any).dispute.findFirst({
            where: { order_id: order.id, status: { in: ['open', 'needs_evidence', 'under_review', 'recovery_pending', 'recovery_in_progress'] } },
            select: { id: true },
          }).catch(() => null)
        : null;
      const refundablePayments = await tx.payment.findMany({
        where: { order_id: order.id, status: { in: [PaymentStatus.paid, PaymentStatus.partially_refunded] } },
      });
      for (const payment of refundablePayments) {
        if (payment.provider === 'cod' || disputeHold) continue;
        const counted = await tx.refund.aggregate({
          where: { payment_id: payment.id, status: { in: [RefundStatus.requested, RefundStatus.approved, RefundStatus.processing, RefundStatus.succeeded, RefundStatus.recorded] } },
          _sum: { amount: true },
        });
        const paymentAmount = Number(payment.amount);
        const orderTotal = Number(order.total || paymentAmount);
        const paymentShare = orderTotal > 0 ? Math.min(1, paymentAmount / orderTotal) : 1;
        const scaled = (field: 'delivery_fee' | 'tip_amount' | 'donation_amount' | 'handling_fee') => Math.max(0, Number(order[field] || 0)) * paymentShare;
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
        autoRefunds.push({ id: refund.id, payment_id: payment.id, amount: remaining, status: refund.status });
        const succeeded = await tx.refund.aggregate({
          where: { payment_id: payment.id, status: { in: [RefundStatus.succeeded, RefundStatus.recorded] } },
          _sum: { amount: true },
        });
        const succeededTotal = Number(succeeded._sum.amount ?? 0);
        const next = succeededTotal >= Number(payment.amount) - 0.0001 ? PaymentStatus.refunded : succeededTotal > 0 ? PaymentStatus.partially_refunded : payment.status;
        await tx.payment.update({ where: { id: payment.id }, data: { status: next } });
        paymentStatus = next;
      }

      const updated = await tx.order.update({
        where: { id: order.id },
        data: {
          status: 'cancelled',
          payment_status: paymentStatus,
          notes: reason ? `${order.notes ? `${order.notes}\n` : ''}${reason}` : order.notes,
        },
        include: orderInclude,
      });
      return { updated, autoRefunds };
    });

    for (const r of autoRefunds) {
      await this.audit.log({ actorId: actor.id, actorName: actor.name, actorType: 'system', source: 'order_cancel', action: 'refund.auto_create', entityType: 'refund', entityId: r.id, details: { order_id: updated.id, payment_id: r.payment_id, amount: r.amount, status: r.status } as any }).catch(() => undefined);
    }
    this.emitOrderChanged(updated, `Order ${updated.order_number} was cancelled`);
    if (actor.id === updated.buyer_id) {
      this.realtime.emitNotification(updated.marketplace.owner_id, {
        type: 'order:cancelled',
        order_id: updated.id,
        title: 'Buyer cancelled an order',
        body: `${updated.order_number}`,
      });
    }
    await this.broadcastStock(productIds);
    return updated;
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
    const products = await this.prisma.product.findMany({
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
    if (
      !isAdmin(user) &&
      order.buyer_id !== user.id &&
      order.marketplace.owner_id !== user.id
    ) {
      throw new ForbiddenException('You do not have access to this order');
    }
  }

  private assertCanSell(order: OrderWithRelations, user: AuthenticatedUser): void {
    if (!isAdmin(user) && order.marketplace.owner_id !== user.id) {
      throw new ForbiddenException('Only the seller can change this order');
    }
  }

  private generateOrderNumber(): string {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `DH-${date}-${randomBytes(3).toString('hex').toUpperCase()}`;
  }
}
