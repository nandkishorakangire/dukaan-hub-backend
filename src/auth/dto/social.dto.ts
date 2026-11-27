import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

export type SocialProvider = 'google' | 'apple';

/** A one-time, server-issued nonce for Google browser or native sign-in. */
export class SocialChallengeDto {
  @IsIn(['google'])
  provider: 'google';
}

/**
 * The client hands over the provider credential it obtained from the native
 * SDK or the web consent flow; the API verifies it before minting our tokens.
 */
export class SocialLoginDto {
  @IsIn(['google', 'apple'])
  provider: SocialProvider;

  /** OIDC identity token from Google or Apple. */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  id_token?: string;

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
}
