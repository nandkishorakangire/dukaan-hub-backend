import { resolve } from 'node:path';
import { s3BlocksFromEnv, type S3ConfigMap } from '../storage/storage-providers';
import { resolveDatabaseUrl, resolveDirectDatabaseUrl } from './database-url';
import { parseTrustProxy, type TrustProxySetting } from './trust-proxy';
import {
  MONITOR_LOCAL_DATABASE_URL,
  ADMIN_PERSONAL_LOCAL_DATABASE_URL,
  MONITOR_VERCEL_DATABASE_URL,
  ADMIN_PERSONAL_VERCEL_DATABASE_URL,
} from './db-defaults';

function csv(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Deployed/local web clients; always allowed even when CORS_ORIGINS is overridden. */
const REQUIRED_CORS_ORIGINS = [
  'https://dukaanhub-web.vercel.app',
  'http://localhost:8081',
  'http://127.0.0.1:8081',
  'http://localhost:19006',
];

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

/** Reads one S3-compatible provider block, e.g. STORAGE_R2_* (comma lists allowed). */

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
  /** Express trust-proxy setting; controls req.ip behind load balancers. */
  trustProxy: TrustProxySetting;
  databaseUrl: string;
  directDatabaseUrl: string;
  corsOrigins: string[];
  publicBaseUrl: string;
  uploadDir: string;
  maxUploadMb: number;
  cdn: {
    /** Hosts the image CDN may fetch from. `*` allows any public host. */
    allowedHosts: string[];
    /** Cache directory; relative paths resolve under the storage root. */
    cacheDir: string;
    cacheMaxAgeSeconds: number;
    maxSourceBytes: number;
    requestTimeoutMs: number;
    maxDimension: number;
    defaultQuality: number;
    /** Only for local development; never enable in production. */
    allowPrivateHosts: boolean;
    /** Alternative origins tried when a remote origin fails (multi-origin failover). */
    failoverOrigins: string[];
    /** Coordinate cache fills across instances (requires a shared cache dir). */
    sharedCache: boolean;
    /** Maximum simultaneous sharp transforms per process. */
    maxConcurrency: number;
    /** Maximum queued transforms before load shedding returns 503. */
    maxQueue: number;
    /** Consecutive upstream failures before a host's circuit opens. */
    circuitFailureThreshold: number;
    /** How long an upstream circuit stays open. */
    circuitCooldownMs: number;
    /** Disk-cache cap in bytes; 0 disables pruning. */
    cacheMaxBytes: number;
    video: {
      allowedHosts: string[];
      signingKey: string;
      tokenTtlSeconds: number;
      maxTokenTtlSeconds: number;
      /** CDN origin that manifest resource URLs are rewritten to. */
      origin: string;
      tokenParam: string;
      maxManifestBytes: number;
      requestTimeoutMs: number;
      /** Optional client attestation; `webhook` is the App Attest delegation hook. */
      attestation: 'none' | 'hmac' | 'play-integrity' | 'webhook' | 'firebase-app-check';
      attestationKey: string;
      attestationTtlSeconds: number;
      playIntegrityPackageName: string;
      attestationWebhookUrl: string;
      attestationWebhookToken: string;
    };
    drm: {
      enabled: boolean;
      licenseUrls: { widevine: string; fairplay: string; playready: string };
      serviceToken: string;
      tokenSecret: string;
      tokenTtlSeconds: number;
      requestTimeoutMs: number;
      maxLicenseBytes: number;
    };
  };
  storage: {
    driver: 'local' | 's3' | 'r2' | 'b2' | 'supabase' | 'gcs' | 'uploadthing';
    localRoot: string;
    /** What to do when an asset's persisted bucket is no longer configured. */
    unknownBucketPolicy: 'warn' | 'fail';
    /** Extra targets (`driver` or `driver:alias`) that receive a best-effort copy. */
    replicateTo: string[];
    /** How to choose the first bucket for a write. */
    bucketStrategy: 'ordered' | 'round-robin' | 'weighted';
    /** What to do when every bucket is at its quota. */
    quotaPolicy: 'fail' | 'overflow';
    /** Preferred drivers per media kind (empty falls back to global order). */
    routes: Record<string, string[]>;
    /** Shared rate-limit/status backend across instances. */
    sharedState: 'memory' | 'redis';
    /** Fall back to memory (with a loud error) if Redis is unreachable. */
    sharedStateFailOpen: boolean;
    /** TTL for the detailed provider status snapshot. */
    statusCacheMs: number;
    /** AES-GCM key for credentials updated from the monitor dashboard. */
    runtimeSecret: string;
    /** Where runtime config versions are archived. */
    secretVault: 'database' | 'supabase';
    /** Max archived versions; 0 keeps all. */
    runtimeHistoryLimit: number;
    redisUrl: string;
    privateAccessTtlSeconds: number;
    cleanupIntervalMinutes: number;
    s3Compatible: S3ConfigMap;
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
    payuMerchantKey: string;
    payuMerchantSalt: string;
    payuPaymentUrl: string;
    /** Public base URL used to build PayU success/failure callback URLs. */
    publicBaseUrl: string;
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
  /** Admin-only service control (start/stop/restart/kill/logs/ports/health). */
  monitorServiceControl: {
    enabled: boolean;
    allowedRuntimes: string[];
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
    streamingTermsUrl: string;
    streamingTermsContent: string;
    streamingTermsUpdatedAt: string;
  };
}

export default (): AppConfig => ({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 4000),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  databaseUrl: resolveDatabaseUrl(),
  directDatabaseUrl: resolveDirectDatabaseUrl(),
  corsOrigins: resolveCorsOrigins(),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, ''),
  uploadDir: process.env.UPLOAD_DIR ?? 'uploads',
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 5),
  cdn: {
    allowedHosts: (
      process.env.CDN_ALLOWED_HOSTS ??
      'images.unsplash.com,picsum.photos,placehold.co,dummyimage.com,loremflickr.com,i.pravatar.cc,robohash.org,api.qrserver.com,utfs.io'
    )
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
    cacheDir: process.env.CDN_CACHE_DIR ?? '',
    cacheMaxAgeSeconds: Number(process.env.CDN_CACHE_MAX_AGE_SECONDS ?? 31536000),
    maxSourceBytes: Number(process.env.CDN_MAX_SOURCE_MB ?? 15) * 1024 * 1024,
    requestTimeoutMs: Number(process.env.CDN_REQUEST_TIMEOUT_MS ?? 8000),
    maxDimension: Number(process.env.CDN_MAX_DIMENSION ?? 4096),
    defaultQuality: Number(process.env.CDN_DEFAULT_QUALITY ?? 72),
    allowPrivateHosts: bool(process.env.CDN_ALLOW_PRIVATE_HOSTS),
    failoverOrigins: (process.env.CDN_FAILOVER_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim().replace(/\/$/, ''))
      .filter(Boolean),
    sharedCache: bool(process.env.CDN_SHARED_CACHE),
    maxConcurrency: Number(process.env.CDN_MAX_CONCURRENCY ?? 8),
    maxQueue: Number(process.env.CDN_MAX_QUEUE ?? 100),
    circuitFailureThreshold: Number(process.env.CDN_CIRCUIT_FAILURE_THRESHOLD ?? 5),
    circuitCooldownMs: Number(process.env.CDN_CIRCUIT_COOLDOWN_MS ?? 30000),
    cacheMaxBytes: Number(process.env.CDN_CACHE_MAX_MB ?? 0) * 1024 * 1024,
    video: {
      allowedHosts: (
        process.env.VIDEO_CDN_ALLOWED_HOSTS ??
        'skynewsau-live.akamaized.net,dash.akamaized.net,test-streams.mux.dev,devstreaming-cdn.apple.com,storage.googleapis.com,media.w3.org,download.blender.org'
      )
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
      signingKey: process.env.VIDEO_CDN_SIGNING_KEY ?? '',
      tokenTtlSeconds: Number(process.env.VIDEO_CDN_TOKEN_TTL_SECONDS ?? 3600),
      maxTokenTtlSeconds: Number(process.env.VIDEO_CDN_MAX_TOKEN_TTL_SECONDS ?? 86400),
      origin: (process.env.VIDEO_CDN_ORIGIN ?? '').replace(/\/$/, ''),
      tokenParam: process.env.VIDEO_CDN_TOKEN_PARAM ?? '__token__',
      maxManifestBytes: Number(process.env.VIDEO_CDN_MAX_MANIFEST_KB ?? 2048) * 1024,
      requestTimeoutMs: Number(process.env.VIDEO_CDN_REQUEST_TIMEOUT_MS ?? 8000),
      attestation:
        process.env.VIDEO_CDN_ATTESTATION === 'hmac' ||
        process.env.VIDEO_CDN_ATTESTATION === 'play-integrity' ||
        process.env.VIDEO_CDN_ATTESTATION === 'webhook'
          ? (process.env.VIDEO_CDN_ATTESTATION as 'hmac' | 'play-integrity' | 'webhook')
          : 'none',
      attestationKey: process.env.VIDEO_CDN_ATTESTATION_KEY ?? '',
      attestationTtlSeconds: Number(process.env.VIDEO_CDN_ATTESTATION_TTL_SECONDS ?? 300),
      playIntegrityPackageName: process.env.VIDEO_CDN_PLAY_INTEGRITY_PACKAGE_NAME ?? '',
      attestationWebhookUrl: process.env.VIDEO_CDN_ATTESTATION_WEBHOOK_URL ?? '',
      attestationWebhookToken: process.env.VIDEO_CDN_ATTESTATION_WEBHOOK_TOKEN ?? '',
    },
    drm: {
      enabled: bool(process.env.VIDEO_DRM_ENABLED),
      licenseUrls: {
        widevine: process.env.VIDEO_DRM_WIDEVINE_LICENSE_URL ?? '',
        fairplay: process.env.VIDEO_DRM_FAIRPLAY_LICENSE_URL ?? '',
        playready: process.env.VIDEO_DRM_PLAYREADY_LICENSE_URL ?? '',
      },
      serviceToken: process.env.VIDEO_DRM_SERVICE_TOKEN ?? '',
      tokenSecret: process.env.VIDEO_DRM_TOKEN_SECRET ?? '',
      tokenTtlSeconds: Number(process.env.VIDEO_DRM_TOKEN_TTL_SECONDS ?? 300),
      requestTimeoutMs: Number(process.env.VIDEO_DRM_REQUEST_TIMEOUT_MS ?? 8000),
      maxLicenseBytes: Number(process.env.VIDEO_DRM_MAX_LICENSE_KB ?? 512) * 1024,
    },
  },
  storage: {
    driver: (['local', 's3', 'r2', 'b2', 'supabase', 'gcs', 'uploadthing'] as const).includes(
      process.env.STORAGE_DRIVER as any,
    )
      ? (process.env.STORAGE_DRIVER as
          'local' | 's3' | 'r2' | 'b2' | 'supabase' | 'gcs' | 'uploadthing')
      : 'local',
    localRoot: process.env.STORAGE_LOCAL_ROOT ?? '',
    unknownBucketPolicy: process.env.STORAGE_UNKNOWN_BUCKET_POLICY === 'warn' ? 'warn' : 'fail',
    replicateTo: (process.env.STORAGE_REPLICATE_TO ?? '')
      .split(',')
      .map((target) => target.trim())
      .filter(Boolean),
    bucketStrategy:
      process.env.STORAGE_BUCKET_STRATEGY === 'round-robin' ||
      process.env.STORAGE_BUCKET_STRATEGY === 'weighted'
        ? (process.env.STORAGE_BUCKET_STRATEGY as 'round-robin' | 'weighted')
        : 'ordered',
    quotaPolicy: process.env.STORAGE_QUOTA_POLICY === 'overflow' ? 'overflow' : 'fail',
    routes: {
      image: csv(process.env.STORAGE_ROUTE_IMAGE),
      video: csv(process.env.STORAGE_ROUTE_VIDEO),
      document: csv(process.env.STORAGE_ROUTE_DOCUMENT),
    },
    sharedState: process.env.STORAGE_SHARED_STATE === 'redis' ? 'redis' : 'memory',
    sharedStateFailOpen: bool(process.env.STORAGE_SHARED_STATE_FAIL_OPEN),
    statusCacheMs: Number(process.env.STORAGE_STATUS_CACHE_MS ?? 5000),
    runtimeSecret: process.env.STORAGE_RUNTIME_SECRET ?? '',
    secretVault: process.env.STORAGE_SECRET_VAULT === 'supabase' ? 'supabase' : 'database',
    runtimeHistoryLimit: Number(process.env.STORAGE_RUNTIME_HISTORY_LIMIT ?? 20),
    redisUrl: process.env.REDIS_URL ?? '',
    privateAccessTtlSeconds: Number(process.env.STORAGE_PRIVATE_ACCESS_TTL_SECONDS ?? 300),
    cleanupIntervalMinutes: Number(process.env.STORAGE_CLEANUP_INTERVAL_MINUTES ?? 0),
    s3Compatible: {
      s3: s3BlocksFromEnv('STORAGE_S3'),
      r2: s3BlocksFromEnv('STORAGE_R2'),
      b2: s3BlocksFromEnv('STORAGE_B2'),
      supabase: s3BlocksFromEnv('STORAGE_SUPABASE'),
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
    payuMerchantKey: process.env.PAYU_MERCHANT_KEY ?? '',
    payuMerchantSalt: process.env.PAYU_MERCHANT_SALT ?? '',
    payuPaymentUrl: process.env.PAYU_PAYMENT_URL ?? 'https://secure.payu.in/_payment',
    publicBaseUrl: (process.env.PAYMENTS_PUBLIC_BASE_URL ?? '').replace(/\/$/, ''),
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
  monitorServiceControl: {
    enabled:
      process.env.MONITOR_SERVICE_CONTROL_ENABLED === undefined
        ? true
        : bool(process.env.MONITOR_SERVICE_CONTROL_ENABLED),
    allowedRuntimes: csv(process.env.MONITOR_SERVICE_ALLOWED_RUNTIMES),
  },
  monitorAuth: {
    databaseUrl:
      process.env.MONITOR_PRIMARY_DATABASE_URL ??
      process.env.MONITOR_LOCAL_DATABASE_URL ??
      (process.env.VERCEL ? MONITOR_VERCEL_DATABASE_URL : MONITOR_LOCAL_DATABASE_URL),
    primaryDatabaseUrl:
      process.env.MONITOR_PRIMARY_DATABASE_URL ?? process.env.MONITOR_LOCAL_DATABASE_URL ?? '',
    localDatabaseUrl: process.env.MONITOR_LOCAL_DATABASE_URL ?? '',
    jwtSecret:
      process.env.MONITOR_JWT_SECRET ?? process.env.JWT_ACCESS_SECRET ?? 'change-me-monitor-jwt',
    jwtExpiresIn: process.env.MONITOR_JWT_EXPIRES_IN ?? '30m',
    refreshExpiresDays: Number(process.env.MONITOR_REFRESH_EXPIRES_DAYS ?? 7),
    bootstrapSystemAdminEmail: process.env.MONITOR_BOOTSTRAP_SYSTEM_ADMIN_EMAIL ?? '',
    bootstrapSystemAdminPassword: process.env.MONITOR_BOOTSTRAP_SYSTEM_ADMIN_PASSWORD ?? '',
    bootstrapSystemAdminName: process.env.MONITOR_BOOTSTRAP_SYSTEM_ADMIN_NAME ?? 'System Admin',
  },
  adminPersonal: {
    databaseUrl: (
      process.env.ADMIN_PERSONAL_LOCAL_DATABASE_URL ??
      (process.env.VERCEL ? ADMIN_PERSONAL_VERCEL_DATABASE_URL : ADMIN_PERSONAL_LOCAL_DATABASE_URL)
    ).trim(),
    primaryDatabaseUrl: (
      process.env.ADMIN_PERSONAL_PRIMARY_DATABASE_URL ??
      process.env.ADMIN_PERSONAL_LOCAL_DATABASE_URL ??
      (process.env.VERCEL ? ADMIN_PERSONAL_VERCEL_DATABASE_URL : ADMIN_PERSONAL_LOCAL_DATABASE_URL)
    ).trim(),
    localDatabaseUrl: (process.env.ADMIN_PERSONAL_LOCAL_DATABASE_URL ?? '').trim(),
    replicaDatabaseUrl: (process.env.ADMIN_PERSONAL_LOCAL_DATABASE_URL ?? '').trim(),
    replicaEnabled: bool(process.env.ADMIN_PERSONAL_REPLICA_ENABLED),
    syncIntervalMinutes: Number(process.env.ADMIN_PERSONAL_SYNC_INTERVAL_MINUTES ?? 1440),
    syncDailyEnabled: process.env.ADMIN_PERSONAL_SYNC_DAILY_ENABLED
      ? bool(process.env.ADMIN_PERSONAL_SYNC_DAILY_ENABLED)
      : true,
    syncDailyHour: Number(process.env.ADMIN_PERSONAL_SYNC_DAILY_HOUR ?? 0),
    syncDailyMinute: Number(process.env.ADMIN_PERSONAL_SYNC_DAILY_MINUTE ?? 0),
    syncWatcherIntervalSeconds: Number(
      process.env.ADMIN_PERSONAL_SYNC_WATCHER_INTERVAL_SECONDS ?? 0,
    ),
    syncMaxRetries: Number(process.env.ADMIN_PERSONAL_SYNC_MAX_RETRIES ?? 2),
    syncRetryDelayMs: Number(process.env.ADMIN_PERSONAL_SYNC_RETRY_DELAY_MS ?? 5000),
    syncManualRateLimitPerMinute: Number(
      process.env.ADMIN_PERSONAL_SYNC_MANUAL_RATE_LIMIT_PER_MINUTE ?? 6,
    ),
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
    streamingTermsUrl: process.env.LEGAL_STREAMING_TERMS_URL ?? '',
    streamingTermsContent: process.env.LEGAL_STREAMING_TERMS_CONTENT ?? '',
    streamingTermsUpdatedAt: process.env.LEGAL_STREAMING_TERMS_UPDATED_AT ?? '',
  },
});
