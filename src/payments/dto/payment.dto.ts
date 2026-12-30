import { IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaymentProvider } from '@prisma/client';

const INTERNAL_PROVIDERS = [
  PaymentProvider.mock,
  PaymentProvider.upi,
  PaymentProvider.card,
  PaymentProvider.netbanking,
  PaymentProvider.wallet,
  PaymentProvider.cod,
  PaymentProvider.pay_later,
  PaymentProvider.razorpay,
  PaymentProvider.payu,
] as const;

export class PaymentIntentDto {
  @IsOptional()
  @IsIn(INTERNAL_PROVIDERS)
  provider?: PaymentProvider;

  /** Instrument the shopper saved beforehand; the provider is derived from it. */
  @IsOptional()
  @IsUUID()
  saved_method_id?: string;
}

export class ConfirmPaymentDto {
  @IsString()
  @MaxLength(160)
  reference: string;

  @IsOptional()
  @IsEnum(PaymentProvider)
  provider?: PaymentProvider;

  /** Razorpay checkout result. Verified server-side before the order is marked paid. */
  @IsOptional()
  @IsString()
  @MaxLength(160)
  razorpay_payment_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  razorpay_order_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  razorpay_signature?: string;

  /** PayU response (verified server-side against the response hash). */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  payu_txnid?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  payu_status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  payu_hash?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  payu_mihpayid?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  payu_amount?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  payu_productinfo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  payu_firstname?: string;

  @IsOptional()
  @IsString()
  @MaxLength(254)
  payu_email?: string;
}

export class PaymentWebhookDto {
  @IsString()
  @MaxLength(160)
  reference: string;

  @IsIn(['paid', 'failed', 'refunded'])
  status: 'paid' | 'failed' | 'refunded';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  signature?: string;
}
