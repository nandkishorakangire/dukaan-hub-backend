import type {
  Payment,
  PaymentProvider,
  PaymentStatus,
  SavedPaymentMethod,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/types/authenticated-user';
import type { OrderWithRelations } from '../../orders/order.include';
import type { ConfirmPaymentDto, PaymentIntentDto } from '../dto/payment.dto';

export type PayLaterEligibility = {
  limit: number;
  used: number;
  remaining: number;
  resets_at: string;
};

/** Data the client needs to hand to a gateway's checkout UI. */
export type RazorpayCheckout = {
  key_id: string;
  order_id: string;
  /** Razorpay amounts are always in the currency's smallest unit (paise for INR). */
  amount: number;
  currency: string;
};

export type PaymentIntentContext = {
  order: OrderWithRelations;
  user: AuthenticatedUser;
  /** Provider already resolved from saved instrument / DTO by PaymentsService. */
  provider: PaymentProvider;
  savedMethod: SavedPaymentMethod | null;
  dto: PaymentIntentDto;
};

export type PaymentIntentOutcome = {
  payment: Payment;
  reference: string;
  amount: number;
  currency: string;
  upi_uri?: string;
  razorpay?: RazorpayCheckout;
  /** Provider-specific top-level fields (for example pay-later metadata). */
  extra?: Record<string, unknown>;
};

export type PaymentConfirmContext = {
  order: OrderWithRelations;
  user: AuthenticatedUser;
  payment: Payment;
  dto: ConfirmPaymentDto;
};

export type ConfirmVerification = {
  /** Merged into Payment.payload in the same transaction that marks payment paid. */
  payloadPatch?: Record<string, unknown>;
};

export type PaymentWebhookContext = {
  rawBody: Buffer;
  signature?: string;
  headers?: Record<string, string | string[] | undefined>;
};

export type NormalizedPaymentWebhook = {
  /** Null means the event is known but needs no payment-state change. */
  status: PaymentStatus | null;
  event: string;
  eventId?: string;
  reference?: string;
  payloadPatch?: Record<string, unknown>;
  refund?: {
    providerRefundId?: string;
    providerPaymentId?: string;
    status: 'processed' | 'failed' | 'pending' | 'other';
  };
  dispute?: {
    providerDisputeId?: string;
    providerPaymentId?: string;
    status?: 'open' | 'needs_evidence' | 'under_review' | 'won' | 'lost' | 'closed';
    amount?: number;
    currency?: string;
    reason?: string;
    evidenceDueAt?: string;
    metadata?: Record<string, unknown>;
  };
};

export type RefundExecutionContext = {
  refund: { id: string; amount: number | string; currency: string; reason?: string | null };
  payment: Payment;
  order: OrderWithRelations;
};

export type RefundExecutionResult = {
  providerRefundId?: string;
  status: 'processing' | 'succeeded' | 'failed';
  payloadPatch?: Record<string, unknown>;
  failureReason?: string;
};

/**
 * One adapter per gateway (or local rail). Registering a new provider is a
 * single entry in PaymentGatewayService's adapter list.
 */
export type PaymentGatewayAdapter = {
  readonly providers: readonly PaymentProvider[];
  readonly webhookSlug?: string;
  createIntent(context: PaymentIntentContext): Promise<PaymentIntentOutcome>;
  verifyConfirm?(context: PaymentConfirmContext): Promise<ConfirmVerification | void>;
  normalizeWebhook?(context: PaymentWebhookContext): Promise<NormalizedPaymentWebhook | null>;
  findWebhookPayment?(event: NormalizedPaymentWebhook): Promise<Payment | null>;
  eligibility?(buyerId: string): Promise<PayLaterEligibility>;
  executeRefund?(context: RefundExecutionContext): Promise<RefundExecutionResult>;
};
