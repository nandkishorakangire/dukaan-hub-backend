import { IsArray, IsEnum, IsIn, IsNumber, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import { RefundMode, RefundStatus, PaymentProvider } from '@prisma/client';

export class CreateRefundDto {
  @IsUUID()
  order_id!: string;

  @IsUUID()
  payment_id!: string;

  @IsNumber()
  @Min(0.01)
  amount!: number;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsEnum(RefundMode)
  mode?: RefundMode;

  @IsOptional()
  @IsEnum(PaymentProvider)
  provider?: PaymentProvider;

  @IsOptional()
  @IsString()
  provider_refund_id?: string;

  @IsOptional()
  @IsIn(['amount', 'items'])
  refund_type?: 'amount' | 'items';

  @IsOptional()
  @IsArray()
  items?: Array<{ order_item_id?: string; product_id?: string; quantity?: number; amount?: number }>;

  @IsOptional()
  breakdown?: { shipping?: number; tip?: number; donation?: number; platform_fee?: number; discount?: number; tax?: number };
}

export class UpdateRefundDto {
  @IsOptional()
  @IsEnum(RefundStatus)
  status?: RefundStatus;

  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsString()
  provider_refund_id?: string;

  @IsOptional()
  @IsString()
  resolution_note?: string;
}
