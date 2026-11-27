import { Module } from '@nestjs/common';
import { EmailSenderProviderService } from './email-sender.provider';
import { FirebaseAdminProviderService } from './firebase-admin.provider';
import { PasswordProviderService } from './password.provider';
import { PhoneOtpProviderService } from './phone-otp.provider';
import { SocialProviderService } from './social.provider';

/** Pluggable verification/delivery adapters used by the auth and notification layers. */
@Module({
  providers: [
    PasswordProviderService,
    EmailSenderProviderService,
    FirebaseAdminProviderService,
    PhoneOtpProviderService,
    SocialProviderService,
  ],
  exports: [
    PasswordProviderService,
    EmailSenderProviderService,
    FirebaseAdminProviderService,
    PhoneOtpProviderService,
    SocialProviderService,
  ],
})
export class AuthProvidersModule {}
