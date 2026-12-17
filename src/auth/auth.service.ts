import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { JwtPayload } from '../common/types/authenticated-user';
import { composeName } from '../common/utils/name';
import { normalizePhone, phoneAccountEmail } from '../common/utils/phone';
import { NotificationsService } from '../notifications/notifications.service';
import { FirebaseAdminProviderService } from './providers/firebase-admin.provider';
import { PasswordProviderService } from './providers/password.provider';
import { PhoneOtpProviderService } from './providers/phone-otp.provider';
import { SocialProviderName, SocialProviderService } from './providers/social.provider';
import { CaptchaService } from './captcha.service';
import { DbService } from '../db/db.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { PublicUser } from '../users/user.select';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { LinkPhoneDto, RequestOtpDto, VerifyOtpDto } from './dto/otp.dto';
import { ForgotPasswordDto, ResetPasswordDto } from './dto/password.dto';
import { RegisterDto } from './dto/register.dto';
import { SocialChallengeDto, SocialLoginDto } from './dto/social.dto';
import { RequestVerificationDto, VerifyVerificationDto } from './dto/verification.dto';
import {
  normalizeVerificationTarget,
  signVerificationToken,
  VerificationChannel,
  VerificationPurpose,
  verifyVerificationToken,
} from './verification-token';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
}

export interface AuthResponse extends AuthTokens {
  user: PublicUser;
}

export interface OtpAuthResponse extends AuthResponse {
  /** True when the phone number had no account and one was just created. */
  created: boolean;
  /** True when the account still needs a name before shopping. */
  needs_profile: boolean;
}

/** Existing sign-in/profile/reset purposes are unchanged; verification codes use their own prefix. */
type OtpPurpose =
  'signin' | 'profile' | 'reset' | `verify:${VerificationChannel}:${VerificationPurpose}`;

type VerificationDelivery = Awaited<ReturnType<NotificationsService['sendSmsCode']>>;

/** Add a new verification channel by registering one of these strategies. */
type VerificationChannelStrategy = {
  channel: VerificationChannel;
  normalizeTarget(target: string): string;
  validatePurpose(purpose: VerificationPurpose): void;
  send(
    target: string,
    code: string,
    purpose: VerificationPurpose,
  ): Promise<VerificationDelivery | undefined>;
  requiresDelivery: boolean;
};

/** A phone sign-up without a name keeps this placeholder until the profile is completed. */
function isPlaceholderName(name: string): boolean {
  return !name.trim() || /^Shopper \d{4}$/.test(name.trim());
}

const SOCIAL_CHALLENGE_TTL_SECONDS = 10 * 60;

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly passwords: PasswordProviderService,
    private readonly phoneOtp: PhoneOtpProviderService,
    private readonly firebaseAdmin: FirebaseAdminProviderService,
    private readonly social: SocialProviderService,
    private readonly captcha: CaptchaService,
    private readonly campaigns: CampaignsService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthResponse> {
    await this.captcha.assertValid(dto.captchaToken);
    const email = normalizeVerificationTarget('email', dto.email);
    await verifyVerificationToken(this.jwt, this.config, dto.email_verification_token, {
      target: email,
      channel: 'email',
      purpose: 'signup',
    });

    const phone = dto.phone ? normalizeVerificationTarget('phone', dto.phone) : undefined;
    if (phone) {
      if (!dto.phone_verification_token) {
        throw new BadRequestException(
          'A phone verification token is required when a phone number is supplied',
        );
      }
      await verifyVerificationToken(this.jwt, this.config, dto.phone_verification_token, {
        target: phone,
        channel: 'phone',
        purpose: 'signup',
      });
    }

    const existing = await this.users.findByEmail(email);
    if (existing) throw new ConflictException('An account with this email already exists');

    if (phone) {
      const owner = await this.users.findByPhone(phone);
      if (owner) {
        throw new ConflictException('This mobile number is linked to another account');
      }
    }

    const { passwordHash, firebaseUid } = await this.passwords.register(email, dto.password);
    const user = await this.users.create({
      name: composeName({
        first_name: dto.first_name,
        middle_name: dto.middle_name,
        last_name: dto.last_name,
      }),
      first_name: dto.first_name,
      middle_name: dto.middle_name,
      last_name: dto.last_name,
      email,
      password_hash: passwordHash,
      firebase_uid: firebaseUid ?? null,
      phone,
    });

    const response = { user, ...(await this.issueTokens(user)) };
    await this.campaigns.recordAuthEvent('signup', user.id, dto.attribution).catch(() => undefined);
    return response;
  }

  async login(dto: LoginDto): Promise<AuthResponse> {
    // Captcha intentionally disabled for login for now.
    // await this.captcha.assertValid(dto.captchaToken);
    const user = await this.users.findByEmail(dto.email);
    if (!user) throw new UnauthorizedException('Invalid email or password');
    if (user.is_disabled) throw new UnauthorizedException('Account is disabled');
    if (!user.password_hash) {
      throw new UnauthorizedException('This account uses phone or social sign-in');
    }

    const passwordCheck = await this.passwords.verify(
      dto.email,
      dto.password,
      user.password_hash,
      user.firebase_uid,
    );
    if (!passwordCheck.valid) throw new UnauthorizedException('Invalid email or password');

    const publicUser = await this.users.getById(user.id);
    const response = { user: publicUser, ...(await this.issueTokens(publicUser)) };
    await this.campaigns.recordAuthEvent('login', publicUser.id, dto.attribution).catch(() => undefined);
    return response;
  }

  async refresh(refreshToken: string): Promise<AuthResponse> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>('jwt.refreshSecret'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const record = await this.db.findOne('refreshToken', {
      where: { token_hash: this.hashToken(refreshToken) },
    });
    if (!record || record.revoked_at || record.expires_at.getTime() <= Date.now()) {
      throw new UnauthorizedException('Refresh token has been revoked');
    }
    if (record.user_id !== payload.sub) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.users.findById(payload.sub);
    if (!user) throw new UnauthorizedException('Account no longer exists');
    if ((user as any).is_disabled) throw new UnauthorizedException('Account is disabled');

    // Rotate atomically: only one caller may claim a given refresh token.
    const claimed = await this.db.updateMany('refreshToken', {
      where: { id: record.id, revoked_at: null },
      data: { revoked_at: new Date() },
    });
    if (claimed.count !== 1) {
      throw new UnauthorizedException('Refresh token has been revoked');
    }

    return { user, ...(await this.issueTokens(user)) };
  }

  async logout(refreshToken: string): Promise<{ success: true }> {
    await this.db.updateMany('refreshToken', {
      where: { token_hash: this.hashToken(refreshToken), revoked_at: null },
      data: { revoked_at: new Date() },
    });
    return { success: true };
  }

  async getAuthenticatedUser(id: string) {
    const user = await this.users.findById(id);
    if (!user) throw new UnauthorizedException('Account no longer exists');
    if ((user as any).is_disabled) throw new UnauthorizedException('Account is disabled');
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      roles: user.roles?.length ? user.roles : [user.role],
    };
  }

  /** Verifies a bearer token presented during a Socket.IO handshake. */
  async verifyAccessToken(token: string) {
    try {
      const payload = await this.jwt.verifyAsync<JwtPayload>(token, {
        secret: this.config.getOrThrow<string>('jwt.accessSecret'),
      });
      if (payload.type !== 'access') throw new Error('Wrong token type');
      return await this.getAuthenticatedUser(payload.sub);
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Phone OTP                                                           */
  /* ------------------------------------------------------------------ */

  async requestOtp(dto: RequestOtpDto) {
    await this.captcha.assertValid(dto.captchaToken);
    const phone = normalizePhone(dto.phone);
    if (!/^[6-9]\d{9}$/.test(phone)) {
      throw new BadRequestException('Enter a valid 10-digit mobile number');
    }
    const purpose = dto.purpose ?? 'signin';
    const expiresIn = this.otpTtlSeconds();
    // Firebase owns SMS delivery and verification in this mode; sending a second
    // server code would confuse the user and cost an extra message.
    const firebaseClient = !dto.force_sms && this.phoneOtp.firebaseClientEnabled();

    // Only the freshest code should work; clear anything still pending.
    await this.db.deleteMany('otpCode', {
      where: { phone, purpose, consumed_at: null },
    });

    let code: string | undefined;
    if (!firebaseClient) {
      code = this.newOtpCode();
      const delivery = await this.notifications.sendSmsCode(phone, code);
      if (!delivery.delivered && !this.exposeCodes()) {
        throw new ServiceUnavailableException(
          'We could not send a code right now. Please try again shortly.',
        );
      }
      await this.db.create('otpCode', {
        data: {
          phone,
          purpose,
          code_hash: this.hashOtp(phone, purpose, code),
          expires_at: new Date(Date.now() + expiresIn * 1000),
          ...(delivery.provider ? { provider: delivery.provider } : {}),
          ...(delivery.providerReference
            ? { provider_reference: delivery.providerReference }
            : {}),
        } as never,
      });
    }

    return {
      phone,
      purpose,
      expires_in: expiresIn,
      firebase_client: firebaseClient,
      ...(code && this.exposeCodes() ? { code } : {}),
    };
  }

  private async verifyPhoneCredential(
    phone: string,
    purpose: OtpPurpose,
    code?: string,
    firebaseIdToken?: string,
  ): Promise<void> {
    if (code && firebaseIdToken) {
      throw new BadRequestException('Provide either a code or a Firebase token, not both');
    }
    if (firebaseIdToken) {
      if (!this.firebaseAdmin.isConfigured()) {
        throw new UnauthorizedException('Firebase phone verification is not configured');
      }
      const identity = await this.firebaseAdmin.verifyIdToken(firebaseIdToken);
      const identityPhone = identity?.phoneNumber
        ? normalizePhone(identity.phoneNumber)
        : undefined;
      if (!identity || identityPhone !== phone) {
        throw new UnauthorizedException('Firebase could not verify this phone number');
      }
      return;
    }
    if (!code) throw new BadRequestException('Provide a verification code');
    await this.consumeOtp(phone, purpose, code);
  }

  async verifyOtp(dto: VerifyOtpDto): Promise<OtpAuthResponse> {
    const phone = normalizePhone(dto.phone);
    const name = dto.name?.trim();
    await this.verifyPhoneCredential(phone, 'signin', dto.code, dto.firebase_id_token);

    let user: PublicUser | null = await this.users.findByPhone(phone);
    let created = false;

    if (!user) {
      const createdUser = await this.users.create({
        name: name || `Shopper ${phone.slice(-4)}`,
        email: phoneAccountEmail(phone),
        phone,
        password_hash: null,
      });
      user = await this.users.getById(createdUser.id);
      created = true;
    } else if (name && isPlaceholderName(user.name)) {
      await this.users.update(user.id, { name });
      user = await this.users.findByPhone(phone);
    }

    const publicUser = await this.users.getById(user!.id);
    return {
      user: publicUser,
      created,
      needs_profile: isPlaceholderName(publicUser.name),
      ...(await this.issueTokens(publicUser)),
    };
  }

  /** Adds a verified mobile number to an authenticated account. */
  async linkPhone(userId: string, dto: LinkPhoneDto): Promise<PublicUser> {
    const phone = normalizePhone(dto.phone);
    await this.verifyPhoneCredential(phone, 'profile', dto.code, dto.firebase_id_token);

    const owner = await this.users.findByPhone(phone);
    if (owner && owner.id !== userId) {
      throw new ConflictException('This mobile number is linked to another account');
    }

    return this.users.setPhone(userId, phone);
  }

  /* ------------------------------------------------------------------ */
  /* Email / phone verification                                          */
  /* ------------------------------------------------------------------ */

  async requestVerification(dto: RequestVerificationDto) {
    const channel = this.verificationChannel(dto.channel);
    const target = channel.normalizeTarget(dto.target);
    channel.validatePurpose(dto.purpose);
    const purpose = `verify:${dto.channel}:${dto.purpose}` as const;
    const expiresIn = this.otpTtlSeconds();
    const code = this.newOtpCode();
    const delivery = await channel.send(target, code, dto.purpose);
    if (channel.requiresDelivery && !delivery?.delivered && !this.exposeCodes()) {
      throw new ServiceUnavailableException(
        'We could not send a code right now. Please try again shortly.',
      );
    }

    await this.db.deleteMany('otpCode', { where: { phone: target, purpose, consumed_at: null } });
    await this.db.create('otpCode', {
      data: {
        phone: target,
        purpose,
        code_hash: this.hashOtp(target, purpose, code),
        expires_at: new Date(Date.now() + expiresIn * 1000),
        ...(delivery?.provider ? { provider: delivery.provider } : {}),
        ...(delivery?.providerReference ? { provider_reference: delivery.providerReference } : {}),
      } as never,
    });

    return {
      target,
      channel: dto.channel,
      purpose: dto.purpose,
      expires_in: expiresIn,
      ...(this.exposeCodes() ? { code } : {}),
    };
  }

  async verifyVerification(dto: VerifyVerificationDto) {
    const channel = this.verificationChannel(dto.channel);
    const target = channel.normalizeTarget(dto.target);
    channel.validatePurpose(dto.purpose);
    const purpose = `verify:${dto.channel}:${dto.purpose}` as const;
    await this.consumeOtp(target, purpose, dto.code);

    const verification_token = await signVerificationToken(this.jwt, this.config, {
      target,
      channel: dto.channel,
      purpose: dto.purpose,
    });

    return {
      verified: true as const,
      verification_token,
      target,
      channel: dto.channel,
      purpose: dto.purpose,
    };
  }

  /* ------------------------------------------------------------------ */
  /* Password reset                                                      */
  /* ------------------------------------------------------------------ */

  /**
   * Always answers the same way: a valid email either receives a reset message
   * or silently does nothing. This avoids revealing which addresses are registered.
   */
  async forgotPassword(dto: ForgotPasswordDto) {
    const email = dto.email.toLowerCase().trim();
    const expiresIn = this.resetTtlSeconds();
    const user = await this.users.findByEmail(email);
    const eligible = Boolean(user?.password_hash);

    let code: string | undefined;
    let resetToken: string | undefined;
    if (user && eligible) {
      code = this.newOtpCode();
      const expiresAt = new Date(Date.now() + expiresIn * 1000);

      await this.db.deleteMany('otpCode', {
        where: { phone: email, purpose: 'reset', consumed_at: null },
      });
      await this.db.create('otpCode', {
        data: {
          phone: email,
          purpose: 'reset',
          code_hash: this.hashOtp(email, 'reset', code),
          expires_at: expiresAt,
        },
      });

      resetToken = randomBytes(32).toString('hex');
      await this.db.updateMany('passwordResetToken', {
        where: { user_id: user.id, used_at: null },
        data: { used_at: new Date() },
      });
      await this.db.create('passwordResetToken', {
        data: {
          user_id: user.id,
          token_hash: this.hashToken(resetToken),
          expires_at: expiresAt,
        },
      });

      await this.notifications.sendPasswordResetEmail(
        email,
        code,
        resetToken,
        Math.floor(expiresIn / 60),
      );
    }

    return {
      success: true,
      expires_in: expiresIn,
      ...(eligible && code && resetToken && this.exposeCodes()
        ? { code, reset_token: resetToken }
        : {}),
    };
  }

  async resetPassword(dto: ResetPasswordDto): Promise<{ success: true }> {
    let userId: string;

    if (dto.token) {
      const record = await this.db.findOne('passwordResetToken', {
        where: { token_hash: this.hashToken(dto.token) },
      });
      if (!record || record.used_at || record.expires_at.getTime() <= Date.now()) {
        throw new BadRequestException('This reset link has expired. Request a new one.');
      }
      const claimed = await this.db.updateMany('passwordResetToken', {
        where: { id: record.id, used_at: null, expires_at: { gt: new Date() } },
        data: { used_at: new Date() },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('This reset link has expired. Request a new one.');
      }
      userId = record.user_id;
    } else {
      if (!dto.email || !dto.code) {
        throw new BadRequestException('Provide the emailed code or a reset token');
      }
      const email = dto.email.toLowerCase().trim();
      await this.consumeOtp(email, 'reset', dto.code);
      const user = await this.users.findByEmail(email);
      if (!user) throw new NotFoundException('No account found with this email');
      userId = user.id;
    }

    const account = await this.db.findOne('user', {
      where: { id: userId },
      select: { email: true, firebase_uid: true },
    });
    if (!account) throw new NotFoundException('No account found for this reset request');

    // Mirror the new password into Firebase before committing the local hash so
    // the two stores cannot drift on a partial failure.
    await this.passwords.setPassword(account.email, dto.password, account.firebase_uid);
    const passwordHash = await this.passwords.hash(dto.password);
    await this.users.setPasswordHash(userId, passwordHash);

    // Sign out every existing session so the old password cannot be replayed.
    await this.db.updateMany('refreshToken', {
      where: { user_id: userId, revoked_at: null },
      data: { revoked_at: new Date() },
    });

    return { success: true };
  }

  /* ------------------------------------------------------------------ */
  /* Social sign-in                                                      */
  /* ------------------------------------------------------------------ */

  /** Issues a nonce the client cannot choose; only its hash is stored. */
  async createSocialChallenge(dto: SocialChallengeDto) {
    const now = new Date();
    const nonce = createHash('sha256').update(randomBytes(32)).digest('hex');
    const nonceHash = createHash('sha256').update(nonce).digest('hex');
    await this.db.deleteMany('socialAuthChallenge', {
      where: {
        OR: [{ expires_at: { lte: now } }, { consumed_at: { not: null } }],
      },
    });
    const challenge = await this.db.create('socialAuthChallenge', {
      data: {
        provider: dto.provider,
        nonce_hash: nonceHash,
        expires_at: new Date(now.getTime() + SOCIAL_CHALLENGE_TTL_SECONDS * 1000),
      },
    });
    return {
      challenge_id: challenge.id,
      nonce,
      expires_in: SOCIAL_CHALLENGE_TTL_SECONDS,
    };
  }

  /** Reads an unused challenge without burning it; verification may still fail. */
  private async peekSocialChallenge(
    challengeId: string,
    provider: SocialProviderName,
  ): Promise<string> {
    const label = this.social.label(provider);
    if (!challengeId) throw new BadRequestException(`A ${label} sign-in challenge is required`);
    const challenge = await this.db.findFirst('socialAuthChallenge', {
      where: { id: challengeId, provider, consumed_at: null, expires_at: { gt: new Date() } },
      select: { nonce_hash: true },
    });
    if (!challenge) throw new BadRequestException(`${label} sign-in expired. Try again.`);
    return challenge.nonce_hash;
  }

  /** Claims the challenge only after the provider credential has been verified. */
  private async claimSocialChallenge(
    challengeId: string,
    provider: SocialProviderName,
  ): Promise<void> {
    const label = this.social.label(provider);
    const claimed = await this.db.updateMany('socialAuthChallenge', {
      where: { id: challengeId, provider, consumed_at: null, expires_at: { gt: new Date() } },
      data: { consumed_at: new Date() },
    });
    if (claimed.count !== 1) {
      throw new BadRequestException(`${label} sign-in expired. Try again.`);
    }
  }

  async socialLogin(dto: SocialLoginDto): Promise<OtpAuthResponse> {
    // Provider-specific validation, code exchange and nonce selection live in
    // the social provider adapters; the core service only orchestrates the flow.
    const prepared = await this.social.prepare(
      {
        provider: dto.provider,
        idToken: dto.id_token,
        code: dto.code,
        codeVerifier: dto.code_verifier,
        clientId: dto.client_id,
        redirectUri: dto.redirect_uri,
        fullName: dto.full_name,
        nonce: dto.nonce,
        challengeId: dto.challenge_id,
      },
      {
        peekChallenge: (provider) => this.peekSocialChallenge(dto.challenge_id ?? '', provider),
      },
    );

    const profile = await this.social.verify(prepared.credential, prepared.expectedNonceHash);

    if (prepared.challengeId) {
      await this.claimSocialChallenge(prepared.challengeId, prepared.credential.provider);
    }

    let user = await this.users.findByOAuth(profile.provider, profile.subject);
    let created = false;

    if (!user) {
      // Apple hides the email on repeat logins; returning users are found by `sub` above.
      const email = profile.email;
      if (!email) {
        throw new UnauthorizedException('The sign-in provider did not return an email address');
      }
      const byEmail = await this.users.findByEmail(email);
      if (byEmail) {
        if (
          byEmail.oauth_provider &&
          (byEmail.oauth_provider !== profile.provider || byEmail.oauth_subject !== profile.subject)
        ) {
          throw new ConflictException('This email is already linked to a different sign-in method');
        }
        user = await this.users.linkOAuth(
          byEmail.id,
          profile.provider,
          profile.subject,
          profile.avatarUrl,
        );
      } else {
        user = await this.users.create({
          name: profile.name,
          email,
          avatar_url: profile.avatarUrl ?? null,
          oauth_provider: profile.provider,
          oauth_subject: profile.subject,
        });
        created = true;
      }
    }

    if (!user) throw new UnauthorizedException('Unable to resolve social account');
    const publicUser = await this.users.getById(user.id);
    const response = {
      user: publicUser,
      created,
      needs_profile: isPlaceholderName(publicUser.name),
      ...(await this.issueTokens(publicUser)),
    };
    await this.campaigns
      .recordAuthEvent(created ? 'signup' : 'login', publicUser.id, dto.attribution)
      .catch(() => undefined);
    return response;
  }

  /* ------------------------------------------------------------------ */
  /* Helpers                                                             */
  /* ------------------------------------------------------------------ */

  private async consumeOtp(target: string, purpose: OtpPurpose, code: string): Promise<void> {
    const now = new Date();
    const record = await this.db.findFirst('otpCode', {
      where: { phone: target, purpose, consumed_at: null, expires_at: { gt: now } },
      orderBy: { created_at: 'desc' },
    });
    if (!record) {
      throw new BadRequestException('That code has expired. Request a new one.');
    }

    const maxAttempts = this.config.get<number>('auth.otpMaxAttempts') ?? 5;
    if (record.attempts >= maxAttempts) {
      throw new ForbiddenException('Too many incorrect attempts. Request a new code.');
    }

    if (this.safeEqual(record.code_hash, this.hashOtp(target, purpose, code))) {
      // Conditional claim: a concurrent verifier cannot consume the same code.
      const claimed = await this.db.updateMany('otpCode', {
        where: { id: record.id, consumed_at: null, expires_at: { gt: now } },
        data: { consumed_at: now, attempts: { increment: 1 } },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('That code was already used. Request a new one.');
      }
      return;
    }

    const attempted = await this.db.updateMany('otpCode', {
      where: { id: record.id, consumed_at: null },
      data: { attempts: { increment: 1 } },
    });
    if (attempted.count !== 1) {
      throw new BadRequestException('That code has expired. Request a new one.');
    }
    if (record.attempts + 1 >= maxAttempts) {
      throw new ForbiddenException('Too many incorrect attempts. Request a new code.');
    }
    throw new BadRequestException('That code is not correct');
  }

  /**
   * Channel adapters keep target normalization, purpose rules and delivery
   * behavior together. Adding an email/phone-style provider means registering
   * one strategy here; verification storage and OTP consumption stay shared.
   */
  private verificationChannel(channel: VerificationChannel): VerificationChannelStrategy {
    if (channel === 'phone') {
      return {
        channel,
        normalizeTarget: (target) => {
          const phone = normalizeVerificationTarget('phone', target);
          if (!/^[6-9]\d{9}$/.test(phone)) {
            throw new BadRequestException('Enter a valid 10-digit mobile number');
          }
          return phone;
        },
        validatePurpose: (purpose) => {
          if (purpose !== 'signup') {
            throw new BadRequestException('Phone verification is only available for sign-up');
          }
        },
        send: (target, code) => this.notifications.sendSmsCode(target, code),
        requiresDelivery: true,
      };
    }

    return {
      channel,
      normalizeTarget: (target) => {
        const email = normalizeVerificationTarget('email', target);
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          throw new BadRequestException('Enter a valid email address');
        }
        return email;
      },
      validatePurpose: () => undefined,
      send: async (target, code, purpose) => {
        await this.notifications.sendEmailCode(target, code, purpose);
        return undefined;
      },
      requiresDelivery: false,
    };
  }

  private newOtpCode(): string {
    return String(randomInt(100000, 1000000));
  }

  private hashOtp(target: string, purpose: OtpPurpose, code: string): string {
    const secret =
      this.config.get<string>('auth.otpSecret') || this.config.getOrThrow<string>('jwt.accessSecret');
    return createHmac('sha256', secret).update(`${purpose}:${target}:${code}`).digest('hex');
  }

  private otpTtlSeconds(): number {
    return (this.config.get<number>('auth.otpTtlMinutes') ?? 10) * 60;
  }

  private resetTtlSeconds(): number {
    return (this.config.get<number>('auth.resetTtlMinutes') ?? 30) * 60;
  }

  private exposeCodes(): boolean {
    return this.config.get<boolean>('auth.exposeCodes') === true;
  }

  private safeEqual(a: string, b: string): boolean {
    const bufferA = Buffer.from(a, 'hex');
    const bufferB = Buffer.from(b, 'hex');
    return bufferA.length === bufferB.length && timingSafeEqual(bufferA, bufferB);
  }

  private async issueTokens(user: {
    id: string;
    email: string;
    role: Role;
    roles: Role[];
  }): Promise<AuthTokens> {
    const accessSecret = this.config.getOrThrow<string>('jwt.accessSecret');
    const refreshSecret = this.config.getOrThrow<string>('jwt.refreshSecret');
    const accessTtl = this.config.getOrThrow<string>('jwt.accessTtl');
    const refreshTtl = this.config.getOrThrow<string>('jwt.refreshTtl');
    const jti = randomUUID();

    const basePayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      roles: user.roles,
    };
    const accessToken = await this.jwt.signAsync(
      { ...basePayload, type: 'access', jti },
      { secret: accessSecret, expiresIn: accessTtl as never },
    );
    const refreshToken = await this.jwt.signAsync(
      { ...basePayload, type: 'refresh', jti },
      { secret: refreshSecret, expiresIn: refreshTtl as never },
    );

    const decoded = this.jwt.decode(refreshToken) as { exp: number };
    await this.db.create('refreshToken', {
      data: {
        user_id: user.id,
        token_hash: this.hashToken(refreshToken),
        expires_at: new Date(decoded.exp * 1000),
      },
    });

    const accessDecoded = this.jwt.decode(accessToken) as { exp: number };
    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: Math.max(0, accessDecoded.exp - Math.floor(Date.now() / 1000)),
    };
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
