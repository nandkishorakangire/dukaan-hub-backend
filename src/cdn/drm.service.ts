import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { signManifestToken, verifyManifestToken } from './manifest-rewrite';

export const DRM_SYSTEMS = ['widevine', 'fairplay', 'playready'] as const;
export type DrmSystem = (typeof DRM_SYSTEMS)[number];

export interface DrmLicenseResult {
  status: number;
  contentType: string;
  body: Buffer;
}

/**
 * DRM authorization gateway.
 *
 * This is the backend's real DRM role: authorize a viewer, bind the license to
 * a short-lived playback token, and forward the license challenge to a license
 * server. It does **not** manage content keys or issue licenses itself - those
 * stay in a self-managed license server / KMS (Widevine, PlayReady, FairPlay).
 */
@Injectable()
export class DrmService {
  private readonly enabled: boolean;
  private readonly licenseUrls: Record<DrmSystem, string>;
  private readonly serviceToken: string;
  private readonly tokenSecret: string;
  private readonly tokenTtlSeconds: number;
  private readonly requestTimeoutMs: number;
  private readonly maxLicenseBytes: number;

  constructor(config: ConfigService) {
    this.enabled = config.get<boolean>('cdn.drm.enabled') === true;
    this.licenseUrls = {
      widevine: config.get<string>('cdn.drm.licenseUrls.widevine') ?? '',
      fairplay: config.get<string>('cdn.drm.licenseUrls.fairplay') ?? '',
      playready: config.get<string>('cdn.drm.licenseUrls.playready') ?? '',
    };
    this.serviceToken = config.get<string>('cdn.drm.serviceToken') ?? '';
    this.tokenSecret = config.get<string>('cdn.drm.tokenSecret') ?? '';
    this.tokenTtlSeconds = Number(config.get<number>('cdn.drm.tokenTtlSeconds') ?? 300);
    this.requestTimeoutMs = Number(config.get<number>('cdn.drm.requestTimeoutMs') ?? 8000);
    this.maxLicenseBytes = Number(config.get<number>('cdn.drm.maxLicenseBytes') ?? 512 * 1024);
  }

  isSystem(value: unknown): value is DrmSystem {
    return typeof value === 'string' && (DRM_SYSTEMS as readonly string[]).includes(value);
  }

  policy() {
    return {
      enabled: this.enabled,
      systems: DRM_SYSTEMS.filter((system) => !!this.licenseUrls[system]),
      keyDelivery: 'authorized-license-gateway',
    };
  }

  /** Mints the short-lived token a license request must present. */
  issuePlaybackToken(
    system: unknown,
    userId?: string,
  ): { system: DrmSystem; token: string; expiresAt: number } {
    if (!this.isSystem(system)) {
      throw new BadRequestException('"drm" must be widevine, fairplay or playready');
    }
    if (!this.enabled) throw new ServiceUnavailableException('DRM is not configured');
    if (!this.tokenSecret) {
      throw new ServiceUnavailableException('VIDEO_DRM_TOKEN_SECRET is not configured');
    }

    const expiresAt = Date.now() + this.tokenTtlSeconds * 1000;
    return {
      system,
      token: signManifestToken({
        secret: this.tokenSecret,
        pathPrefix: `drm:${system}`,
        expiresAt,
        userId,
      }),
      expiresAt,
    };
  }

  async license(input: {
    system: string;
    challenge: string;
    playbackToken: string;
    userId?: string;
  }): Promise<DrmLicenseResult> {
    if (!this.enabled) throw new ServiceUnavailableException('DRM is not configured');
    if (!this.isSystem(input.system)) {
      throw new BadRequestException('"system" must be widevine, fairplay or playready');
    }

    const system = input.system;
    const licenseUrl = this.licenseUrls[system];
    if (!licenseUrl) throw new BadRequestException(`DRM system "${system}" is not configured`);

    const authorized = verifyManifestToken(input.playbackToken ?? '', {
      secret: this.tokenSecret,
      path: `drm:${system}`,
      userId: input.userId,
    });
    if (!authorized) throw new ForbiddenException('Invalid or expired DRM playback token');

    const challenge = Buffer.from(input.challenge ?? '', 'base64');
    if (challenge.length === 0) {
      throw new BadRequestException('"challenge" must be base64 license challenge bytes');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const response = await fetch(licenseUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/octet-stream',
          ...(this.serviceToken ? { authorization: `Bearer ${this.serviceToken}` } : {}),
        },
        body: challenge,
      });
      const body = Buffer.from(await response.arrayBuffer());
      if (body.length > this.maxLicenseBytes) {
        throw new BadGatewayException('License response is too large');
      }
      return {
        status: response.status,
        contentType: response.headers.get('content-type') ?? 'application/octet-stream',
        body,
      };
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      if (error?.name === 'AbortError') {
        throw new BadGatewayException('License server timed out');
      }
      throw new BadGatewayException(`License server request failed: ${error?.message || error}`);
    } finally {
      clearTimeout(timer);
    }
  }
}
