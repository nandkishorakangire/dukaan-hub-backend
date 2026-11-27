import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FirebaseAdminProviderService } from './firebase-admin.provider';

export type PhoneOtpDelivery = {
  /** False when no configured sender actually accepted the message. */
  delivered: boolean;
  /** Provider reference needed to verify a code later (Firebase `sessionInfo`). */
  provider?: string;
  providerReference?: string;
};

type ProviderDelivery = Omit<PhoneOtpDelivery, 'delivered' | 'provider'>;

type PhoneOtpProvider = {
  name: string;
  send: (phone: string, code: string) => Promise<ProviderDelivery | undefined>;
};

/**
 * Sends SMS codes through server-side providers. Firebase phone auth is handled
 * by the client SDK and verified from its ID token, so it is not a sender here.
 */
@Injectable()
export class PhoneOtpProviderService {
  private readonly logger = new Logger(PhoneOtpProviderService.name);

  /** Register a sender here to add another server-side phone OTP channel. */
  private readonly senders: Record<string, (name: string) => PhoneOtpProvider> = {
    'phone.email': (name) => ({
      name,
      send: (phone, code) => this.sendPhoneEmail(phone, code),
    }),
    fast2sms: (name) => ({
      name,
      send: (phone, code) => this.sendFast2Sms(phone, code),
    }),
  };

  /** Backward-compatible names for already-configured deployments. */
  private readonly senderAliases: Record<string, string> = {
    phoneemail: 'phone.email',
    'phone-email': 'phone.email',
  };

  constructor(
    private readonly config: ConfigService,
    private readonly firebaseAdmin: FirebaseAdminProviderService,
  ) {}

  private providerNames(): string[] {
    const providers = (this.config.get<string>('auth.phoneOtpProviders') ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean);
    return providers.length ? providers : ['fast2sms'];
  }

  /**
   * Tells the app to use Firebase's phone SDK instead of a server-sent code.
   * The server must also be able to verify the resulting ID token, otherwise
   * advertising the client flow would strand the user with an unverifiable code.
   */
  firebaseClientEnabled(): boolean {
    return (
      this.providerNames().includes('firebase') &&
      Boolean(this.config.get<string>('auth.firebaseWebApiKey')) &&
      this.firebaseAdmin.isConfigured()
    );
  }

  async send(phone: string, code: string): Promise<PhoneOtpDelivery> {
    for (const name of this.providerNames()) {
      const provider = this.provider(name);
      if (!provider) continue;
      try {
        const delivery = await provider.send(phone, code);
        if (delivery) return { delivered: true, provider: provider.name, ...delivery };
        this.logger.warn(`Phone OTP provider ${provider.name} declined the request`);
      } catch (error) {
        this.logger.warn(`Phone OTP provider ${provider.name} failed: ${this.describe(error)}`);
      }
    }
    return { delivered: false };
  }

  private provider(name: string): PhoneOtpProvider | null {
    // Firebase phone auth is a client flow verified by ID token, not a sender.
    if (name === 'firebase') return null;
    const canonical = this.senderAliases[name] ?? name;
    const create = this.senders[canonical];
    return create ? create(canonical) : null;
  }

  /** Phone.Email does not publish a custom-code SMS API; use a configured HTTP endpoint. */
  private async sendPhoneEmail(phone: string, code: string): Promise<ProviderDelivery | undefined> {
    const url = this.config.get<string>('auth.phoneEmailUrl');
    if (!url) return undefined;

    const apiKey = this.config.get<string>('auth.phoneEmailApiKey');
    const clientId = this.config.get<string>('auth.phoneEmailClientId');
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({ phone, phone_number: phone, code, client_id: clientId }),
    });
    if (!response.ok) {
      this.logger.warn(`Phone.Email OTP webhook responded ${response.status}`);
      return undefined;
    }
    return {};
  }

  private async sendFast2Sms(phone: string, code: string): Promise<ProviderDelivery | undefined> {
    const apiKey = this.config.get<string>('notifications.fast2smsApiKey');
    if (!apiKey) return undefined;

    const ttl = this.config.get<number>('auth.otpTtlMinutes') ?? 10;
    const message = `Your DukaanHub verification code is ${code}. It expires in ${ttl} minutes.`;
    const url =
      'https://www.fast2sms.com/dev/bulkV2' +
      `?route=q&message=${encodeURIComponent(message)}&numbers=${encodeURIComponent(phone)}`;
    const response = await fetch(url, { headers: { Authorization: apiKey } });
    if (!response.ok) {
      this.logger.warn(`Fast2SMS responded ${response.status}`);
      return undefined;
    }
    const body = (await response.json().catch(() => null)) as { return?: boolean } | null;
    return body?.return === false ? undefined : {};
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}
