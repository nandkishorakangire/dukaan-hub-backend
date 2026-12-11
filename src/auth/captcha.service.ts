import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

type CaptchaVerifyResult = { ok: boolean; skipped: boolean; reason?: string; score?: number };

@Injectable()
export class CaptchaService {
  private readonly logger = new Logger(CaptchaService.name);

  constructor(private readonly config: ConfigService) {}

  isEnabled(): boolean {
    const provider = (this.config.get<string>('auth.captchaProvider') || '').trim().toLowerCase();
    if (provider === 'none') return false;
    const secret = this.secret();
    return Boolean(provider && secret) || Boolean(secret); // secret present implies enabled
  }

  private secret(): string {
    return this.config.get<string>('auth.recaptchaSecretKey')?.trim() || '';
  }

  /**
   * Verifies a captcha token when captcha is configured.
   * - If captcha is not configured, returns skipped=true (no-op).
   * - If configured, token is required and verified with Google reCAPTCHA siteverify.
   */
  async verify(token?: string, remoteIp?: string): Promise<CaptchaVerifyResult> {
    const secret = this.secret();
    const provider = (this.config.get<string>('auth.captchaProvider') || '').trim().toLowerCase();
    const enabled = provider === 'none' ? false : Boolean(provider || secret);
    if (!enabled) return { ok: true, skipped: true, reason: 'captcha_not_configured' };

    if (!secret) {
      this.logger.warn('Captcha provider configured but secret key is missing');
      throw new BadRequestException('Captcha is misconfigured');
    }
    if (!token?.trim()) {
      throw new BadRequestException('Captcha token is required');
    }

    const body = new URLSearchParams();
    body.set('secret', secret);
    body.set('response', token.trim());
    if (remoteIp) body.set('remoteip', remoteIp);

    const res = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    const data = (await res.json().catch(() => ({}))) as any;
    if (!res.ok || !data?.success) {
      return { ok: false, skipped: false, reason: Array.isArray(data?.['error-codes']) ? data['error-codes'].join(',') : 'captcha_failed' };
    }

    const minScore = Number(this.config.get<number>('auth.recaptchaMinScore') ?? 0.5);
    if (typeof data.score === 'number' && data.score < minScore) {
      return { ok: false, skipped: false, reason: 'captcha_score_too_low', score: data.score };
    }
    return { ok: true, skipped: false, score: typeof data.score === 'number' ? data.score : undefined };
  }

  async assertValid(token?: string, remoteIp?: string): Promise<CaptchaVerifyResult> {
    const result = await this.verify(token, remoteIp);
    if (!result.ok) throw new BadRequestException(`Captcha verification failed${result.reason ? `: ${result.reason}` : ''}`);
    return result;
  }
}
