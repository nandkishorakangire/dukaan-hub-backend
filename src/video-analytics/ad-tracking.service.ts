import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';

type TrackingPayload = { ad: string; exp: number };

const TOKEN_TTL_SECONDS = 60 * 60;

/**
 * Issues short-lived HMAC tokens alongside public ads. The app echoes the
 * token with ad events; counters are only updated when the token verifies for
 * the same ad, so a client cannot charge impressions to an arbitrary ad id.
 */
@Injectable()
export class AdTrackingService {
  constructor(private readonly config: ConfigService) {}

  configured(): boolean {
    return Boolean(this.secret());
  }

  issue(adId: string): string | null {
    const secret = this.secret();
    if (!secret) return null;
    const payload = Buffer.from(
      JSON.stringify({
        ad: adId,
        exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
      } satisfies TrackingPayload),
    ).toString('base64url');
    return `${payload}.${this.sign(payload, secret)}`;
  }

  verify(token: string | undefined, adId: string): boolean {
    const secret = this.secret();
    if (!secret || !token) return false;

    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return false;
    if (!this.safeEqual(signature, this.sign(payload, secret))) return false;

    try {
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as TrackingPayload;
      return (
        claims.ad === adId &&
        typeof claims.exp === 'number' &&
        claims.exp > Math.floor(Date.now() / 1000)
      );
    } catch {
      return false;
    }
  }

  private secret(): string | undefined {
    return this.config.get<string>('videoAnalytics.signingSecret')?.trim() || undefined;
  }

  private sign(payload: string, secret: string): string {
    return createHmac('sha256', secret).update(payload).digest('base64url');
  }

  private safeEqual(actual: string, expected: string): boolean {
    const left = Buffer.from(actual);
    const right = Buffer.from(expected);
    return left.length === right.length && timingSafeEqual(left, right);
  }
}
