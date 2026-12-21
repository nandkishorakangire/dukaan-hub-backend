import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  Injectable,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Readable } from 'node:stream';
import { assertSafeRemoteUrl } from './image-source';

export interface VideoStreamResult {
  status: number;
  headers: Record<string, string>;
  stream: Readable;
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

/**
 * Phase 2: authenticated range passthrough for progressive video and small
 * clips. It streams bytes with the upstream `Range` semantics and never
 * buffers or transforms the media, so large objects do not land in memory or
 * on the CDN disk cache.
 */
@Injectable()
export class VideoStreamService {
  private readonly allowedHosts: string[];
  private readonly timeoutMs: number;
  private readonly allowPrivateHosts: boolean;
  private readonly maxRedirects: number;

  constructor(private readonly config: ConfigService) {
    this.allowedHosts = this.config.get<string[]>('cdn.video.allowedHosts') ?? [];
    this.timeoutMs = Number(this.config.get<number>('cdn.video.requestTimeoutMs') ?? 8000);
    this.allowPrivateHosts = this.config.get<boolean>('cdn.allowPrivateHosts') === true;
    this.maxRedirects = 3;
  }

  async open(raw: Record<string, unknown>, range?: string): Promise<VideoStreamResult> {
    const source = firstValue(raw, 'src', 'url', 'source')?.trim();
    if (!source) throw new BadRequestException('"src" is required (an absolute http(s) media URL)');
    if (!/^https?:\/\//i.test(source)) {
      throw new BadRequestException('"src" must be an absolute http(s) media URL');
    }

    let current = source;
    for (let hop = 0; hop <= this.maxRedirects; hop += 1) {
      const url = await assertSafeRemoteUrl(current, {
        allowedHosts: this.allowedHosts,
        maxBytes: Number.MAX_SAFE_INTEGER,
        timeoutMs: this.timeoutMs,
        allowPrivateHosts: this.allowPrivateHosts,
      });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const response = await fetch(url, {
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            ...(range ? { range } : {}),
            accept: 'video/*,audio/*,application/octet-stream,*/*;q=0.5',
            'user-agent': 'DukaanHub-CDN/1.0',
          },
        });

        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get('location');
          await response.body?.cancel().catch(() => undefined);
          if (!location) throw new BadGatewayException('Upstream redirect had no location');
          current = new URL(location, url).toString();
          continue;
        }

        if (response.status !== 200 && response.status !== 206) {
          throw new BadGatewayException(`Upstream media responded with ${response.status}`);
        }

        const contentType = (response.headers.get('content-type') ?? '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        if (
          !contentType.startsWith('video/') &&
          !contentType.startsWith('audio/') &&
          contentType !== 'application/octet-stream'
        ) {
          throw new UnsupportedMediaTypeException('Upstream source is not audio/video');
        }
        if (!response.body) throw new BadGatewayException('Upstream media had no body');

        const headers: Record<string, string> = { 'cache-control': 'private, no-store' };
        for (const name of [
          'content-type',
          'content-length',
          'content-range',
          'accept-ranges',
          'etag',
          'last-modified',
        ]) {
          const value = response.headers.get(name);
          if (value) headers[name] = value;
        }

        return {
          status: response.status,
          headers,
          stream: Readable.fromWeb(response.body as any),
        };
      } catch (error: any) {
        if (error instanceof HttpException) throw error;
        if (error?.name === 'AbortError') {
          throw new BadGatewayException('Upstream media request timed out');
        }
        throw new BadGatewayException(`Could not fetch upstream media: ${error?.message || error}`);
      } finally {
        clearTimeout(timer);
      }
    }

    throw new BadGatewayException('Too many upstream redirects');
  }
}
