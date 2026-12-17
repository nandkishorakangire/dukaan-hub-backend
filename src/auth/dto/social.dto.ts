import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AttributionDto } from '../../campaigns/dto/attribution.dto';

export type SocialProvider = 'google' | 'apple';

/** A one-time, server-issued nonce for Google browser or native sign-in. */
export class SocialChallengeDto {
  @IsIn(['google'])
  provider: 'google';
}

/**
 * The client hands over the provider credential it obtained from the native
 * SDK or the web consent flow; the API verifies or exchanges it before minting
 * our tokens. Google redirect flows send an authorization code instead of an
 * ID token because the browser cannot safely hold the web client secret.
 */
export class SocialLoginDto {
  @IsIn(['google', 'apple'])
  provider: SocialProvider;

  /** OIDC identity token from Google or Apple. */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  id_token?: string;

  /** Google authorization code from a redirect flow; exchanged on the server. */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  code?: string;

  /** PKCE verifier paired with `code`. */
  @IsOptional()
  @IsString()
  @MaxLength(256)
  code_verifier?: string;

  /** Public Google client ID that the authorization code was issued to. */
  @IsOptional()
  @IsString()
  @MaxLength(256)
  client_id?: string;

  /** Exact redirect URI used in the authorization request. */
  @IsOptional()
  @IsString()
  @MaxLength(512)
  redirect_uri?: string;

  /** Display name supplied by Apple on the first authorization only. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  full_name?: string;

  /** Apple raw nonce; required because replayed ID tokens must not be accepted. */
  @ValidateIf((dto: SocialLoginDto) => dto.provider === 'apple')
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  nonce?: string;

  /** Required for Google: id of the one-time challenge issued by this server. */
  @ValidateIf((dto: SocialLoginDto) => dto.provider === 'google')
  @IsUUID()
  challenge_id?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => AttributionDto)
  attribution?: AttributionDto;
}
