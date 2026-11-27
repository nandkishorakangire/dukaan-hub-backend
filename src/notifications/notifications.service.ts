import { Injectable } from '@nestjs/common';
import type { VerificationPurpose } from '../auth/verification-token';
import { EmailSenderProviderService } from '../auth/providers/email-sender.provider';
import type { PhoneOtpDelivery } from '../auth/providers/phone-otp.provider';
import { PhoneOtpProviderService } from '../auth/providers/phone-otp.provider';

/** Delivery is best-effort: code requests must succeed even when a gateway is down. */
@Injectable()
export class NotificationsService {
  constructor(
    private readonly emailSender: EmailSenderProviderService,
    private readonly phoneOtp: PhoneOtpProviderService,
  ) {}

  async sendEmailCode(email: string, code: string, purpose: VerificationPurpose): Promise<void> {
    await this.emailSender.sendVerificationCode(email, code, purpose);
  }

  async sendPasswordResetEmail(
    email: string,
    code: string,
    resetToken: string,
    expiresInMinutes: number,
  ): Promise<void> {
    await this.emailSender.sendPasswordReset(email, code, resetToken, expiresInMinutes);
  }

  async sendSmsCode(phone: string, code: string): Promise<PhoneOtpDelivery> {
    return this.phoneOtp.send(phone, code);
  }
}
