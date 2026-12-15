import { IsBoolean, IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class UpsertSectionSlotDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  category?: string | null;

  @IsString()
  @MaxLength(40)
  slot!: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sort_order?: number;
}
