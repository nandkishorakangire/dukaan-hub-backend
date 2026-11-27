import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { VerificationPurpose } from '../verification-token';

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

type EmailProvider = {
  name: string;
  send: (message: EmailMessage) => Promise<boolean>;
};

type ResendResponse = { id?: string; message?: string };

/** Tries each configured provider in order and falls back to the next on failure. */
@Injectable()
export class EmailSenderProviderService {
  private readonly logger = new Logger(EmailSenderProviderService.name);
  private transporter?: Transporter;

  /** Register a sender here to add another transactional email provider. */
  private readonly providers: Record<string, (name: string) => EmailProvider> = {
    resend: (name) => ({ name, send: (message) => this.sendResend(message) }),
    bravo: (name) => ({ name, send: (message) => this.sendWebhook(name, message) }),
    smtp: (name) => ({ name, send: (message) => this.sendSmtp(message) }),
  };

  /** Webhook-only providers; add one entry here and in `providers` above. */
  private readonly webhookProviders: Record<
    string,
    { label: string; url: () => string | undefined; token: () => string | undefined }
  > = {
    bravo: {
      label: 'Bravo',
      url: () => this.config.get<string>('email.bravoWebhookUrl'),
      token: () => this.config.get<string>('email.bravoWebhookToken'),
    },
  };

  constructor(private readonly config: ConfigService) {}

  async sendVerificationCode(
    email: string,
    code: string,
    purpose: VerificationPurpose,
  ): Promise<void> {
    const ttl = this.config.get<number>('auth.otpTtlMinutes') ?? 10;
    await this.send({
      to: email,
      subject: 'DukaanHub verification code',
      text: [
        `Your DukaanHub verification code for ${purpose} is ${code}.`,
        `This code expires in ${ttl} minutes.`,
        'If you did not request this code, you can ignore this message.',
      ].join('\n'),
    });
  }

  async sendPasswordReset(
    email: string,
    code: string,
    resetToken: string,
    expiresInMinutes: number,
  ): Promise<void> {
    const baseUrl = this.config.get<string>('publicBaseUrl') ?? '';
    const resetLink = `${baseUrl}/auth/reset-password?token=${encodeURIComponent(resetToken)}`;
    await this.send({
      to: email,
      subject: 'Reset your DukaanHub password',
      text: [
        `Your DukaanHub password reset code is ${code}.`,
        `This code expires in ${expiresInMinutes} minutes.`,
        `You can also reset your password here: ${resetLink}`,
        'If you did not request a reset, you can ignore this message.',
      ].join('\n'),
    });
  }

  async send(message: EmailMessage): Promise<void> {
    const providers = emailProviders(this.config.get<string>('email.providers') ?? 'smtp');
    let attempted = false;
    for (const name of providers) {
      const provider = this.provider(name);
      if (!provider) continue;
      attempted = true;
      try {
        if (await provider.send(message)) return;
        this.logger.warn(`Email provider ${provider.name} declined the message`);
      } catch (error) {
        this.logger.warn(`Email provider ${provider.name} failed: ${this.describe(error)}`);
      }
    }
    if (!attempted) {
      this.logger.warn(
        `No email provider configured (EMAIL_PROVIDERS); skipping email to ${message.to}`,
      );
    }
  }

  private provider(name: string): EmailProvider | null {
    const create = this.providers[name];
    return create ? create(name) : null;
  }

  private async sendResend(message: EmailMessage): Promise<boolean> {
    const apiKey = this.config.get<string>('email.resendApiKey');
    const from = this.emailFrom();
    if (!apiKey || !from) return false;

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as ResendResponse | null;
      this.logger.warn(`Resend responded ${response.status}: ${body?.message ?? ''}`.trim());
      return false;
    }
    return true;
  }

  /** Webhook providers have no public transactional API; configure their endpoints. */
  private async sendWebhook(kind: string, message: EmailMessage): Promise<boolean> {
    const provider = this.webhookProviders[kind];
    const url = provider?.url();
    if (!url || !provider) return false;

    const token = provider.token();
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(message),
    });
    if (!response.ok) {
      this.logger.warn(`${provider.label} email webhook responded ${response.status}`);
      return false;
    }
    return true;
  }

  private async sendSmtp(message: EmailMessage): Promise<boolean> {
    const host = this.config.get<string>('notifications.smtpHost');
    const from = this.emailFrom();
    if (!host || !from) return false;

    await this.getTransporter().sendMail({
      from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    });
    return true;
  }

  private emailFrom(): string {
    return (
      this.config.get<string>('email.from') ||
      this.config.get<string>('notifications.smtpFrom') ||
      ''
    );
  }

  private getTransporter(): Transporter {
    if (!this.transporter) {
      const host = this.config.get<string>('notifications.smtpHost');
      const user = this.config.get<string>('notifications.smtpUser');
      this.transporter = nodemailer.createTransport({
        host,
        port: this.config.get<number>('notifications.smtpPort') ?? 587,
        secure: this.config.get<boolean>('notifications.smtpSecure') ?? false,
        ...(user
          ? {
              auth: {
                user,
                pass: this.config.get<string>('notifications.smtpPassword'),
              },
            }
          : {}),
      });
    }
    return this.transporter;
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Normalized provider list; unknown names are ignored and an empty list falls back to SMTP. */
export function emailProviders(configured: string | undefined): string[] {
  const providers = (configured ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return providers.length ? providers : ['smtp'];
}
