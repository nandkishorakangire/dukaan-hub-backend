import { resolve } from 'node:path';
import { resolveDatabaseUrl, resolveDirectDatabaseUrl } from './database-url';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const {
  MONITOR_LOCAL_DATABASE_URL,
  ADMIN_PERSONAL_LOCAL_DATABASE_URL,
  MONITOR_VERCEL_DATABASE_URL,
  ADMIN_PERSONAL_VERCEL_DATABASE_URL,
}: {
  MONITOR_LOCAL_DATABASE_URL: string;
  ADMIN_PERSONAL_LOCAL_DATABASE_URL: string;
  MONITOR_VERCEL_DATABASE_URL: string;
  ADMIN_PERSONAL_VERCEL_DATABASE_URL: string;
} = require('./db-defaults.js');

function csv(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Deployed web client; always allowed even when CORS_ORIGINS is overridden. */
const REQUIRED_CORS_ORIGINS = ['https://dukaanhub-web.vercel.app'];

/**
 * Redirect URIs known to this app. Anything else must be added through
 * GOOGLE_REDIRECT_URIS so a client cannot exchange a code for an unrelated URI.
 */
const DEFAULT_GOOGLE_REDIRECT_URIS = [
  'https://dukaanhub-web.vercel.app/auth/google/callback',
  'http://localhost:8081/auth/google/callback',
  'http://127.0.0.1:8081/auth/google/callback',
  'com.dukaanhub.app:/oauth2redirect',
];

function resolveGoogleRedirectUris(): string[] {
  return Array.from(
    new Set([...DEFAULT_GOOGLE_REDIRECT_URIS, ...csv(process.env.GOOGLE_REDIRECT_URIS)]),
  );
}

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
  directDatabaseUrl: string;
  corsOrigins: string[];
  publicBaseUrl: string;
  uploadDir: string;
  maxUploadMb: number;
  storage: {
    driver: 'local' | 's3' | 'r2' | 'b2' | 'supabase' | 'gcs' | 'uploadthing';
    localRoot: string;
    privateAccessTtlSeconds: number;
    cleanupIntervalMinutes: number;
    s3: {
      bucket: string;
      region: string;
      endpoint: string;
      accessKeyId: string;
      secretAccessKey: string;
      forcePathStyle: boolean;
      publicBaseUrl: string;
      prefix: string;
      setObjectAcl: boolean;
    };
    gcs: {
      bucket: string;
      projectId: string;
      clientEmail: string;
      privateKey: string;
      publicBaseUrl: string;
      prefix: string;
    };
    uploadthing: {
      token: string;
      appId: string;
      publicBaseUrl: string;
    };
  };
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
    razorpayKeyId: string;
    razorpayKeySecret: string;
    razorpayWebhookSecret: string;
  };
  internal: {
    /** Shared secret for /internal/v1/* service-to-service calls. */
    serviceKey: string;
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
    /** Separate from the JWT secret so key rotation does not invalidate live codes. */
    otpSecret: string;
    /** Only local/test builds may echo the OTP/reset token back to the client. */
    exposeCodes: boolean;
    resetTtlMinutes: number;
    googleClientId: string;
    /** All accepted Google OAuth audiences (Web, Android, iOS). */
    googleClientIds: string[];
    /** Web client that needs a server-held secret for code exchange. */
    googleWebClientId: string;
    /** Server-only secret for GOOGLE_WEB_CLIENT_ID. Never exposed to the app. */
    googleWebClientSecret: string;
    /** Allowed redirect URIs for authorization-code exchange. */
    googleRedirectUris: string[];
    appleClientId: string;
    /** Comma-separated adapter order; each adapter falls back to the next on failure. */
    passwordProviders: string;
    phoneOtpProviders: string;
    firebaseWebApiKey: string;
    firebaseServiceAccountJson: string;
    captchaProvider: string;
    recaptchaSecretKey: string;
    recaptchaMinScore: number;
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
  /** Frontend Jest suite exposed through the /monitor automated-testing tab. */
  automatedTesting: {
    projectPath: string;
    timeoutMs: number;
  };
  /** Admin-only server shell for /monitor dashboard. Disabled by default. */
  monitorShell: {
    enabled: boolean;
    timeoutMs: number;
    maxOutputKb: number;
    allowed: string[];
  };
  /** Separate monitor auth DB + auth settings. */
  monitorAuth: {
    databaseUrl: string;
    primaryDatabaseUrl: string;
    localDatabaseUrl: string;
    jwtSecret: string;
    jwtExpiresIn: string;
    refreshExpiresDays: number;
    bootstrapSystemAdminEmail: string;
    bootstrapSystemAdminPassword: string;
    bootstrapSystemAdminName: string;
  };
  /** Separate admin-personal DB (future-use personal vault/profile data unrelated to DukaanHub app data). */
  adminPersonal: {
    databaseUrl: string; // primary (backward compat)
    primaryDatabaseUrl: string;
    localDatabaseUrl: string;
    replicaDatabaseUrl: string;
    replicaEnabled: boolean;
    syncIntervalMinutes: number; // fallback interval (0 disables)
    syncDailyEnabled: boolean;
    syncDailyHour: number;
    syncDailyMinute: number;
    syncWatcherIntervalSeconds: number;
    syncMaxRetries: number;
    syncRetryDelayMs: number;
    syncManualRateLimitPerMinute: number;
    useDbGateway: boolean;
    dbGatewayUrl: string;
    dbGatewayToken: string;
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
  legal: {
    privacyPolicyUrl: string;
    privacyPolicyContent: string;
    privacyPolicyUpdatedAt: string;
    termsUrl: string;
    termsContent: string;
    termsUpdatedAt: string;
  };
}

export default (): AppConfig => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: resolveDatabaseUrl(),
  directDatabaseUrl: resolveDirectDatabaseUrl(),
  corsOrigins: resolveCorsOrigins(),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, ''),
  uploadDir: process.env.UPLOAD_DIR ?? 'uploads',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 5),
  storage: {
    driver: (['local', 's3', 'r2', 'b2', 'supabase', 'gcs', 'uploadthing'] as const).includes(process.env.STORAGE_DRIVER as any)
      ? (process.env.STORAGE_DRIVER as 'local' | 's3' | 'r2' | 'b2' | 'supabase' | 'gcs' | 'uploadthing')
      : 'local',
    localRoot: process.env.STORAGE_LOCAL_ROOT ?? '',
    privateAccessTtlSeconds: Number(process.env.STORAGE_PRIVATE_ACCESS_TTL_SECONDS ?? 300),
    cleanupIntervalMinutes: Number(process.env.STORAGE_CLEANUP_INTERVAL_MINUTES ?? 0),
    s3: {
      bucket: process.env.STORAGE_S3_BUCKET ?? '',
      region: process.env.STORAGE_S3_REGION ?? '',
      endpoint: process.env.STORAGE_S3_ENDPOINT ?? '',
      accessKeyId: process.env.STORAGE_S3_ACCESS_KEY_ID ?? '',
      secretAccessKey: process.env.STORAGE_S3_SECRET_ACCESS_KEY ?? '',
      forcePathStyle: bool(process.env.STORAGE_S3_FORCE_PATH_STYLE),
      publicBaseUrl: (process.env.STORAGE_S3_PUBLIC_BASE_URL ?? '').replace(/\/$/, ''),
      prefix: (process.env.STORAGE_S3_PREFIX ?? '').replace(/^\/+|\/+$/g, ''),
      setObjectAcl: bool(process.env.STORAGE_S3_SET_OBJECT_ACL),
    },
    gcs: {
      bucket: process.env.STORAGE_GCS_BUCKET ?? '',
      projectId: process.env.STORAGE_GCS_PROJECT_ID ?? '',
      clientEmail: process.env.STORAGE_GCS_CLIENT_EMAIL ?? '',
      privateKey: (process.env.STORAGE_GCS_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'),
      publicBaseUrl: (process.env.STORAGE_GCS_PUBLIC_BASE_URL ?? '').replace(/\/$/, ''),
      prefix: (process.env.STORAGE_GCS_PREFIX ?? '').replace(/^\/+|\/+$/g, ''),
    },
    uploadthing: {
      token: process.env.STORAGE_UPLOADTHING_TOKEN ?? '',
      appId: process.env.STORAGE_UPLOADTHING_APP_ID ?? '',
      publicBaseUrl: (process.env.STORAGE_UPLOADTHING_PUBLIC_BASE_URL ?? '').replace(/\/$/, ''),
    },
  },
  payments: {
    webhookSecret: process.env.PAYMENT_WEBHOOK_SECRET ?? '',
    autoConfirm: bool(process.env.PAYMENTS_AUTO_CONFIRM),
    freeDeliveryThreshold: Number(process.env.FREE_DELIVERY_THRESHOLD ?? 199),
    deliveryFee: Number(process.env.DELIVERY_FEE ?? 25),
    handlingFee: Number(process.env.HANDLING_FEE ?? 2),
    fastDeliveryFee: Number(process.env.FAST_DELIVERY_FEE ?? 50),
    payLaterMonthlyLimit: Number(process.env.PAY_LATER_MONTHLY_LIMIT ?? 3),
    razorpayKeyId: process.env.RAZORPAY_KEY_ID ?? '',
    razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET ?? '',
    razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? '',
  },
  internal: {
    serviceKey: process.env.INTERNAL_SERVICE_KEY ?? '',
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
    otpSecret: process.env.OTP_SECRET ?? '',
    exposeCodes:
      bool(process.env.AUTH_EXPOSE_CODES, false) && process.env.NODE_ENV !== 'production',
    resetTtlMinutes: Number(process.env.PASSWORD_RESET_TTL_MINUTES ?? 30),
    googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
    googleClientIds: csv(process.env.GOOGLE_CLIENT_IDS),
    googleWebClientId: process.env.GOOGLE_WEB_CLIENT_ID ?? '',
    googleWebClientSecret: process.env.GOOGLE_WEB_CLIENT_SECRET ?? '',
    googleRedirectUris: resolveGoogleRedirectUris(),
    appleClientId: process.env.APPLE_CLIENT_ID ?? '',
    passwordProviders: process.env.PASSWORD_PROVIDERS ?? 'firebase,local',
    phoneOtpProviders: process.env.PHONE_OTP_PROVIDERS ?? 'firebase,phone.email,fast2sms',
    firebaseWebApiKey: process.env.FIREBASE_WEB_API_KEY ?? '',
    firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '',
    captchaProvider: process.env.CAPTCHA_PROVIDER ?? '',
    recaptchaSecretKey: process.env.RECAPTCHA_SECRET_KEY ?? '',
    recaptchaMinScore: Number(process.env.RECAPTCHA_MIN_SCORE ?? 0.5),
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
  automatedTesting: {
    projectPath: resolve(
      process.cwd(),
      process.env.AUTOMATED_TEST_PROJECT_PATH?.trim() || '../DukaanHub',
    ),
    timeoutMs: Number(process.env.AUTOMATED_TEST_TIMEOUT_MS ?? 180_000),
  },
  monitorShell: {
    enabled: bool(process.env.MONITOR_SHELL_ENABLED),
    timeoutMs: Number(process.env.MONITOR_SHELL_TIMEOUT_MS ?? 120_000),
    maxOutputKb: Number(process.env.MONITOR_SHELL_MAX_OUTPUT_KB ?? 256),
    allowed: csv(process.env.MONITOR_SHELL_ALLOWED_COMMANDS),
  },
  monitorAuth: {
    databaseUrl:
      process.env.MONITOR_PRIMARY_DATABASE_URL ??
      process.env.MONITOR_LOCAL_DATABASE_URL ??
      process.env.MONITOR_REPLICA_DATABASE_URL ??
      (process.env.VERCEL ? MONITOR_VERCEL_DATABASE_URL : MONITOR_LOCAL_DATABASE_URL),
    primaryDatabaseUrl:
      process.env.MONITOR_PRIMARY_DATABASE_URL ??
      process.env.MONITOR_LOCAL_DATABASE_URL ??
      process.env.MONITOR_REPLICA_DATABASE_URL ??
      '',
    localDatabaseUrl:
      process.env.MONITOR_LOCAL_DATABASE_URL ??
      process.env.MONITOR_REPLICA_DATABASE_URL ??
      '',
    jwtSecret: process.env.MONITOR_JWT_SECRET ?? process.env.JWT_ACCESS_SECRET ?? 'change-me-monitor-jwt',
    jwtExpiresIn: process.env.MONITOR_JWT_EXPIRES_IN ?? '30m',
    refreshExpiresDays: Number(process.env.MONITOR_REFRESH_EXPIRES_DAYS ?? 7),
    bootstrapSystemAdminEmail: process.env.MONITOR_BOOTSTRAP_SYSTEM_ADMIN_EMAIL ?? '',
    bootstrapSystemAdminPassword: process.env.MONITOR_BOOTSTRAP_SYSTEM_ADMIN_PASSWORD ?? '',
    bootstrapSystemAdminName: process.env.MONITOR_BOOTSTRAP_SYSTEM_ADMIN_NAME ?? 'System Admin',
  },
  adminPersonal: {
    databaseUrl: (
      process.env.ADMIN_PERSONAL_LOCAL_DATABASE_URL ??
      process.env.ADMIN_PERSONAL_REPLICA_DATABASE_URL ??
      (process.env.VERCEL ? ADMIN_PERSONAL_VERCEL_DATABASE_URL : ADMIN_PERSONAL_LOCAL_DATABASE_URL)
    ).trim(),
    primaryDatabaseUrl:
      (process.env.DATABASE_URL ?? '').trim() ||
      (
        process.env.ADMIN_PERSONAL_LOCAL_DATABASE_URL ??
        process.env.ADMIN_PERSONAL_REPLICA_DATABASE_URL ??
        (process.env.VERCEL ? ADMIN_PERSONAL_VERCEL_DATABASE_URL : ADMIN_PERSONAL_LOCAL_DATABASE_URL)
      ).trim(),
    localDatabaseUrl: (process.env.ADMIN_PERSONAL_LOCAL_DATABASE_URL ?? process.env.ADMIN_PERSONAL_REPLICA_DATABASE_URL ?? '').trim(),
    replicaDatabaseUrl: (process.env.ADMIN_PERSONAL_LOCAL_DATABASE_URL ?? process.env.ADMIN_PERSONAL_REPLICA_DATABASE_URL ?? '').trim(),
    replicaEnabled: bool(process.env.ADMIN_PERSONAL_REPLICA_ENABLED),
    syncIntervalMinutes: Number(process.env.ADMIN_PERSONAL_SYNC_INTERVAL_MINUTES ?? 1440),
    syncDailyEnabled: process.env.ADMIN_PERSONAL_SYNC_DAILY_ENABLED ? bool(process.env.ADMIN_PERSONAL_SYNC_DAILY_ENABLED) : true,
    syncDailyHour: Number(process.env.ADMIN_PERSONAL_SYNC_DAILY_HOUR ?? 0),
    syncDailyMinute: Number(process.env.ADMIN_PERSONAL_SYNC_DAILY_MINUTE ?? 0),
    syncWatcherIntervalSeconds: Number(process.env.ADMIN_PERSONAL_SYNC_WATCHER_INTERVAL_SECONDS ?? 0),
    syncMaxRetries: Number(process.env.ADMIN_PERSONAL_SYNC_MAX_RETRIES ?? 2),
    syncRetryDelayMs: Number(process.env.ADMIN_PERSONAL_SYNC_RETRY_DELAY_MS ?? 5000),
    syncManualRateLimitPerMinute: Number(process.env.ADMIN_PERSONAL_SYNC_MANUAL_RATE_LIMIT_PER_MINUTE ?? 6),
    useDbGateway: bool(process.env.ADMIN_PERSONAL_USE_DB_GATEWAY),
    dbGatewayUrl: process.env.DB_GATEWAY_URL ?? '',
    dbGatewayToken: process.env.DB_GATEWAY_TOKEN ?? '',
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
  legal: {
    privacyPolicyUrl: process.env.LEGAL_PRIVACY_POLICY_URL ?? '',
    privacyPolicyContent: process.env.LEGAL_PRIVACY_POLICY_CONTENT ?? '',
    privacyPolicyUpdatedAt: process.env.LEGAL_PRIVACY_POLICY_UPDATED_AT ?? '',
    termsUrl: process.env.LEGAL_TERMS_URL ?? '',
    termsContent: process.env.LEGAL_TERMS_CONTENT ?? '',
    termsUpdatedAt: process.env.LEGAL_TERMS_UPDATED_AT ?? '',
  },
});

