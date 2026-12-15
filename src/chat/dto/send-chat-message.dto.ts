import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

export class SendChatMessageDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  client_message_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  text?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  image?: string;

  /** Preferred: upload via /uploads, then pass the MediaAsset id here. */
  @IsOptional()
  @IsUUID()
  image_asset_id?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  image_width?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  image_height?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  attachment_url?: string;

  /** Preferred: upload via /uploads, then pass the MediaAsset id here. */
  @IsOptional()
  @IsUUID()
  attachment_asset_id?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  attachment_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  attachment_mime?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  attachment_size?: number;

  @IsOptional()
  @IsString()
  @IsIn(['image', 'pdf'])
  attachment_kind?: 'image' | 'pdf';

  @IsOptional()
  @IsUUID()
  reply_to_id?: string;
}
