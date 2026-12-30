import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentProvider, PaymentStatus, Prisma, type Payment } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { DbService } from '../../db/db.service';
import type {
  ConfirmVerification,
  NormalizedPaymentWebhook,
  PaymentConfirmContext,
  PaymentGatewayAdapter,
  PaymentIntentContext,
  PaymentIntentOutcome,
  PaymentWebhookContext,
} from './payment-gateway.types';
import { RAZORPAY_PROVIDERS } from './razorpay-providers';
import { verifyHmacSha256 } from './signature';

const RAZORPAY_ORDERS_URL = 'https://api.razorpay.com/v1/orders';
const RAZORPAY_TIMEOUT_MS = 15_000;

type RazorpayOrderResponse = {
  id?: string;
  amount?: number;
  currency?: string;
};

type CreatedRazorpayOrder = RazorpayOrderResponse & { id: string };

type RazorpayEntity = {
  id?: string;
  order_id?: string;
  payment_id?: string;
  status?: string;
  amount?: number;
  currency?: string;
  reason?: string;
  respond_by?: number;
  created_at?: number;
  updated_at?: number;
  fee?: number;
  tax?: number;
  notes?: Record<string, unknown>;
};

type RazorpayWebhookPayload = {
  event?: string;
  payload?: {
    payment?: { entity?: RazorpayEntity };
    order?: { entity?: RazorpayEntity };
    refund?: { entity?: RazorpayEntity };
    dispute?: { entity?: RazorpayEntity };
    chargeback?: { entity?: RazorpayEntity };
  };
};

/**
 * External gateway adapter. Razorpay is a processor behind DukaanHub's own
 * rails, so it registers for in-app methods without appearing in the UI.
 * All Razorpay secrets stay on the server.
 */
@Injectable()
export class RazorpayPaymentGateway implements PaymentGatewayAdapter {
  readonly providers = RAZORPAY_PROVIDERS;
  readonly webhookSlug = 'razorpay';

  constructor(
    private readonly db: DbService,
    private readonly config: ConfigService,
  ) {}

  /** Availability check only; never returns secret values. */
  isConfigured(): boolean {
    return Boolean(
      this.config.get<string>('payments.razorpayKeyId') &&
      this.config.get<string>('payments.razorpayKeySecret'),
    );
  }

  async createIntent(context: PaymentIntentContext): Promise<PaymentIntentOutcome> {
    const { keyId, keySecret } = this.credentials();
    const { order } = context;
    const amountPaise = Math.round(Number(order.total) * 100);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException('Invalid payment amount');
    }

    const reference = `PAY-${randomUUID()}`;
    const razorpayOrder = await this.createRazorpayOrder({
      keyId,
      keySecret,
      amount: amountPaise,
      currency: order.currency,
      receipt: reference,
      notes: {
        reference,
        order_id: order.id,
        order_number: order.order_number,
      },
    });

    const payment = await this.db.create('payment', {
      data: {
        order_id: order.id,
        // Keep the customer-facing rail on the payment. Razorpay is recorded
        // as the processor in payload.gateway, never as a payment method.
        provider: context.provider,
        reference,
        amount: order.total,
        currency: order.currency,
        status: PaymentStatus.pending,
        saved_method_id: context.savedMethod?.id ?? null,
        payload: {
          provider: context.provider,
          selected_provider: context.provider,
          saved_method_id: context.savedMethod?.id ?? null,
          gateway: 'razorpay',
          reference,
          razorpay_order_id: razorpayOrder.id,
          amount_paise: amountPaise,
          currency: order.currency,
          created_at: new Date().toISOString(),
        } satisfies Prisma.InputJsonObject,
      },
    });

    return {
      payment,
      reference,
      amount: Number(order.total),
      currency: order.currency,
      razorpay: {
        key_id: keyId,
        order_id: razorpayOrder.id,
        amount: amountPaise,
        currency: order.currency,
      },
    };
  }

  async verifyConfirm(context: PaymentConfirmContext): Promise<ConfirmVerification | void> {
    // The payment keeps the customer-facing rail (upi/card/netbanking/wallet);
    // the payload identifies which processor created the attempt. Attempts made
    // before that marker existed are still identified by the legacy provider.
    const gateway = this.payloadString(context.payment.payload, 'gateway');
    const isRazorpayAttempt =
      gateway === 'razorpay' || (!gateway && context.payment.provider === PaymentProvider.razorpay);
    if (!isRazorpayAttempt) return;

    const paymentId = context.dto.razorpay_payment_id;
    const orderId = context.dto.razorpay_order_id;
    const signature = context.dto.razorpay_signature;
    if (!paymentId || !orderId || !signature) {
      throw new BadRequestException('Missing Razorpay payment confirmation details');
    }

    const expectedOrderId = this.payloadString(context.payment.payload, 'razorpay_order_id');
    if (!expectedOrderId || expectedOrderId !== orderId) {
      throw new BadRequestException('Razorpay order does not match this payment');
    }

    const { keySecret } = this.credentials();
    verifyHmacSha256(Buffer.from(`${orderId}|${paymentId}`), signature, keySecret, {
      missing: 'Missing Razorpay payment signature',
      invalid: 'Invalid Razorpay payment signature',
    });

    return {
      payloadPatch: {
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature_verified_at: new Date().toISOString(),
      },
    };
  }

  async normalizeWebhook(context: PaymentWebhookContext): Promise<NormalizedPaymentWebhook | null> {
    const secret = this.webhookSecret();
    verifyHmacSha256(context.rawBody, context.signature, secret, {
      missing: 'Missing Razorpay webhook signature',
      invalid: 'Invalid Razorpay webhook signature',
    });

    let body: RazorpayWebhookPayload;
    try {
      body = JSON.parse(context.rawBody.toString('utf8')) as RazorpayWebhookPayload;
    } catch {
      throw new BadRequestException('Invalid Razorpay webhook payload');
    }

    const event = typeof body.event === 'string' ? body.event : '';
    const hdrEventId = context.headers?.['x-razorpay-event-id'];
    const eventId =
      typeof hdrEventId === 'string'
        ? hdrEventId
        : Array.isArray(hdrEventId)
          ? hdrEventId[0]
          : undefined;
    const status = this.statusForEvent(event);
    const paymentEntity = body.payload?.payment?.entity;
    const orderEntity = body.payload?.order?.entity;
    const refundEntity = body.payload?.refund?.entity;
    const disputeEntity = body.payload?.dispute?.entity ?? body.payload?.chargeback?.entity;
    const reference = paymentEntity?.notes?.reference ?? orderEntity?.notes?.reference;

    const payloadPatch: Record<string, unknown> = {
      razorpay_event: event,
      razorpay_webhook_at: new Date().toISOString(),
    };
    this.assignIfString(
      payloadPatch,
      'razorpay_order_id',
      paymentEntity?.order_id ?? orderEntity?.id,
    );
    this.assignIfString(
      payloadPatch,
      'razorpay_payment_id',
      paymentEntity?.id ?? refundEntity?.payment_id ?? disputeEntity?.payment_id,
    );
    // Razorpay reports gateway fee/tax on the payment entity (amounts in paise).
    if (typeof paymentEntity?.fee === 'number' && Number.isFinite(paymentEntity.fee)) {
      payloadPatch.razorpay_fee_paise = paymentEntity.fee;
    }
    if (typeof paymentEntity?.tax === 'number' && Number.isFinite(paymentEntity.tax)) {
      payloadPatch.razorpay_tax_paise = paymentEntity.tax;
    }

    const refundInfo = event.startsWith('refund.')
      ? {
          providerRefundId: typeof refundEntity?.id === 'string' ? refundEntity.id : undefined,
          providerPaymentId:
            typeof refundEntity?.payment_id === 'string' ? refundEntity.payment_id : undefined,
          status: (event === 'refund.processed'
            ? 'processed'
            : event === 'refund.failed'
              ? 'failed'
              : event === 'refund.created'
                ? 'pending'
                : 'other') as 'processed' | 'failed' | 'pending' | 'other',
        }
      : undefined;

    const disputeInfo = this.isDisputeEvent(event)
      ? {
          providerDisputeId: typeof disputeEntity?.id === 'string' ? disputeEntity.id : undefined,
          providerPaymentId:
            typeof disputeEntity?.payment_id === 'string' ? disputeEntity.payment_id : undefined,
          status: this.disputeStatusForEvent(event, disputeEntity?.status),
          amount:
            typeof disputeEntity?.amount === 'number' ? disputeEntity.amount / 100 : undefined,
          currency:
            typeof disputeEntity?.currency === 'string' ? disputeEntity.currency : undefined,
          reason: typeof disputeEntity?.reason === 'string' ? disputeEntity.reason : undefined,
          evidenceDueAt:
            typeof disputeEntity?.respond_by === 'number'
              ? new Date(disputeEntity.respond_by * 1000).toISOString()
              : undefined,
          metadata: { provider_event: event, provider_entity: disputeEntity ?? null } as Record<
            string,
            unknown
          >,
        }
      : undefined;

    if (!status && !refundInfo && !disputeInfo) return { status: null, event };

    return {
      status: refundInfo || disputeInfo ? null : status,
      event,
      eventId,
      reference: typeof reference === 'string' ? reference : undefined,
      payloadPatch,
      refund: refundInfo,
      dispute: disputeInfo,
    };
  }

  async findWebhookPayment(event: NormalizedPaymentWebhook): Promise<Payment | null> {
    const clauses: Prisma.PaymentWhereInput[] = [];
    if (event.reference) clauses.push({ reference: event.reference });

    const orderId = this.patchString(event.payloadPatch, 'razorpay_order_id');
    const paymentId = this.patchString(event.payloadPatch, 'razorpay_payment_id');
    if (orderId) {
      clauses.push({ payload: { path: ['razorpay_order_id'], equals: orderId } });
    }
    if (paymentId) {
      clauses.push({ payload: { path: ['razorpay_payment_id'], equals: paymentId } });
    }
    if (!clauses.length) return null;

    return this.db.findFirst('payment', {
      where: {
        provider: { in: [...this.providers] },
        payload: { path: ['gateway'], equals: 'razorpay' },
        OR: clauses,
      },
    });
  }

  async executeRefund(
    context: import('./payment-gateway.types').RefundExecutionContext,
  ): Promise<import('./payment-gateway.types').RefundExecutionResult> {
    const { keyId, keySecret } = this.credentials();
    const razorpayPaymentId = this.payloadString(context.payment.payload, 'razorpay_payment_id');
    if (!razorpayPaymentId) {
      throw new BadRequestException('Missing Razorpay payment ID for refund');
    }
    const amountPaise = Math.round(Number(context.refund.amount) * 100);
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw new BadRequestException('Invalid refund amount');
    }

    const authorization = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

    // Recovery: if a previous attempt crashed after Razorpay created the
    // refund but before we persisted provider_refund_id, find it by our
    // refund_id note instead of creating a second refund.
    try {
      const existingRes = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}/refunds`,
        {
          method: 'GET',
          headers: { Authorization: `Basic ${authorization}` },
          signal: AbortSignal.timeout(RAZORPAY_TIMEOUT_MS),
        },
      );
      if (existingRes.ok) {
        const existingData: any = await existingRes.json().catch(() => null);
        const items = Array.isArray(existingData?.items) ? existingData.items : [];
        const found = items.find((r: any) => r?.notes?.refund_id === context.refund.id);
        if (found?.id) {
          const rpStatus = typeof found.status === 'string' ? found.status : 'pending';
          return {
            providerRefundId: found.id,
            status:
              rpStatus === 'processed'
                ? 'succeeded'
                : rpStatus === 'failed'
                  ? 'failed'
                  : 'processing',
            payloadPatch: { razorpay_refund: found, recovered_existing: true },
          };
        }
      }
    } catch {
      // Fall through and create the refund as before.
    }

    let response: Response;
    try {
      response = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpayPaymentId)}/refunds`,
        {
          method: 'POST',
          headers: { Authorization: `Basic ${authorization}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: amountPaise,
            notes: { refund_id: context.refund.id, reason: context.refund.reason ?? '' },
          }),
          signal: AbortSignal.timeout(RAZORPAY_TIMEOUT_MS),
        },
      );
    } catch {
      return { status: 'failed', failureReason: 'Unable to reach Razorpay' };
    }

    let data: any;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      return {
        status: 'failed',
        failureReason: data?.error?.description || 'Razorpay refund request failed',
        payloadPatch: { razorpay_refund_error: data?.error ?? data },
      };
    }

    const providerRefundId = typeof data?.id === 'string' ? data.id : undefined;
    const rpStatus = typeof data?.status === 'string' ? data.status : 'pending';
    const status =
      rpStatus === 'processed' ? 'succeeded' : rpStatus === 'failed' ? 'failed' : 'processing';
    return { providerRefundId, status, payloadPatch: { razorpay_refund: data } };
  }

  private async createRazorpayOrder(input: {
    keyId: string;
    keySecret: string;
    amount: number;
    currency: string;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<CreatedRazorpayOrder> {
    const authorization = Buffer.from(`${input.keyId}:${input.keySecret}`).toString('base64');
    let response: Response;
    try {
      response = await fetch(RAZORPAY_ORDERS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authorization}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: input.amount,
          currency: input.currency,
          receipt: input.receipt,
          notes: input.notes,
        }),
        signal: AbortSignal.timeout(RAZORPAY_TIMEOUT_MS),
      });
    } catch {
      throw new ServiceUnavailableException('Unable to reach Razorpay');
    }

    if (!response.ok) {
      throw new ServiceUnavailableException('Unable to create Razorpay order');
    }

    let data: RazorpayOrderResponse;
    try {
      data = (await response.json()) as RazorpayOrderResponse;
    } catch {
      throw new ServiceUnavailableException('Invalid Razorpay order response');
    }
    if (
      !data.id ||
      data.amount !== input.amount ||
      data.currency?.toUpperCase() !== input.currency.toUpperCase()
    ) {
      throw new ServiceUnavailableException('Invalid Razorpay order response');
    }
    return { ...data, id: data.id };
  }

  private isDisputeEvent(event: string): boolean {
    return (
      event.startsWith('payment.dispute.') ||
      event.startsWith('payment.chargeback.') ||
      event.startsWith('dispute.') ||
      event.startsWith('chargeback.')
    );
  }

  private disputeStatusForEvent(
    event: string,
    providerStatus?: string,
  ): 'open' | 'needs_evidence' | 'under_review' | 'won' | 'lost' | 'closed' {
    if (providerStatus === 'won') return 'won';
    if (providerStatus === 'lost') return 'lost';
    if (event.endsWith('.won')) return 'won';
    if (event.endsWith('.lost')) return 'lost';
    if (event.endsWith('.closed') || event.endsWith('.resolved')) return 'closed';
    if (event.endsWith('.under_review')) return 'under_review';
    if (
      event.endsWith('.action_required') ||
      event.endsWith('.needs_response') ||
      event.endsWith('.evidence_required')
    )
      return 'needs_evidence';
    if (event.endsWith('.created')) return 'open';
    if (
      providerStatus === 'open' ||
      providerStatus === 'needs_evidence' ||
      providerStatus === 'under_review'
    )
      return providerStatus;
    return 'open';
  }

  private statusForEvent(event: string): PaymentStatus | null {
    switch (event) {
      case 'payment.captured':
      case 'order.paid':
        return PaymentStatus.paid;
      case 'payment.failed':
        return PaymentStatus.failed;
      case 'refund.created':
      case 'refund.processed':
      case 'refund.failed':
        return PaymentStatus.refunded;
      default:
        return null;
    }
  }

  private credentials(): { keyId: string; keySecret: string } {
    const keyId = this.config.getOrThrow<string>('payments.razorpayKeyId');
    const keySecret = this.config.getOrThrow<string>('payments.razorpayKeySecret');
    if (!keyId || !keySecret) {
      throw new ServiceUnavailableException('Razorpay payments are not configured');
    }
    return { keyId, keySecret };
  }

  private webhookSecret(): string {
    const secret = this.config.getOrThrow<string>('payments.razorpayWebhookSecret');
    if (!secret) {
      throw new ServiceUnavailableException('Razorpay webhook is not configured');
    }
    return secret;
  }

  private payloadString(
    payload: Prisma.JsonValue | null | undefined,
    key: string,
  ): string | undefined {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
    const value = (payload as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : undefined;
  }

  private patchString(patch: Record<string, unknown> | undefined, key: string): string | undefined {
    const value = patch?.[key];
    return typeof value === 'string' ? value : undefined;
  }

  private assignIfString(target: Record<string, unknown>, key: string, value: unknown): void {
    if (typeof value === 'string') target[key] = value;
  }
}
