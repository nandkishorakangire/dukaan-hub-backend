import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export type SocialProvider = 'google' | 'apple';

/** A one-time, server-issued nonce for Google browser or native sign-in. */
export class SocialChallengeDto {
  @IsIn(['google'])
  provider: 'google';
}

export class SocialChallengeResponseDto {
  challenge_id: string;
  /** SHA-256 hex string accepted as-is by the native SDK and the web flow. */
  nonce: string;
  expires_in: number;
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

  /** Apple raw nonce; Google uses the one-time challenge instead. */
  @IsOptional()
  @IsString()
  @MaxLength(256)
  nonce?: string;

  /** Required for Google: id of the one-time challenge issued by this server. */
  @IsOptional()
  @IsUUID()
  challenge_id?: string;
}
