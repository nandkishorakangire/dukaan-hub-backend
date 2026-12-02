import { BadRequestException, Injectable } from '@nestjs/common';
import { PaymentProvider, PaymentStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { OrderWithRelations } from '../../orders/order.include';
import type {
  PaymentGatewayAdapter,
  PaymentIntentContext,
  PaymentIntentOutcome,
  RefundExecutionContext,
  RefundExecutionResult,
} from './payment-gateway.types';

/** Default in-app rails: no external gateway call is made. */
@Injectable()
export class LocalPaymentGateway implements PaymentGatewayAdapter {
  readonly providers = [
    PaymentProvider.mock,
    PaymentProvider.upi,
    PaymentProvider.card,
    PaymentProvider.netbanking,
    PaymentProvider.wallet,
    PaymentProvider.cod,
  ] as const;

  constructor(private readonly prisma: PrismaService) {}

  async createIntent(context: PaymentIntentContext): Promise<PaymentIntentOutcome> {
    const { order, provider, savedMethod } = context;
    const reference = `PAY-${randomUUID()}`;
    const payment = await this.prisma.payment.create({
      data: {
        order_id: order.id,
        provider,
        reference,
        amount: order.total,
        currency: order.currency,
        status: PaymentStatus.pending,
        saved_method_id: savedMethod?.id ?? null,
      },
    });

    return {
      payment,
      reference,
      amount: Number(order.total),
      currency: order.currency,
      upi_uri:
        provider === PaymentProvider.upi
          ? this.buildUpiUri(order, order.marketplace.upi_id ?? 'dukaanhub@upi')
          : undefined,
    };
  }

  async executeRefund(context: RefundExecutionContext): Promise<RefundExecutionResult> {
    const provider = context.payment.provider;
    if (provider === PaymentProvider.cod) {
      throw new BadRequestException('COD refunds cannot be processed through gateway; use manual refund workflow');
    }
    if (provider === PaymentProvider.mock) {
      return {
        providerRefundId: `MOCK-RFND-${randomUUID()}`,
        status: 'succeeded',
        payloadPatch: { simulated: true, refunded_at: new Date().toISOString() },
      };
    }
    // Other in-app rails without external gateway: manual workflow.
    throw new BadRequestException('This payment provider requires manual refund workflow');
  }

  private buildUpiUri(order: OrderWithRelations, payee: string): string {
    const params = new URLSearchParams({
      pa: payee,
      pn: order.marketplace.name,
      am: Number(order.total).toFixed(2),
      cu: order.currency,
      tn: `Order ${order.order_number}`,
    });
    return `upi://pay?${params.toString()}`;
  }
}
