import { BadRequestException, Injectable } from '@nestjs/common';
import { PaymentProvider } from '@prisma/client';
import { LocalPaymentGateway } from './local-payment.gateway';
import { PayLaterPaymentGateway } from './pay-later.gateway';
import type { PayLaterEligibility, PaymentGatewayAdapter } from './payment-gateway.types';
import { RazorpayPaymentGateway } from './razorpay-payment.gateway';
import { PayuPaymentGateway } from './payu-payment.gateway';

/** Provider registry. Add a gateway here (and its enum value) to register it. */
@Injectable()
export class PaymentGatewayService {
  private readonly byProvider = new Map<PaymentProvider, PaymentGatewayAdapter>();
  private readonly byWebhookSlug = new Map<string, PaymentGatewayAdapter>();

  constructor(
    private readonly local: LocalPaymentGateway,
    private readonly payLater: PayLaterPaymentGateway,
    private readonly razorpay: RazorpayPaymentGateway,
    private readonly payu: PayuPaymentGateway,
  ) {
    this.register(this.local);
    this.register(this.payLater);
    this.register(this.razorpay);
    this.register(this.payu);
  }

  find(provider: PaymentProvider): PaymentGatewayAdapter | undefined {
    return this.byProvider.get(provider);
  }

  get(provider: PaymentProvider): PaymentGatewayAdapter {
    const adapter = this.find(provider);
    if (!adapter) throw new BadRequestException('Unsupported payment provider');

    // Razorpay registers behind the in-app rails. If credentials are absent,
    // those rails keep their original local behavior instead of failing.
    if (
      adapter === this.razorpay &&
      !this.razorpay.isConfigured() &&
      (this.local.providers as readonly PaymentProvider[]).includes(provider)
    ) {
      return this.local;
    }
    return adapter;
  }

  webhook(slug: string): PaymentGatewayAdapter {
    const adapter = this.byWebhookSlug.get(slug);
    if (!adapter || !adapter.normalizeWebhook) {
      throw new BadRequestException('Unsupported payment webhook provider');
    }
    return adapter;
  }

  async payLaterEligibility(buyerId: string): Promise<PayLaterEligibility> {
    if (!this.payLater.eligibility) {
      throw new BadRequestException('Pay later is not available');
    }
    return this.payLater.eligibility(buyerId);
  }

  private register(adapter: PaymentGatewayAdapter): void {
    for (const provider of adapter.providers) {
      this.byProvider.set(provider, adapter);
    }
    if (adapter.webhookSlug && adapter.normalizeWebhook) {
      this.byWebhookSlug.set(adapter.webhookSlug, adapter);
    }
  }
}
