import * as Joi from 'joi';
import { MONITOR_LOCAL_DATABASE_URL, ADMIN_PERSONAL_LOCAL_DATABASE_URL } from './db-defaults';
import { ensureDatabaseUrlEnv, resolveDatabaseUrl } from './database-url';

const resolvedDatabaseUrl = ensureDatabaseUrlEnv().databaseUrl || resolveDatabaseUrl();

/** Shared schema for one S3-compatible provider block (STORAGE_S3_*, STORAGE_R2_*, ...). */
function s3Env(prefix: string) {
  return {
    [`${prefix}_BUCKET`]: Joi.string().allow('').default(''),
    [`${prefix}_ALIAS`]: Joi.string().allow('').default(''),
    [`${prefix}_REGION`]: Joi.string().allow('').default(''),
    [`${prefix}_ENDPOINT`]: Joi.string().allow('').default(''),
    [`${prefix}_ACCESS_KEY_ID`]: Joi.string().allow('').default(''),
    [`${prefix}_SECRET_ACCESS_KEY`]: Joi.string().allow('').default(''),
    [`${prefix}_FORCE_PATH_STYLE`]: Joi.boolean().default(false),
    [`${prefix}_PUBLIC_BASE_URL`]: Joi.string().allow('').default(''),
    [`${prefix}_PREFIX`]: Joi.string().allow('').default(''),
    [`${prefix}_SET_OBJECT_ACL`]: Joi.boolean().default(false),
    [`${prefix}_FAILOVER_ON_ANY_ERROR`]: Joi.boolean().default(false),
  };
}

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().default(4000),
  /** Express trust-proxy: false, true, a hop count, or a subnet list. */
  TRUST_PROXY: Joi.string().allow('').default(''),
  // Accept canonical DATABASE_URL or common Vercel/Prisma Postgres aliases.
  DATABASE_URL: Joi.string().min(1).default(resolvedDatabaseUrl),
  DIRECT_DATABASE_URL: Joi.string().min(1).default(process.env.DIRECT_DATABASE_URL?.trim() || resolvedDatabaseUrl),
  DATABASE_URL_POOLED: Joi.string().allow('').default(''),
  POSTGRES_PRISMA_URL: Joi.string().allow('').default(''),
  POSTGRES_URL_NON_POOLING: Joi.string().allow('').default(''),
  POSTGRES_URL: Joi.string().allow('').default(''),
  PRISMA_DATABASE_URL: Joi.string().allow('').default(''),
  DATABASE_URL_UNPOOLED: Joi.string().allow('').default(''),
  SUPABASE_DATABASE_URL: Joi.string().allow('').default(''),
  SUPABASE_DB_URL: Joi.string().allow('').default(''),
  SUPABASE_POSTGRES_URL: Joi.string().allow('').default(''),
  CORS_ORIGINS: Joi.string().default('*'),
  PUBLIC_BASE_URL: Joi.string().uri().default('http://localhost:4000'),
  /** Optional single CDN hostname in front of every storage bucket. */
  PUBLIC_ASSETS_CDN_BASE_URL: Joi.string().uri().allow('').default(''),

  JWT_ACCESS_SECRET: Joi.string().min(16).required(),
  JWT_REFRESH_SECRET: Joi.string().min(16).required(),
  JWT_ACCESS_TTL: Joi.string().default('15m'),
  JWT_REFRESH_TTL: Joi.string().default('7d'),

  OTP_TTL_MINUTES: Joi.number().min(1).max(60).default(10),
  OTP_MAX_ATTEMPTS: Joi.number().min(1).max(10).default(5),
  /**
   * Returns the OTP/reset token in the response so a local build can test the flow.
   * Never allowed in production; defaults to false so a misconfigured deploy stays safe.
   */
  AUTH_EXPOSE_CODES: Joi.boolean().when('NODE_ENV', {
    is: 'production',
    then: Joi.boolean().valid(false),
    otherwise: Joi.boolean().default(false),
  }),
  /** Dedicated key for OTP HMACs; falls back to the access secret when unset. */
  OTP_SECRET: Joi.string().allow('').default(''),
  PASSWORD_RESET_TTL_MINUTES: Joi.number().min(5).max(1440).default(30),
  /** Single legacy audience; GOOGLE_CLIENT_IDS is the key for multiple values. */
  GOOGLE_CLIENT_ID: Joi.string()
    .allow('')
    .pattern(/^[^,]*$/, 'single client ID; use GOOGLE_CLIENT_IDS for multiple')
    .default(''),
  GOOGLE_CLIENT_IDS: Joi.string().allow('').default(''),
  /** Web client used for browser code exchange; its secret stays server-side. */
  GOOGLE_WEB_CLIENT_ID: Joi.string().allow('').default(''),
  GOOGLE_WEB_CLIENT_SECRET: Joi.string().allow('').default(''),
  /** Extra allowed redirect URIs; common local/installed values are built in. */
  GOOGLE_REDIRECT_URIS: Joi.string().allow('').default(''),
  APPLE_CLIENT_ID: Joi.string().allow('').default(''),

  PASSWORD_PROVIDERS: Joi.string().allow('').default('firebase,local'),
  EMAIL_PROVIDERS: Joi.string().allow('').default('resend,bravo,smtp'),
  PHONE_OTP_PROVIDERS: Joi.string().allow('').default('firebase,phone.email,fast2sms'),
  FIREBASE_WEB_API_KEY: Joi.string().allow('').default(''),
  FIREBASE_SERVICE_ACCOUNT_JSON: Joi.string().allow('').default(''),
  // Captcha verification (Google reCAPTCHA)
  CAPTCHA_PROVIDER: Joi.string().valid('', 'none', 'recaptcha').default(''),
  RECAPTCHA_SECRET_KEY: Joi.string().allow('').default(''),
  RECAPTCHA_MIN_SCORE: Joi.number().min(0).max(1).default(0.5),
  RESEND_API_KEY: Joi.string().allow('').default(''),
  EMAIL_FROM: Joi.string().allow('').default(''),
  BRAVO_EMAIL_WEBHOOK_URL: Joi.string().uri().allow('').default(''),
  BRAVO_EMAIL_WEBHOOK_TOKEN: Joi.string().allow('').default(''),
  PHONE_EMAIL_OTP_URL: Joi.string().uri().allow('').default(''),
  PHONE_EMAIL_API_KEY: Joi.string().allow('').default(''),
  PHONE_EMAIL_CLIENT_ID: Joi.string().allow('').default(''),

  SMTP_HOST: Joi.string().allow('').default(''),
  SMTP_PORT: Joi.number().port().default(587),
  SMTP_SECURE: Joi.boolean().default(false),
  SMTP_USER: Joi.string().allow('').default(''),
  SMTP_PASSWORD: Joi.string().allow('').default(''),
  SMTP_FROM: Joi.string().allow('').default(''),
  FAST2SMS_API_KEY: Joi.string().allow('').default(''),

  UPLOAD_DIR: Joi.string().default('uploads'),
  MAX_UPLOAD_MB: Joi.number().min(1).max(50).default(5),
  // Image CDN: backend-served resizing/transcoding.
  CDN_ALLOWED_HOSTS: Joi.string()
    .allow('')
    .default(
      'images.unsplash.com,picsum.photos,placehold.co,dummyimage.com,loremflickr.com,i.pravatar.cc,robohash.org,api.qrserver.com,utfs.io',
    ),
  CDN_CACHE_DIR: Joi.string().allow('').default(''),
  CDN_CACHE_MAX_AGE_SECONDS: Joi.number().integer().min(60).default(31536000),
  CDN_MAX_SOURCE_MB: Joi.number().min(1).max(100).default(15),
  CDN_REQUEST_TIMEOUT_MS: Joi.number().integer().min(500).max(60000).default(8000),
  CDN_MAX_DIMENSION: Joi.number().integer().min(64).max(8192).default(4096),
  CDN_DEFAULT_QUALITY: Joi.number().integer().min(1).max(100).default(72),
  CDN_ALLOW_PRIVATE_HOSTS: Joi.boolean().default(false),
  CDN_FAILOVER_ORIGINS: Joi.string().allow('').default(''),
  CDN_SHARED_CACHE: Joi.boolean().default(false),
  CDN_MAX_CONCURRENCY: Joi.number().integer().min(1).max(64).default(8),
  CDN_MAX_QUEUE: Joi.number().integer().min(1).max(10000).default(100),
  CDN_CIRCUIT_FAILURE_THRESHOLD: Joi.number().integer().min(1).max(100).default(5),
  CDN_CIRCUIT_COOLDOWN_MS: Joi.number().integer().min(1000).max(600000).default(30000),
  CDN_CACHE_MAX_MB: Joi.number().min(0).max(1048576).default(0),

  // Video manifest CDN (signs/rewrites HLS and DASH; no video bytes).
  VIDEO_CDN_ALLOWED_HOSTS: Joi.string()
    .allow('')
    .default(
      'skynewsau-live.akamaized.net,dash.akamaized.net,test-streams.mux.dev,devstreaming-cdn.apple.com,storage.googleapis.com,media.w3.org,download.blender.org',
    ),
  VIDEO_CDN_SIGNING_KEY: Joi.string().allow('').default(''),
  VIDEO_CDN_TOKEN_TTL_SECONDS: Joi.number().integer().min(60).max(86400).default(3600),
  VIDEO_CDN_MAX_TOKEN_TTL_SECONDS: Joi.number().integer().min(60).max(604800).default(86400),
  VIDEO_CDN_ORIGIN: Joi.string().uri().allow('').default(''),
  VIDEO_CDN_TOKEN_PARAM: Joi.string().pattern(/^[A-Za-z0-9_.-]+$/).default('__token__'),
  VIDEO_CDN_MAX_MANIFEST_KB: Joi.number().integer().min(16).max(16384).default(2048),
  VIDEO_CDN_REQUEST_TIMEOUT_MS: Joi.number().integer().min(500).max(60000).default(8000),
  // Optional client attestation for the video manifest endpoint.
  VIDEO_CDN_ATTESTATION: Joi.string()
    .valid('none', 'hmac', 'play-integrity', 'webhook', 'firebase-app-check')
    .default('none'),
  VIDEO_CDN_ATTESTATION_KEY: Joi.string().allow('').default(''),
  VIDEO_CDN_ATTESTATION_TTL_SECONDS: Joi.number().integer().min(30).max(3600).default(300),
  VIDEO_CDN_PLAY_INTEGRITY_PACKAGE_NAME: Joi.string().allow('').default(''),
  VIDEO_CDN_ATTESTATION_WEBHOOK_URL: Joi.string().uri().allow('').default(''),
  VIDEO_CDN_ATTESTATION_WEBHOOK_TOKEN: Joi.string().allow('').default(''),
  // DRM authorization gateway (license server stays external/self-managed).
  VIDEO_DRM_ENABLED: Joi.boolean().default(false),
  VIDEO_DRM_WIDEVINE_LICENSE_URL: Joi.string().uri().allow('').default(''),
  VIDEO_DRM_FAIRPLAY_LICENSE_URL: Joi.string().uri().allow('').default(''),
  VIDEO_DRM_PLAYREADY_LICENSE_URL: Joi.string().uri().allow('').default(''),
  VIDEO_DRM_SERVICE_TOKEN: Joi.string().allow('').default(''),
  VIDEO_DRM_TOKEN_SECRET: Joi.string().allow('').default(''),
  VIDEO_DRM_TOKEN_TTL_SECONDS: Joi.number().integer().min(30).max(3600).default(300),
  VIDEO_DRM_REQUEST_TIMEOUT_MS: Joi.number().integer().min(500).max(60000).default(8000),
  VIDEO_DRM_MAX_LICENSE_KB: Joi.number().integer().min(16).max(8192).default(512),
  STORAGE_DRIVER: Joi.string().valid('local', 's3', 'r2', 'b2', 'supabase', 'gcs', 'uploadthing').default('local'),
  STORAGE_LOCAL_ROOT: Joi.string().allow('').default(''),
  STORAGE_UNKNOWN_BUCKET_POLICY: Joi.string().valid('warn', 'fail').default('fail'),
  STORAGE_REPLICATE_TO: Joi.string().allow('').default(''),
  STORAGE_BUCKET_STRATEGY: Joi.string().valid('ordered', 'round-robin', 'weighted').default('ordered'),
  STORAGE_QUOTA_POLICY: Joi.string().valid('fail', 'overflow').default('fail'),
  STORAGE_ROUTE_IMAGE: Joi.string().allow('').default(''),
  STORAGE_ROUTE_VIDEO: Joi.string().allow('').default(''),
  STORAGE_ROUTE_DOCUMENT: Joi.string().allow('').default(''),
  STORAGE_SHARED_STATE: Joi.string().valid('memory', 'redis').default('memory'),
  STORAGE_SHARED_STATE_FAIL_OPEN: Joi.boolean().default(false),
  STORAGE_STATUS_CACHE_MS: Joi.number().integer().min(0).max(600000).default(5000),
  STORAGE_RUNTIME_SECRET: Joi.string().allow('').default(''),
  STORAGE_SECRET_VAULT: Joi.string().valid('database', 'supabase').default('database'),
  STORAGE_RUNTIME_HISTORY_LIMIT: Joi.number().integer().min(0).max(10000).default(20),
  REDIS_URL: Joi.string().allow('').default(''),
  STORAGE_PRIVATE_ACCESS_TTL_SECONDS: Joi.number().integer().min(60).max(3600).default(300),
  STORAGE_CLEANUP_INTERVAL_MINUTES: Joi.number().integer().min(0).max(10080).default(0),
  ...s3Env('STORAGE_S3'),
  ...s3Env('STORAGE_R2'),
  ...s3Env('STORAGE_B2'),
  ...s3Env('STORAGE_SUPABASE'),
  STORAGE_GCS_BUCKET: Joi.string().allow('').default(''),
  STORAGE_GCS_PROJECT_ID: Joi.string().allow('').default(''),
  STORAGE_GCS_CLIENT_EMAIL: Joi.string().allow('').default(''),
  STORAGE_GCS_PRIVATE_KEY: Joi.string().allow('').default(''),
  STORAGE_GCS_PUBLIC_BASE_URL: Joi.string().allow('').default(''),
  STORAGE_GCS_PREFIX: Joi.string().allow('').default(''),
  STORAGE_UPLOADTHING_TOKEN: Joi.string().allow('').default(''),
  STORAGE_UPLOADTHING_APP_ID: Joi.string().allow('').default(''),
  STORAGE_UPLOADTHING_PUBLIC_BASE_URL: Joi.string().allow('').default(''),

  PAYMENT_WEBHOOK_SECRET: Joi.string().allow('').default(''),
  PAYMENTS_AUTO_CONFIRM: Joi.boolean().default(false),
  FREE_DELIVERY_THRESHOLD: Joi.number().min(0).default(199),
  DELIVERY_FEE: Joi.number().min(0).default(25),
  HANDLING_FEE: Joi.number().min(0).default(2),
  FAST_DELIVERY_FEE: Joi.number().min(0).default(50),
  PAY_LATER_MONTHLY_LIMIT: Joi.number().min(1).max(50).default(3),
  RAZORPAY_KEY_ID: Joi.string().allow('').default(''),
  RAZORPAY_KEY_SECRET: Joi.string().allow('').default(''),
  RAZORPAY_WEBHOOK_SECRET: Joi.string().allow('').default(''),

  THROTTLE_TTL: Joi.number().min(1).default(60),
  THROTTLE_LIMIT: Joi.number().min(1).default(120),
  /** Directory of the companion frontend whose Jest suite the monitor tab runs. */
  AUTOMATED_TEST_PROJECT_PATH: Joi.string().allow('').default(''),
  AUTOMATED_TEST_TIMEOUT_MS: Joi.number().min(1000).max(900000).default(180000),
  MONITOR_SHELL_ENABLED: Joi.boolean().default(false),
  MONITOR_SHELL_TIMEOUT_MS: Joi.number().min(1000).max(600000).default(120000),
  MONITOR_SHELL_MAX_OUTPUT_KB: Joi.number().min(16).max(4096).default(256),
  MONITOR_SHELL_ALLOWED_COMMANDS: Joi.string().allow('').default(''),
  MONITOR_SERVICE_CONTROL_ENABLED: Joi.boolean().default(true),
  MONITOR_SERVICE_ALLOWED_RUNTIMES: Joi.string().allow('').default(''),
  MONITOR_PRIMARY_DATABASE_URL: Joi.string().allow('').default(''),
  MONITOR_LOCAL_DATABASE_URL: Joi.string().allow('').default(MONITOR_LOCAL_DATABASE_URL),
  MONITOR_JWT_SECRET: Joi.string().allow('').default(''),
  ADMIN_PERSONAL_PRIMARY_DATABASE_URL: Joi.string().allow('').default(''),
  ADMIN_PERSONAL_LOCAL_DATABASE_URL: Joi.string().allow('').default(ADMIN_PERSONAL_LOCAL_DATABASE_URL),
  ADMIN_PERSONAL_REPLICA_ENABLED: Joi.boolean().default(false),
  ADMIN_PERSONAL_SYNC_INTERVAL_MINUTES: Joi.number().min(0).max(10080).default(1440),
  ADMIN_PERSONAL_SYNC_DAILY_ENABLED: Joi.boolean().default(true),
  ADMIN_PERSONAL_SYNC_DAILY_HOUR: Joi.number().min(0).max(23).default(0),
  ADMIN_PERSONAL_SYNC_DAILY_MINUTE: Joi.number().min(0).max(59).default(0),
  ADMIN_PERSONAL_SYNC_WATCHER_INTERVAL_SECONDS: Joi.number().min(0).max(3600).default(0),
  ADMIN_PERSONAL_SYNC_MAX_RETRIES: Joi.number().min(0).max(10).default(2),
  ADMIN_PERSONAL_SYNC_RETRY_DELAY_MS: Joi.number().min(250).max(300000).default(5000),
  ADMIN_PERSONAL_SYNC_MANUAL_RATE_LIMIT_PER_MINUTE: Joi.number().min(1).max(120).default(6),
  ADMIN_PERSONAL_USE_DB_GATEWAY: Joi.boolean().default(false),
  DB_GATEWAY_URL: Joi.string().allow('').default(''),
  DB_GATEWAY_TOKEN: Joi.string().allow('').default(''),
  MONITOR_JWT_EXPIRES_IN: Joi.string().default('30m'),
  MONITOR_REFRESH_EXPIRES_DAYS: Joi.number().min(1).max(30).default(7),
  MONITOR_BOOTSTRAP_SYSTEM_ADMIN_EMAIL: Joi.string().allow('').default(''),
  MONITOR_BOOTSTRAP_SYSTEM_ADMIN_PASSWORD: Joi.string().allow('').default(''),
  MONITOR_BOOTSTRAP_SYSTEM_ADMIN_NAME: Joi.string().allow('').default('System Admin'),
  VIDEO_ANALYTICS_SIGNING_SECRET: Joi.string().allow('').default(''),

  // Public client policy served by GET /api/v1/client-policy. Empty values mean
  // "do not enforce this rule", so a fresh deployment cannot lock out users.
  CLIENT_POLICY_VERSION: Joi.number().min(0).default(1),
  CLIENT_POLICY_FORCE: Joi.boolean().default(false),
  CLIENT_POLICY_FORCE_OTA_UPDATE: Joi.boolean().default(false),
  CLIENT_POLICY_FORCE_MESSAGE: Joi.string().allow('').default(''),
  CLIENT_POLICY_FORCE_MESSAGES_JSON: Joi.string().allow('').default(''),
  CLIENT_POLICY_MIN_APP_VERSION: Joi.string().allow('').default(''),
  CLIENT_POLICY_MIN_BUILD_VERSION: Joi.string().allow('').default(''),
  CLIENT_POLICY_MIN_RUNTIME_VERSION: Joi.string().allow('').default(''),
  CLIENT_POLICY_EXPECTED_API_ORIGIN: Joi.string().allow('').default(''),
  CLIENT_POLICY_EXPECTED_API_BASE_URL: Joi.string().allow('').default(''),
  CLIENT_POLICY_EXPECTED_SOCKET_ORIGIN: Joi.string().allow('').default(''),
  CLIENT_POLICY_EXPECTED_ANDROID_PACKAGE: Joi.string().allow('').default(''),
  CLIENT_POLICY_EXPECTED_IOS_BUNDLE_ID: Joi.string().allow('').default(''),
  CLIENT_POLICY_ANDROID_STORE_URL: Joi.string().allow('').default(''),
  CLIENT_POLICY_IOS_STORE_URL: Joi.string().allow('').default(''),
  CLIENT_POLICY_FALLBACK_DOWNLOAD_URL: Joi.string().allow('').default(''),
  CLIENT_POLICY_WEB_FALLBACK_URL: Joi.string().allow('').default(''),
  CLIENT_POLICY_WEBSITE_URL: Joi.string().allow('').default(''),
  CLIENT_POLICY_DOWNLOAD_URLS: Joi.string().allow('').default(''),
  CLIENT_POLICY_PREFER_DOWNLOAD_URLS: Joi.boolean().default(false),
  CLIENT_POLICY_DISCONTINUED_VERSIONS: Joi.string().allow('').default(''),
  CLIENT_POLICY_URLS: Joi.string().allow('').default(''),

  STORE_UPDATE_LATEST_VERSION: Joi.string().allow('').default(''),
  STORE_UPDATE_LATEST_BUILD_VERSION: Joi.string().allow('').default(''),
  STORE_UPDATE_FORCE: Joi.boolean().default(false),
  STORE_UPDATE_MESSAGE: Joi.string().allow('').default(''),
  STORE_UPDATE_ANDROID_STORE_URL: Joi.string().allow('').default(''),
  STORE_UPDATE_IOS_STORE_URL: Joi.string().allow('').default(''),
  STORE_UPDATE_DOWNLOAD_URLS: Joi.string().allow('').default(''),
  APP_UPDATE_PUSH_WEBHOOK_URL: Joi.string().uri().allow('').default(''),
  APP_UPDATE_PUSH_WEBHOOK_TOKEN: Joi.string().allow('').default(''),
  FCM_PROJECT_ID: Joi.string().allow('').default(''),
  FCM_CLIENT_EMAIL: Joi.string().allow('').default(''),
  FCM_PRIVATE_KEY: Joi.string().allow('').default(''),
  FCM_SERVICE_ACCOUNT_JSON: Joi.string().allow('').default(''),
  VAPID_PUBLIC_KEY: Joi.string().allow('').default(''),
  VAPID_PRIVATE_KEY: Joi.string().allow('').default(''),
  VAPID_SUBJECT: Joi.string().allow('').default(''),
  APNS_KEY_ID: Joi.string().allow('').default(''),
  APNS_TEAM_ID: Joi.string().allow('').default(''),
  APNS_BUNDLE_ID: Joi.string().allow('').default(''),
  APNS_PRIVATE_KEY: Joi.string().allow('').default(''),
  APNS_PRODUCTION: Joi.string().allow('').default('false'),
});


