import { IsArray, IsBoolean, IsDateString, IsEnum, IsNumber, IsOptional, IsString, IsUUID, Min } from 'class-validator';
import { DisputeStatus, PaymentProvider } from '@prisma/client';

export class CreateDisputeDto {
  @IsUUID()
  order_id!: string;

  @IsOptional()
  @IsUUID()
  payment_id?: string;

  @IsOptional()
  @IsEnum(PaymentProvider)
  provider?: PaymentProvider;

  @IsOptional()
  @IsString()
  provider_dispute_id?: string;

  @IsOptional()
  @IsString()
  reason?: string;

  @IsNumber()
  @Min(0.01)
  amount!: number;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsOptional()
  @IsDateString()
  evidence_due_at?: string;
}

export class UpdateDisputeDto {
  @IsOptional()
  @IsEnum(DisputeStatus)
  status?: DisputeStatus;

  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsString()
  resolution_note?: string;

  @IsOptional()
  @IsDateString()
  evidence_due_at?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  penalty_amount?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  recovery_amount?: number;

  @IsOptional()
  @IsString()
  recovery_status?: string;

  @IsOptional()
  @IsString()
  manual_refund_link?: string;

  @IsOptional()
  @IsUUID()
  assigned_to_id?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsBoolean()
  seller_evidence_enabled?: boolean;

  @IsOptional()
  @IsArray()
  seller_evidence_types?: Array<'text' | 'image' | 'pdf' | 'link'>;
}

export class AddDisputeEvidenceDto {
  @IsString()
  type!: 'text' | 'image' | 'pdf' | 'link';

  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  content?: string;

  @IsOptional()
  @IsString()
  url?: string;

  /** Preferred: upload via /uploads, then pass the MediaAsset id here. */
  @IsOptional()
  @IsUUID()
  asset_id?: string;
}
