import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentProvider, PaymentStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { isAdmin } from '../../common/types/authenticated-user';
import { OrdersService } from '../../orders/orders.service';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  PayLaterEligibility,
  PaymentGatewayAdapter,
  PaymentIntentContext,
  PaymentIntentOutcome,
} from './payment-gateway.types';

/** Local credit rail. Kept as an adapter so intent creation stays uniform. */
@Injectable()
export class PayLaterPaymentGateway implements PaymentGatewayAdapter {
  readonly providers = [PaymentProvider.pay_later] as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly config: ConfigService,
  ) {}

  /** Monthly pay-later quota for the signed-in shopper. */
  async eligibility(buyerId: string): Promise<PayLaterEligibility> {
    const limit = this.config.getOrThrow<number>('payments.payLaterMonthlyLimit');
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const resetsAt = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    const used = await this.prisma.order.count({
      where: {
        buyer_id: buyerId,
        pay_later_due_at: { not: null },
        status: { not: 'cancelled' },
        created_at: { gte: start, lt: resetsAt },
      },
    });

    return {
      limit,
      used,
      remaining: Math.max(0, limit - used),
      resets_at: resetsAt.toISOString(),
    };
  }

  async createIntent(context: PaymentIntentContext): Promise<PaymentIntentOutcome> {
    const { order, user } = context;
    if (order.buyer_id !== user.id && !isAdmin(user)) {
      throw new ForbiddenException('Only the buyer can choose pay later');
    }
    if (order.pay_later_due_at) {
      throw new ConflictException('Pay later is already scheduled for this order');
    }

    const eligibility = await this.eligibility(order.buyer_id);
    if (eligibility.remaining <= 0) {
      throw new BadRequestException(
        `You have used all ${eligibility.limit} pay-later credits this month. They reset on ${eligibility.resets_at.slice(0, 10)}.`,
      );
    }

    const now = new Date();
    const dueAt = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const reference = `PAYLATER-${randomUUID()}`;

    const payment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          order_id: order.id,
          provider: PaymentProvider.pay_later,
          reference,
          amount: order.total,
          currency: order.currency,
          status: PaymentStatus.pending,
        },
      });

      await tx.order.update({
        where: { id: order.id },
        data: {
          payment_reference: reference,
          pay_later_due_at: dueAt,
          status: order.status === 'pending' ? 'confirmed' : order.status,
        },
      });

      return created;
    });

    const refreshed = await this.orders.findOrder(order.id);
    this.orders.broadcastOrder(
      refreshed,
      `Order ${refreshed.order_number} confirmed with pay later`,
    );

    return {
      payment,
      reference,
      amount: Number(order.total),
      currency: order.currency,
      extra: {
        due_at: dueAt.toISOString(),
        credits_left: eligibility.remaining - 1,
      },
    };
  }
}
