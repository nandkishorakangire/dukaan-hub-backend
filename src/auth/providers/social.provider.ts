import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createHash,
  createPublicKey,
  timingSafeEqual,
  type JsonWebKey,
  verify as verifySignature,
} from 'node:crypto';

export type SocialProfile = {
  provider: 'google' | 'apple';
  subject: string;
  /** Missing for returning Apple users when Apple withholds the email claim. */
  email?: string;
  name: string;
  avatarUrl?: string | null;
};

export type SocialCredential = {
  provider: 'google' | 'apple';
  idToken?: string;
  fullName?: string;
  /** Apple raw nonce. Google nonces come from the server challenge. */
  nonce?: string;
  /** Google authorization code from a redirect flow, exchanged on the server. */
  code?: string;
  /** PKCE verifier paired with `code`. */
  codeVerifier?: string;
  /** Public OAuth client ID the code was issued to. */
  clientId?: string;
  /** Exact redirect URI used in the authorization request. */
  redirectUri?: string;
};

export type GoogleCodeExchange = {
  code: string;
  codeVerifier?: string;
  clientId: string;
  redirectUri: string;
};

export type SocialProviderName = SocialCredential['provider'];

/** Provider-neutral input collected from the existing `/auth/social` DTO. */
export type SocialLoginInput = {
  provider: SocialProviderName;
  idToken?: string;
  code?: string;
  codeVerifier?: string;
  clientId?: string;
  redirectUri?: string;
  fullName?: string;
  nonce?: string;
  challengeId?: string;
};

export type SocialPrepareContext = {
  /** Reads the server-issued challenge without consuming it. */
  peekChallenge: (provider: SocialProviderName) => Promise<string>;
};

export type PreparedSocialCredential = {
  credential: SocialCredential;
  expectedNonceHash?: string;
  challengeId?: string;
};

type SocialProviderStrategy = {
  readonly provider: SocialProviderName;
  readonly label: string;
  prepare(input: SocialLoginInput, context: SocialPrepareContext): Promise<PreparedSocialCredential>;
  verify(credential: SocialCredential, expectedNonceHash?: string): Promise<SocialProfile>;
};

type Jwk = { kid?: string; kty?: string; n?: string; e?: string };

type AppleClaims = {
  iss?: string;
  aud?: string;
  exp?: number;
  sub?: string;
  email?: string;
  email_verified?: boolean | string;
  nonce?: string;
};

type GoogleClaims = {
  iss?: string;
  aud?: string | string[];
  azp?: string;
  exp?: number;
  iat?: number;
  sub?: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  picture?: string;
  nonce?: string;
};

const APPLE_JWKS_URL = 'https://appleid.apple.com/auth/keys';
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const TOKEN_EXCHANGE_TIMEOUT_MS = 15_000;
/** Node's crypto.verify expects an OpenSSL digest name, not the JWS alg label. */
const RSA_SHA256 = 'RSA-SHA256';

/** The app only supplies provider credentials; this service performs all verification. */
@Injectable()
export class SocialProviderService {
  private readonly logger = new Logger(SocialProviderService.name);
  private appleKeys?: Jwk[];
  private appleKeysFetchedAt = 0;
  private googleKeys?: Jwk[];
  private googleKeysFetchedAt = 0;

  /** Provider adapters. Add a new social provider here and in the DTO union only. */
  private readonly strategies: Record<SocialProviderName, SocialProviderStrategy>;

  constructor(private readonly config: ConfigService) {
    this.strategies = {
      google: this.googleStrategy(),
      apple: this.appleStrategy(),
    };
  }

  label(provider: SocialProviderName): string {
    return this.strategies[provider]?.label ?? provider;
  }

  /** Validates and normalizes a provider payload before any verification happens. */
  async prepare(
    input: SocialLoginInput,
    context: SocialPrepareContext,
  ): Promise<PreparedSocialCredential> {
    const strategy = this.strategies[input.provider];
    if (!strategy) throw new BadRequestException('Unsupported sign-in provider');
    return strategy.prepare(input, context);
  }

  async verify(
    credential: SocialCredential,
    expectedNonceHash?: string,
  ): Promise<SocialProfile> {
    const strategy = this.strategies[credential.provider];
    if (!strategy) throw new BadRequestException('Unsupported sign-in provider');
    return strategy.verify(credential, expectedNonceHash);
  }

  private googleStrategy(): SocialProviderStrategy {
    return {
      provider: 'google',
      label: 'Google',
      prepare: async (input, context) => {
        const hasIdToken = Boolean(input.idToken);
        const hasCode = Boolean(input.code);
        if (hasIdToken === hasCode) {
          throw new BadRequestException('Provide either a Google ID token or an authorization code');
        }
        if (hasCode && (!input.clientId || !input.redirectUri)) {
          throw new BadRequestException('Google code exchange requires its client and redirect URI');
        }

        const expectedNonceHash = await context.peekChallenge('google');
        const idToken = hasCode
          ? await this.exchangeGoogleCode({
              code: input.code!,
              codeVerifier: input.codeVerifier,
              clientId: input.clientId!,
              redirectUri: input.redirectUri!,
            })
          : input.idToken;

        return {
          credential: {
            provider: 'google',
            idToken,
            fullName: input.fullName,
            nonce: input.nonce,
          },
          expectedNonceHash,
          challengeId: input.challengeId,
        };
      },
      verify: (credential, expectedNonceHash) =>
        this.verifyGoogle(credential.idToken, expectedNonceHash),
    };
  }

  private appleStrategy(): SocialProviderStrategy {
    return {
      provider: 'apple',
      label: 'Apple',
      prepare: async (input) => {
        if (input.code || input.codeVerifier || input.clientId || input.redirectUri) {
          throw new BadRequestException('Authorization codes are only supported for Google');
        }
        return {
          credential: {
            provider: 'apple',
            idToken: input.idToken,
            fullName: input.fullName,
            nonce: input.nonce,
          },
        };
      },
      verify: (credential) =>
        this.verifyApple(credential.idToken, credential.fullName, credential.nonce),
    };
  }

  /**
   * Exchanges a redirect-flow authorization code on the server. Web clients
   * need a server-held secret; installed clients keep their existing secretless
   * code + PKCE exchange. Both paths are constrained to configured clients and
   * redirect URIs before any request is made to Google.
   */
  async exchangeGoogleCode(exchange: GoogleCodeExchange): Promise<string> {
    const clientIds = this.googleClientIds();
    if (!clientIds.length) {
      throw new ServiceUnavailableException(
        'Google sign-in is not configured on this server. Use email or mobile instead.',
      );
    }
    if (!exchange.clientId || !clientIds.includes(exchange.clientId)) {
      this.logger.warn('Google client rejected');
      throw new BadRequestException('Google client is not configured on this server');
    }

    const redirectUris = this.config.get<string[]>('auth.googleRedirectUris') ?? [];
    if (!exchange.redirectUri || !redirectUris.includes(exchange.redirectUri)) {
      this.logger.warn('Google redirect rejected');
      throw new BadRequestException('Google redirect URI is not allowed');
    }
    if (!exchange.code) {
      throw new BadRequestException('A Google authorization code is required');
    }

    const body = new URLSearchParams({
      code: exchange.code,
      client_id: exchange.clientId,
      grant_type: 'authorization_code',
      redirect_uri: exchange.redirectUri,
    });
    if (exchange.codeVerifier) body.set('code_verifier', exchange.codeVerifier);

    const webClientId = this.config.get<string>('auth.googleWebClientId');
    if (webClientId && exchange.clientId === webClientId) {
      const secret = this.config.get<string>('auth.googleWebClientSecret');
      if (!secret) {
        throw new ServiceUnavailableException(
          'Google web sign-in is not configured on this server.',
        );
      }
      body.set('client_secret', secret);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TOKEN_EXCHANGE_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(GOOGLE_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: controller.signal,
      });
    } catch {
      this.logger.warn('Google token exchange unavailable');
      throw new ServiceUnavailableException('Google sign-in is temporarily unavailable.');
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      let googleError = 'unknown';
      try {
        const errorBody = (await response.json()) as { error?: string };
        if (errorBody.error) googleError = errorBody.error;
      } catch {
        // Best-effort diagnostic only; never log the code or token response.
      }
      this.logger.warn(
        `Google token exchange rejected status=${response.status} error=${googleError}`,
      );
      throw new UnauthorizedException('Google sign-in could not be completed.');
    }

    const tokens = (await response.json()) as { id_token?: string };
    if (!tokens.id_token) {
      this.logger.warn('Google token exchange returned no ID token');
      throw new UnauthorizedException('Google sign-in could not be completed.');
    }
    return tokens.id_token;
  }

  private googleClientIds(): string[] {
    const configuredIds = this.config.get<string[]>('auth.googleClientIds') ?? [];
    const legacyId = this.config.get<string>('auth.googleClientId');
    const webClientId = this.config.get<string>('auth.googleWebClientId');
    return Array.from(
      new Set(
        [webClientId, ...configuredIds, ...(legacyId ? [legacyId] : [])].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    );
  }

  private async verifyGoogle(
    idToken?: string,
    expectedNonceHash?: string,
  ): Promise<SocialProfile> {
    const clientIds = this.googleClientIds();
    if (!clientIds.length) {
      throw new ServiceUnavailableException(
        'Google sign-in is not configured on this server. Use email or mobile instead.',
      );
    }
    if (!idToken) throw new BadRequestException('A Google ID token is required');
    if (!expectedNonceHash) {
      throw new BadRequestException('A server-issued Google nonce is required');
    }

    const claims = await this.verifySignedToken<GoogleClaims>(idToken, 'google');
    const audiences = Array.isArray(claims.aud) ? claims.aud : claims.aud ? [claims.aud] : [];
    if (!audiences.some((audience) => clientIds.includes(audience))) {
      this.logger.warn('Google audience rejected');
      throw new UnauthorizedException('This Google token was issued for another app');
    }
    if (claims.azp && !clientIds.includes(claims.azp)) {
      this.logger.warn('Google azp rejected');
      throw new UnauthorizedException('This Google token was issued for another client');
    }

    const now = Math.floor(Date.now() / 1000);
    if (
      !claims.iss ||
      !GOOGLE_ISSUERS.has(claims.iss) ||
      typeof claims.exp !== 'number' ||
      claims.exp <= now ||
      (typeof claims.iat === 'number' && claims.iat > now + 60)
    ) {
      throw new UnauthorizedException('Google did not return a valid identity token');
    }
    if (!claims.nonce || !this.hashMatches(claims.nonce, expectedNonceHash)) {
      this.logger.warn('Google nonce rejected');
      throw new UnauthorizedException('Google sign-in nonce did not match');
    }
    if (claims.email_verified !== true && claims.email_verified !== 'true') {
      throw new UnauthorizedException('This Google email is not verified');
    }
    if (!claims.sub || !claims.email) {
      throw new UnauthorizedException('Google did not return an email address');
    }

    return {
      provider: 'google',
      subject: claims.sub,
      email: claims.email.toLowerCase().trim(),
      name: claims.name?.trim() || claims.email.split('@')[0],
      avatarUrl: claims.picture ?? null,
    };
  }

  /** Verifies an Apple identity token directly against Apple's public JWKS. */
  private async verifyApple(
    idToken?: string,
    fullName?: string,
    nonce?: string,
  ): Promise<SocialProfile> {
    const clientId = this.config.get<string>('auth.appleClientId');
    if (!clientId) {
      throw new ServiceUnavailableException(
        'Apple sign-in is not configured on this server. Use email or mobile instead.',
      );
    }
    if (!idToken) throw new BadRequestException('An Apple identity token is required');
    if (!nonce) throw new BadRequestException('An Apple sign-in nonce is required');

    const claims = await this.verifySignedToken<AppleClaims>(idToken, 'apple');
    const now = Math.floor(Date.now() / 1000);
    if (
      claims.iss !== 'https://appleid.apple.com' ||
      claims.aud !== clientId ||
      typeof claims.exp !== 'number' ||
      claims.exp <= now ||
      !claims.sub
    ) {
      throw new UnauthorizedException('Apple did not return a valid identity token');
    }

    if (!this.appleNonceMatches(claims, nonce)) {
      throw new UnauthorizedException('Apple sign-in nonce does not match');
    }

    // Apple only returns email on first authorization; returning users are
    // resolved by `sub` in AuthService.
    const email = claims.email?.toLowerCase().trim();
    if (email && claims.email_verified !== true && claims.email_verified !== 'true') {
      throw new UnauthorizedException('This Apple email is not verified');
    }
    return {
      provider: 'apple',
      subject: claims.sub,
      ...(email ? { email } : {}),
      name: fullName?.trim() || (email ? email.split('@')[0] : 'Apple User'),
      avatarUrl: null,
    };
  }

  private appleNonceMatches(claims: AppleClaims, rawNonce: string): boolean {
    if (!claims.nonce) return false;
    const expected = createHash('sha256').update(rawNonce).digest();
    const actual = Buffer.from(claims.nonce, 'base64url');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  /** Compares a provider nonce claim with the stored SHA-256 hex digest. */
  private hashMatches(value: string, expectedHash: string): boolean {
    const actual = Buffer.from(createHash('sha256').update(value).digest('hex'));
    const expected = Buffer.from(expectedHash);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  /** Verifies RS256 signatures against a cached JWKS; refreshes on unknown/stale keys. */
  private async verifySignedToken<T>(
    idToken: string,
    provider: 'google' | 'apple',
  ): Promise<T> {
    const segments = idToken.split('.');
    if (segments.length !== 3) {
      throw this.verificationFailure(provider, 'malformed-token');
    }

    let header: { alg?: string; kid?: string };
    let claims: T;
    try {
      header = JSON.parse(Buffer.from(segments[0], 'base64url').toString('utf8')) as typeof header;
      claims = JSON.parse(Buffer.from(segments[1], 'base64url').toString('utf8')) as T;
    } catch (error) {
      throw this.verificationFailure(provider, 'unreadable-token', error);
    }
    if (header.alg !== 'RS256' || !header.kid) {
      throw this.verificationFailure(provider, 'unsupported-header');
    }

    const signedData = Buffer.from(`${segments[0]}.${segments[1]}`);
    const signature = Buffer.from(segments[2], 'base64url');
    const verifyWithKey = (jwk?: Jwk): boolean => {
      if (!jwk?.n || !jwk?.e) return false;
      try {
        const publicKey = createPublicKey({ key: jwk as JsonWebKey, format: 'jwk' });
        return verifySignature(RSA_SHA256, signedData, publicKey, signature);
      } catch (error) {
        this.logger.warn(
          `${this.label(provider)} signature check failed: ${this.describe(error)}`,
        );
        return false;
      }
    };

    let jwk = (await this.jwks(provider)).find((key) => key.kid === header.kid);
    if (!jwk?.n || !jwk?.e) {
      jwk = (await this.jwks(provider, true)).find((key) => key.kid === header.kid);
    }
    if (!jwk?.n || !jwk?.e) {
      throw this.verificationFailure(provider, 'key-not-found');
    }

    if (verifyWithKey(jwk)) return claims;

    // A cached key can be stale after provider rotation. Refresh once more before failing.
    const refreshed = (await this.jwks(provider, true)).find((key) => key.kid === header.kid);
    if (refreshed && refreshed !== jwk && verifyWithKey(refreshed)) return claims;

    throw this.verificationFailure(provider, 'invalid-signature');
  }

  private async jwks(provider: 'google' | 'apple', force = false): Promise<Jwk[]> {
    const cached = provider === 'google' ? this.googleKeys : this.appleKeys;
    const fetchedAt =
      provider === 'google' ? this.googleKeysFetchedAt : this.appleKeysFetchedAt;
    const fresh = Date.now() - fetchedAt < 60 * 60 * 1000;
    if (!force && cached && fresh) return cached;

    const url = provider === 'google' ? GOOGLE_JWKS_URL : APPLE_JWKS_URL;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${this.label(provider)} responded ${response.status}`);
      const jwks = (await response.json()) as { keys?: Jwk[] };
      const keys = jwks.keys ?? [];
      if (provider === 'google') {
        this.googleKeys = keys;
        this.googleKeysFetchedAt = Date.now();
      } else {
        this.appleKeys = keys;
        this.appleKeysFetchedAt = Date.now();
      }
      return keys;
    } catch (error) {
      this.logger.warn(`Could not fetch ${this.label(provider)} JWKS: ${this.describe(error)}`);
      return cached ?? [];
    }
  }

  /** Logs the failing stage without exposing the credential, then returns the public error. */
  private verificationFailure(
    provider: 'google' | 'apple',
    stage: string,
    error?: unknown,
  ): UnauthorizedException {
    const detail = error === undefined ? '' : `: ${this.describe(error)}`;
    this.logger.warn(`${this.label(provider)} sign-in verification failed at ${stage}${detail}`);
    const publicStage = process.env.NODE_ENV === 'production' ? '' : ` (${stage})`;
    return new UnauthorizedException(
      `${this.label(provider)} could not verify this sign-in${publicStage}`,
    );
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
