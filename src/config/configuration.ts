function csv(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Deployed web client; always allowed even when CORS_ORIGINS is overridden. */
const REQUIRED_CORS_ORIGINS = ['https://dukaanhub-seven.vercel.app'];

function resolveCorsOrigins(): string[] {
  const configured = (process.env.CORS_ORIGINS ?? '*')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  return Array.from(new Set([...configured, ...REQUIRED_CORS_ORIGINS]));
}

/** Joi accepts 1/yes/on, so config must normalize the same spellings. */
function bool(value: string | boolean | undefined, fallback = false): boolean {
  if (value === undefined || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const normalized = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n', 'off'].includes(normalized)) return false;
  return fallback;
}

function stringRecord(value: string | undefined): Record<string, string> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, item] of Object.entries(parsed)) {
      if (typeof item === 'string' && item.trim()) result[key] = item.trim();
    }
    return result;
  } catch {
    return {};
  }
}

export interface AppConfig {
  nodeEnv: string;
  port: number;
  databaseUrl: string;
  corsOrigins: string[];
  publicBaseUrl: string;
  uploadDir: string;
  maxUploadMb: number;
  payments: {
    webhookSecret: string;
    autoConfirm: boolean;
    freeDeliveryThreshold: number;
    deliveryFee: number;
    handlingFee: number;
    /** Added on top of the standard fee when the buyer picks fast delivery. */
    fastDeliveryFee: number;
    /** Pay-later settlements allowed per shopper per calendar month. */
    payLaterMonthlyLimit: number;
  };
  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessTtl: string;
    refreshTtl: string;
  };
  auth: {
    otpTtlMinutes: number;
    otpMaxAttempts: number;
    /** Local builds echo the OTP/reset token back so no SMS/email gateway is needed. */
    exposeCodes: boolean;
    resetTtlMinutes: number;
    googleClientId: string;
    /** All accepted Google OAuth audiences (Web, Android, iOS). */
    googleClientIds: string[];
    facebookAppId: string;
    facebookAppSecret: string;
    appleClientId: string;
    appleTeamId: string;
    appleKeyId: string;
    applePrivateKey: string;
    /** Comma-separated adapter order; each adapter falls back to the next on failure. */
    passwordProviders: string;
    phoneOtpProviders: string;
    firebaseWebApiKey: string;
    firebaseServiceAccountJson: string;
    firebaseRecaptchaToken: string;
    phoneEmailUrl: string;
    phoneEmailApiKey: string;
    phoneEmailClientId: string;
  };
  email: {
    providers: string;
    from: string;
    resendApiKey: string;
    bravoWebhookUrl: string;
    bravoWebhookToken: string;
  };
  notifications: {
    smtpHost: string;
    smtpPort: number;
    smtpSecure: boolean;
    smtpUser: string;
    smtpPassword: string;
    smtpFrom: string;
    fast2smsApiKey: string;
  };
  throttle: {
    ttl: number;
    limit: number;
  };
  /** HMAC key for short-lived ad tracking tokens included with public ad lists. */
  videoAnalytics: {
    signingSecret: string;
  };
  /** Public, unauthenticated client policy served to installed apps. */
  clientPolicy: {
    policyVersion: number;
    force: boolean;
    forceOtaUpdate: boolean;
    forceMessage: string;
    forceMessages: Record<string, string>;
    minAppVersion: string;
    minBuildVersion: string;
    minRuntimeVersion: string;
    expectedApiOrigin: string;
    expectedApiBaseUrl: string;
    expectedSocketOrigin: string;
    expectedAndroidPackage: string;
    expectedIosBundleId: string;
    androidStoreUrl: string;
    iosStoreUrl: string;
    fallbackDownloadUrl: string;
    webFallbackUrl: string;
    websiteUrl: string;
    downloadUrls: string[];
    preferDownloadUrls: boolean;
    discontinuedVersions: string[];
    policyUrls: string[];
  };
  /** Per-platform store release metadata served by the store-update adapter. */
  storeUpdate: {
    latestVersion: string;
    latestBuildVersion: string;
    force: boolean;
    message: string;
    androidStoreUrl: string;
    iosStoreUrl: string;
    downloadUrls: string[];
    pushWebhookUrl: string;
    pushWebhookToken: string;
  };
}

export default (): AppConfig => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? '',
  corsOrigins: resolveCorsOrigins(),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, ''),
  uploadDir: process.env.UPLOAD_DIR ?? 'uploads',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 5),
  payments: {
    webhookSecret: process.env.PAYMENT_WEBHOOK_SECRET ?? '',
    autoConfirm: bool(process.env.PAYMENTS_AUTO_CONFIRM),
    freeDeliveryThreshold: Number(process.env.FREE_DELIVERY_THRESHOLD ?? 199),
    deliveryFee: Number(process.env.DELIVERY_FEE ?? 25),
    handlingFee: Number(process.env.HANDLING_FEE ?? 2),
    fastDeliveryFee: Number(process.env.FAST_DELIVERY_FEE ?? 50),
    payLaterMonthlyLimit: Number(process.env.PAY_LATER_MONTHLY_LIMIT ?? 3),
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET ?? '',
    refreshSecret: process.env.JWT_REFRESH_SECRET ?? '',
    accessTtl: process.env.JWT_ACCESS_TTL ?? '15m',
    refreshTtl: process.env.JWT_REFRESH_TTL ?? '7d',
  },
  auth: {
    otpTtlMinutes: Number(process.env.OTP_TTL_MINUTES ?? 10),
    otpMaxAttempts: Number(process.env.OTP_MAX_ATTEMPTS ?? 5),
    exposeCodes: bool(
      process.env.AUTH_EXPOSE_CODES,
      (process.env.NODE_ENV ?? 'development') !== 'production',
    ),
    resetTtlMinutes: Number(process.env.PASSWORD_RESET_TTL_MINUTES ?? 30),
    googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
    googleClientIds: csv(process.env.GOOGLE_CLIENT_IDS),
    facebookAppId: process.env.FACEBOOK_APP_ID ?? '',
    facebookAppSecret: process.env.FACEBOOK_APP_SECRET ?? '',
    appleClientId: process.env.APPLE_CLIENT_ID ?? '',
    appleTeamId: process.env.APPLE_TEAM_ID ?? '',
    appleKeyId: process.env.APPLE_KEY_ID ?? '',
    applePrivateKey: process.env.APPLE_PRIVATE_KEY ?? '',
    passwordProviders: process.env.PASSWORD_PROVIDERS ?? 'firebase,local',
    phoneOtpProviders: process.env.PHONE_OTP_PROVIDERS ?? 'firebase,phone.email,fast2sms',
    firebaseWebApiKey: process.env.FIREBASE_WEB_API_KEY ?? '',
    firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '',
    firebaseRecaptchaToken: process.env.FIREBASE_RECAPTCHA_TOKEN ?? '',
    phoneEmailUrl: process.env.PHONE_EMAIL_OTP_URL ?? '',
    phoneEmailApiKey: process.env.PHONE_EMAIL_API_KEY ?? '',
    phoneEmailClientId: process.env.PHONE_EMAIL_CLIENT_ID ?? '',
  },
  email: {
    providers: process.env.EMAIL_PROVIDERS ?? 'resend,bravo,smtp',
    from: process.env.EMAIL_FROM ?? '',
    resendApiKey: process.env.RESEND_API_KEY ?? '',
    bravoWebhookUrl: process.env.BRAVO_EMAIL_WEBHOOK_URL ?? '',
    bravoWebhookToken: process.env.BRAVO_EMAIL_WEBHOOK_TOKEN ?? '',
  },
  notifications: {
    smtpHost: process.env.SMTP_HOST ?? '',
    smtpPort: Number(process.env.SMTP_PORT ?? 587),
    smtpSecure: bool(process.env.SMTP_SECURE),
    smtpUser: process.env.SMTP_USER ?? '',
    smtpPassword: process.env.SMTP_PASSWORD ?? '',
    smtpFrom: process.env.SMTP_FROM ?? '',
    fast2smsApiKey: process.env.FAST2SMS_API_KEY ?? '',
  },
  throttle: {
    ttl: Number(process.env.THROTTLE_TTL ?? 60),
    limit: Number(process.env.THROTTLE_LIMIT ?? 120),
  },
  videoAnalytics: {
    signingSecret: process.env.VIDEO_ANALYTICS_SIGNING_SECRET ?? '',
  },
  clientPolicy: {
    policyVersion: Number(process.env.CLIENT_POLICY_VERSION ?? 1),
    force: bool(process.env.CLIENT_POLICY_FORCE),
    forceOtaUpdate: bool(process.env.CLIENT_POLICY_FORCE_OTA_UPDATE),
    forceMessage: process.env.CLIENT_POLICY_FORCE_MESSAGE ?? '',
    forceMessages: stringRecord(process.env.CLIENT_POLICY_FORCE_MESSAGES_JSON),
    minAppVersion: process.env.CLIENT_POLICY_MIN_APP_VERSION ?? '',
    minBuildVersion: process.env.CLIENT_POLICY_MIN_BUILD_VERSION ?? '',
    minRuntimeVersion: process.env.CLIENT_POLICY_MIN_RUNTIME_VERSION ?? '',
    expectedApiOrigin: process.env.CLIENT_POLICY_EXPECTED_API_ORIGIN ?? '',
    expectedApiBaseUrl: process.env.CLIENT_POLICY_EXPECTED_API_BASE_URL ?? '',
    expectedSocketOrigin: process.env.CLIENT_POLICY_EXPECTED_SOCKET_ORIGIN ?? '',
    expectedAndroidPackage: process.env.CLIENT_POLICY_EXPECTED_ANDROID_PACKAGE ?? '',
    expectedIosBundleId: process.env.CLIENT_POLICY_EXPECTED_IOS_BUNDLE_ID ?? '',
    androidStoreUrl: process.env.CLIENT_POLICY_ANDROID_STORE_URL ?? '',
    iosStoreUrl: process.env.CLIENT_POLICY_IOS_STORE_URL ?? '',
    fallbackDownloadUrl: process.env.CLIENT_POLICY_FALLBACK_DOWNLOAD_URL ?? '',
    webFallbackUrl: process.env.CLIENT_POLICY_WEB_FALLBACK_URL ?? '',
    websiteUrl: process.env.CLIENT_POLICY_WEBSITE_URL ?? '',
    downloadUrls: csv(process.env.CLIENT_POLICY_DOWNLOAD_URLS),
    preferDownloadUrls: bool(process.env.CLIENT_POLICY_PREFER_DOWNLOAD_URLS),
    discontinuedVersions: csv(process.env.CLIENT_POLICY_DISCONTINUED_VERSIONS),
    policyUrls: csv(process.env.CLIENT_POLICY_URLS),
  },
  storeUpdate: {
    latestVersion: process.env.STORE_UPDATE_LATEST_VERSION ?? '',
    latestBuildVersion: process.env.STORE_UPDATE_LATEST_BUILD_VERSION ?? '',
    force: bool(process.env.STORE_UPDATE_FORCE),
    message: process.env.STORE_UPDATE_MESSAGE ?? '',
    androidStoreUrl: process.env.STORE_UPDATE_ANDROID_STORE_URL ?? '',
    iosStoreUrl: process.env.STORE_UPDATE_IOS_STORE_URL ?? '',
    downloadUrls: csv(process.env.STORE_UPDATE_DOWNLOAD_URLS),
    pushWebhookUrl: process.env.APP_UPDATE_PUSH_WEBHOOK_URL ?? '',
    pushWebhookToken: process.env.APP_UPDATE_PUSH_WEBHOOK_TOKEN ?? '',
  },
});
