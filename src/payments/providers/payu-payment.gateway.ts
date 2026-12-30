import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentProvider, PaymentStatus, Prisma, type Payment } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { DbService } from '../../db/db.service';
import type {
  ConfirmVerification,
  NormalizedPaymentWebhook,
  PaymentConfirmContext,
  PaymentGatewayAdapter,
  PaymentIntentContext,
  PaymentIntentOutcome,
} from './payment-gateway.types';

/**
 * PayU (India) hosted-form gateway. PayU is an explicit provider (not
 * behind the local UPI/card rails like Razorpay): the client POSTs the
 * returned params to PayU's hosted page, and PayU posts the signed
 * response back to our webhook (surl/furl) — never trust client redirects.
 * Refunds are intentionally manual-record only (no executeRefund) until
 * the merchant refund API is enabled on the PayU account.
 */
@Injectable()
export class PayuPaymentGateway implements PaymentGatewayAdapter {
  readonly providers = [PaymentProvider.payu] as const;
  readonly webhookSlug = 'payu';

  constructor(
    private readonly db: DbService,
    private readonly config: ConfigService,
  ) {}

  isConfigured(): boolean {
    return Boolean(
      this.config.get<string>('payments.payuMerchantKey') &&
      this.config.get<string>('payments.payuMerchantSalt'),
    );
  }

  async createIntent(context: PaymentIntentContext): Promise<PaymentIntentOutcome> {
    const { key, salt } = this.credentials();
    const { order } = context;
    const base = this.config.get<string>('payments.publicBaseUrl') ?? '';
    const txnid = `DH${randomBytes(9).toString('hex')}`.slice(0, 25);
    const amount = Number(order.total).toFixed(2);
    const productinfo = 'DukaanHub order';
    const firstname =
      (context.user?.name ?? 'DukaanHub customer').toString().slice(0, 60) || 'Customer';
    const email = (context.user?.email ?? 'customer@example.com').toString();
    const hash = this.requestHash({ key, txnid, amount, productinfo, firstname, email, salt });

    const payment = await this.db.create('payment', {
      data: {
        order_id: order.id,
        provider: PaymentProvider.payu,
        reference: txnid,
        amount: order.total,
        currency: order.currency,
        status: PaymentStatus.pending,
        saved_method_id: context.savedMethod?.id ?? null,
        payload: {
          gateway: 'payu',
          payu_txnid: txnid,
          amount,
          currency: order.currency,
          created_at: new Date().toISOString(),
        } satisfies Prisma.InputJsonObject,
      },
    });

    const actionUrl =
      this.config.get<string>('payments.payuPaymentUrl') || 'https://secure.payu.in/_payment';
    const callback = base ? `${base}/webhooks/v1/payments/payu` : '';
    return {
      payment,
      reference: txnid,
      amount: Number(order.total),
      currency: order.currency,
      extra: {
        payu: {
          action_url: actionUrl,
          params: {
            key,
            txnid,
            amount,
            productinfo,
            firstname,
            email,
            phone: '',
            surl: callback,
            furl: callback,
            curl: callback,
            hash,
            service_provider: '',
          },
        },
      },
    };
  }

  async verifyConfirm(context: PaymentConfirmContext): Promise<ConfirmVerification | void> {
    const gateway = this.payloadString(context.payment.payload, 'gateway');
    if (gateway !== 'payu') return;
    const dto: any = context.dto;
    if (!dto.payu_txnid || !dto.payu_status || !dto.payu_hash) {
      throw new BadRequestException('Missing PayU payment confirmation details');
    }
    const { key, salt } = this.credentials();
    const expected = this.responseHash({
      key,
      salt,
      status: dto.payu_status,
      txnid: dto.payu_txnid,
      amount: dto.payu_amount ?? Number(context.payment.amount).toFixed(2),
      productinfo: dto.payu_productinfo ?? 'DukaanHub order',
      firstname: dto.payu_firstname ?? context.user?.name ?? '',
      email: dto.payu_email ?? context.user?.email ?? '',
    });
    if (expected !== dto.payu_hash) {
      throw new BadRequestException('Invalid PayU payment signature');
    }
    if (String(dto.payu_status).toLowerCase() !== 'success') {
      throw new BadRequestException('PayU payment was not successful');
    }
    return {
      payloadPatch: {
        payu_txnid: dto.payu_txnid,
        payu_mihpayid: dto.payu_mihpayid ?? null,
        payu_status: dto.payu_status,
        payu_signature_verified_at: new Date().toISOString(),
      },
    };
  }

  async normalizeWebhook(
    context: import('./payment-gateway.types').PaymentWebhookContext,
  ): Promise<NormalizedPaymentWebhook | null> {
    const params = new URLSearchParams(context.rawBody.toString('utf8'));
    const txnid = params.get('txnid') ?? '';
    const status = params.get('status') ?? '';
    const hash = params.get('hash') ?? '';
    if (!txnid || !hash) {
      throw new BadRequestException('Invalid PayU webhook payload');
    }
    const { key, salt } = this.credentials();
    const expected = this.responseHash({
      key,
      salt,
      status,
      txnid,
      amount: params.get('amount') ?? '',
      productinfo: params.get('productinfo') ?? '',
      firstname: params.get('firstname') ?? '',
      email: params.get('email') ?? '',
    });
    if (expected !== hash) {
      throw new BadRequestException('Invalid PayU webhook signature');
    }
    const normalized =
      status.toLowerCase() === 'success' ? PaymentStatus.paid : PaymentStatus.failed;
    return {
      status: normalized,
      event: `payu.${status.toLowerCase() || 'unknown'}`,
      eventId: params.get('mihpayid') ?? `${txnid}-${status}`,
      reference: txnid,
      payloadPatch: {
        payu_txnid: txnid,
        payu_mihpayid: params.get('mihpayid') ?? null,
        payu_status: status,
        payu_webhook_at: new Date().toISOString(),
      },
    };
  }

  async findWebhookPayment(event: NormalizedPaymentWebhook): Promise<Payment | null> {
    if (!event.reference) return null;
    return this.db.findFirst('payment', {
      where: {
        provider: PaymentProvider.payu,
        OR: [
          { reference: event.reference },
          { payload: { path: ['payu_txnid'], equals: event.reference } },
        ],
      },
    });
  }

  private credentials() {
    const payuMerchantKey = this.config.getOrThrow<string>('payments.payuMerchantKey');
    const payuMerchantSalt = this.config.getOrThrow<string>('payments.payuMerchantSalt');
    if (!payuMerchantKey || !payuMerchantSalt) {
      throw new ServiceUnavailableException('PayU payments are not configured');
    }
    return { key: payuMerchantKey, salt: payuMerchantSalt };
  }

  private requestHash(p: {
    key: string;
    txnid: string;
    amount: string;
    productinfo: string;
    firstname: string;
    email: string;
    salt: string;
  }) {
    // key|txnid|amount|productinfo|firstname|email|udf1|...|udf10|salt (udfs empty)
    const parts = [
      p.key,
      p.txnid,
      p.amount,
      p.productinfo,
      p.firstname,
      p.email,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      p.salt,
    ];
    return createHash('sha512').update(parts.join('|')).digest('hex');
  }

  private responseHash(p: {
    salt: string;
    key?: string;
    status: string;
    txnid: string;
    amount: string;
    productinfo: string;
    firstname: string;
    email: string;
  }) {
    // salt|status|udf10|...|udf1|email|firstname|productinfo|amount|txnid|key
    const fields = [
      p.salt,
      p.status,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      p.email,
      p.firstname,
      p.productinfo,
      p.amount,
      p.txnid,
      p.key ?? '',
    ];
    return createHash('sha512').update(fields.join('|')).digest('hex');
  }

  private payloadString(
    payload: Prisma.JsonValue | null | undefined,
    key: string,
  ): string | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
    const value = (payload as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : undefined;
  }
}
