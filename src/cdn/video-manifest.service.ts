import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { fetchRemoteText } from './image-source';
import { verifyClientAttestation, FirebaseAppCheckVerifier, PlayIntegrityVerifier, WebhookAttestationVerifier } from './client-attestation';
import {
  detectManifestKind,
  rewriteDashManifest,
  rewriteHlsManifest,
  signManifestToken,
  type ManifestKind,
} from './manifest-rewrite';

export interface VideoManifestResult {
  body: string;
  contentType: string;
  kind: ManifestKind;
  expiresAt?: number;
  tokenParam?: string;
  /** True when the token is bound to the caller's IP. */
  boundIp: boolean;
  /** True when the token carries the viewer id. */
  boundUser: boolean;
}

export interface VideoManifestContext {
  clientIp?: string;
  userId?: string;
  /** Value of x-client-attestation, when the attestation mode needs it. */
  attestation?: string;
}

function firstValue(raw: Record<string, unknown>, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = raw[name];
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      const first = value[0];
      return first === undefined || first === null ? undefined : String(first);
    }
    return String(value);
  }
  return undefined;
}

function parseBoolean(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  if (/^(1|true|yes|on)$/i.test(value)) return true;
  if (/^(0|false|no|off)$/i.test(value)) return false;
  throw new BadRequestException('Boolean flags accept true/false or 1/0');
}

function normalizePrefix(value: string): string {
  if (value.includes('..')) throw new BadRequestException('"prefix" must not contain ".."');
  const withSlash = value.startsWith('/') ? value : `/${value}`;
  return withSlash.endsWith('/') ? withSlash : `${withSlash}/`;
}

@Injectable()
export class VideoManifestService {
  private readonly logger = new Logger(VideoManifestService.name);
  private readonly allowedHosts: string[];
  private readonly signingKey: string;
  private readonly defaultTtlSeconds: number;
  private readonly maxTtlSeconds: number;
  private readonly origin: string;
  private readonly defaultTokenParam: string;
  private readonly maxManifestBytes: number;
  private readonly timeoutMs: number;
  private readonly allowPrivateHosts: boolean;
  private readonly attestationMode:
    | 'none'
    | 'hmac'
    | 'play-integrity'
    | 'webhook'
    | 'firebase-app-check';
  private readonly attestationKey: string;
  private readonly attestationTtlSeconds: number;
  private readonly playIntegrityPackageName: string;
  private readonly attestationWebhookUrl: string;
  private readonly attestationWebhookToken: string;
  private readonly firebaseServiceAccountJson: string;

  constructor(private readonly config: ConfigService) {
    this.allowedHosts = this.config.get<string[]>('cdn.video.allowedHosts') ?? [];
    this.signingKey = this.config.get<string>('cdn.video.signingKey') ?? '';
    this.defaultTtlSeconds = Number(this.config.get<number>('cdn.video.tokenTtlSeconds') ?? 3600);
    this.maxTtlSeconds = Number(this.config.get<number>('cdn.video.maxTokenTtlSeconds') ?? 86400);
    this.origin = (this.config.get<string>('cdn.video.origin') ?? '').replace(/\/$/, '');
    this.defaultTokenParam = this.config.get<string>('cdn.video.tokenParam') ?? '__token__';
    this.maxManifestBytes =
      Number(this.config.get<number>('cdn.video.maxManifestBytes') ?? 2 * 1024 * 1024);
    this.timeoutMs = Number(this.config.get<number>('cdn.video.requestTimeoutMs') ?? 8000);
    this.allowPrivateHosts = this.config.get<boolean>('cdn.allowPrivateHosts') === true;
    const attestation = this.config.get<string>('cdn.video.attestation');
    this.attestationMode =
      attestation === 'hmac' ||
      attestation === 'play-integrity' ||
      attestation === 'webhook' ||
      attestation === 'firebase-app-check'
        ? attestation
        : 'none';
    this.attestationKey = this.config.get<string>('cdn.video.attestationKey') ?? '';
    this.attestationTtlSeconds = Number(
      this.config.get<number>('cdn.video.attestationTtlSeconds') ?? 300,
    );
    this.playIntegrityPackageName =
      this.config.get<string>('cdn.video.playIntegrityPackageName') ?? '';
    this.attestationWebhookUrl =
      this.config.get<string>('cdn.video.attestationWebhookUrl') ?? '';
    this.attestationWebhookToken =
      this.config.get<string>('cdn.video.attestationWebhookToken') ?? '';
    this.firebaseServiceAccountJson =
      this.config.get<string>('auth.firebaseServiceAccountJson') ?? '';
  }

  async render(
    raw: Record<string, unknown>,
    context: VideoManifestContext = {},
  ): Promise<VideoManifestResult> {
    const source = firstValue(raw, 'src', 'url', 'source')?.trim();
    if (!source) throw new BadRequestException('"src" is required (an absolute http(s) manifest URL)');
    if (!/^https?:\/\//i.test(source)) {
      throw new BadRequestException('"src" must be an absolute http(s) manifest URL');
    }

    const requestedTtl = Number.parseInt(firstValue(raw, 'ttl', 'expires') ?? '', 10);
    const ttl = Math.min(
      this.maxTtlSeconds,
      Math.max(60, Number.isFinite(requestedTtl) ? requestedTtl : this.defaultTtlSeconds),
    );

    const sign = parseBoolean(firstValue(raw, 'sign')) ?? Boolean(this.signingKey);
    if (sign && !this.signingKey) {
      throw new BadRequestException('Video CDN signing is not configured');
    }
    const attested = await this.verifyAttestation(context);
    if (!attested) {
      throw new ForbiddenException('Missing, invalid or expired client attestation');
    }
    const bindIp = parseBoolean(firstValue(raw, 'bindIp', 'bind-ip')) ?? false;
    if (bindIp && !context.clientIp) {
      throw new BadRequestException('"bindIp" requires a known client IP');
    }

    const tokenParam = firstValue(raw, 'tokenParam') ?? this.defaultTokenParam;
    if (!/^[A-Za-z0-9_.-]+$/.test(tokenParam)) {
      throw new BadRequestException('"tokenParam" must be a simple query parameter name');
    }

    const manifest = await fetchRemoteText(source, {
      allowedHosts: this.allowedHosts,
      maxBytes: this.maxManifestBytes,
      timeoutMs: this.timeoutMs,
      allowPrivateHosts: this.allowPrivateHosts,
    });

    const kind = detectManifestKind(manifest.finalUrl, manifest.contentType, manifest.body);
    if (!kind) {
      throw new UnsupportedMediaTypeException('Source is not an HLS or DASH manifest');
    }

    const expiresAt = Date.now() + ttl * 1000;
    const prefix = normalizePrefix(
      firstValue(raw, 'prefix') ?? new URL('.', manifest.finalUrl).pathname,
    );
    const token = sign
      ? signManifestToken({
          secret: this.signingKey,
          pathPrefix: prefix,
          expiresAt,
          clientIp: bindIp ? context.clientIp : undefined,
          userId: context.userId,
        })
      : undefined;

    const options = {
      manifestUrl: manifest.finalUrl,
      origin: this.origin || undefined,
      tokenParam,
      token,
    };
    const body =
      kind === 'hls'
        ? rewriteHlsManifest(manifest.body, options)
        : rewriteDashManifest(manifest.body, options);

    return {
      body,
      contentType:
        kind === 'hls' ? 'application/vnd.apple.mpegurl' : 'application/dash+xml',
      kind,
      expiresAt: token ? expiresAt : undefined,
      tokenParam: token ? tokenParam : undefined,
      boundIp: Boolean(token && bindIp),
      boundUser: Boolean(token && context.userId),
    };
  }

  private async verifyAttestation(context: VideoManifestContext): Promise<boolean> {
    if (this.attestationMode === 'none') return true;

    if (this.attestationMode === 'hmac') {
      return verifyClientAttestation(context.attestation, {
        secret: this.attestationKey,
        userId: context.userId,
        ttlSeconds: this.attestationTtlSeconds,
      });
    }

    if (this.attestationMode === 'play-integrity') {
      if (!this.playIntegrityPackageName) return false;
      const verifier = new PlayIntegrityVerifier({
        packageName: this.playIntegrityPackageName,
        ttlSeconds: this.attestationTtlSeconds,
        accessToken: () => this.googleAccessToken(),
      });
      return verifier.verify(context.attestation);
    }

    if (this.attestationMode === 'firebase-app-check') {
      const verifier = new FirebaseAppCheckVerifier((token) =>
        this.verifyFirebaseAppCheck(token),
      );
      return verifier.verify(context.attestation);
    }

    const verifier = new WebhookAttestationVerifier({
      url: this.attestationWebhookUrl,
      token: this.attestationWebhookToken,
    });
    return verifier.verify(context.attestation, { userId: context.userId });
  }

  /**
   * Verifies a Firebase App Check token. App Check covers Play Integrity
   * (Android), App Attest/DeviceCheck (Apple) and reCAPTCHA (web), so this is
   * the recommended way to get real device attestation with one server check.
   */
  private async verifyFirebaseAppCheck(token?: string): Promise<boolean> {
    if (!token || !this.firebaseServiceAccountJson) return false;
    try {
      const dynamicImport = new Function('specifier', 'return import(specifier)') as (
        specifier: string,
      ) => Promise<any>;
      const appModule = await dynamicImport('firebase-admin/app');
      const checkModule = await dynamicImport('firebase-admin/app-check');
      const appName = 'dukaanhub-cdn';
      const app =
        appModule.getApps().find((candidate: any) => candidate.name === appName) ??
        appModule.initializeApp(
          { credential: appModule.cert(JSON.parse(this.firebaseServiceAccountJson)) },
          appName,
        );
      const result = await checkModule.getAppCheck(app).verifyToken(token);
      return Boolean(result?.appId);
    } catch (error: any) {
      this.logger.warn(`Firebase App Check verification failed: ${error?.message || error}`);
      return false;
    }
  }

  /** Service-account OAuth token for the Play Integrity decode API. */
  private async googleAccessToken(): Promise<string> {
    const dynamicImport = new Function('specifier', 'return import(specifier)') as (
      specifier: string,
    ) => Promise<any>;
    const { GoogleAuth } = await dynamicImport('google-auth-library');
    const auth = new GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/playintegrity'],
    });
    const client = await auth.getClient();
    const token = await client.getAccessToken();
    if (!token?.token) {
      throw new Error('Could not obtain a Google access token for Play Integrity');
    }
    return token.token;
  }
}
