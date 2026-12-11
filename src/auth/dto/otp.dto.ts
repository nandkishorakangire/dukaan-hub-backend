import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';

export type OtpPurpose = 'signin' | 'profile';

const PHONE_MESSAGE = 'phone must be a 10-digit Indian mobile number';

export class RequestOtpDto {
  @Transform(({ value }: { value: string }) => value?.replace(/[\s()-]/g, ''))
  @IsString()
  @Matches(/^(?:\+?91)?[6-9]\d{9}$/, { message: PHONE_MESSAGE })
  phone: string;

  @IsOptional()
  @IsIn(['signin', 'profile'])
  purpose?: OtpPurpose;

  /** Client could not start Firebase phone auth; use a server-sent SMS code. */
  @IsOptional()
  @IsBoolean()
  force_sms?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(5000)
  captchaToken?: string;
}

export class VerifyOtpDto {
  @Transform(({ value }: { value: string }) => value?.replace(/[\s()-]/g, ''))
  @IsString()
  @Matches(/^(?:\+?91)?[6-9]\d{9}$/, { message: PHONE_MESSAGE })
  phone: string;

  @ValidateIf((object: VerifyOtpDto) => !object.firebase_id_token)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be six digits' })
  code: string;

  /** Firebase client SDK ID token from a completed phone sign-in. */
  @IsOptional()
  @IsString()
  @MinLength(100)
  @MaxLength(4096)
  firebase_id_token?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name?: string;
}

export class LinkPhoneDto {
  @Transform(({ value }: { value: string }) => value?.replace(/[\s()-]/g, ''))
  @IsString()
  @Matches(/^(?:\+?91)?[6-9]\d{9}$/, { message: PHONE_MESSAGE })
  phone: string;

  @ValidateIf((object: LinkPhoneDto) => !object.firebase_id_token)
  @IsString()
  @Matches(/^\d{6}$/, { message: 'code must be six digits' })
  code: string;

  @IsOptional()
  @IsString()
  @MinLength(100)
  @MaxLength(4096)
  firebase_id_token?: string;
}
