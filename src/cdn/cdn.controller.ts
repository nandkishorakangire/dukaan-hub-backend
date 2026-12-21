import { Body, Controller, Get, Headers, Ip, Post, Query, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Public } from '../common/decorators/public.decorator';
import { CdnService } from './cdn.service';
import { DrmService } from './drm.service';
import { VideoManifestService } from './video-manifest.service';
import { VideoStreamService } from './video-stream.service';

@ApiTags('cdn')
@Controller('cdn')
export class CdnController {
  constructor(
    private readonly cdn: CdnService,
    private readonly videoManifest: VideoManifestService,
    private readonly videoStream: VideoStreamService,
    private readonly drm: DrmService,
  ) {}

  @Public()
  @Get('image')
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Serve a resized/transcoded image using CDN-style query parameters',
  })
  @ApiQuery({
    name: 'src',
    required: true,
    description: 'Absolute http(s) image URL or a local /public/... storage path',
  })
  @ApiQuery({ name: 'w', required: false, description: 'Target width in device pixels (alias: width)' })
  @ApiQuery({ name: 'h', required: false, description: 'Target height in device pixels (alias: height)' })
  @ApiQuery({ name: 'q', required: false, description: 'Quality 1-100 (alias: quality)' })
  @ApiQuery({ name: 'fm', required: false, description: 'Output format: jpeg|png|webp|avif|gif|auto (alias: format)' })
  @ApiQuery({ name: 'fit', required: false, description: 'cover|contain|fill|inside|outside' })
  @ApiQuery({ name: 'auto', required: false, description: 'auto=format negotiates the format from Accept' })
  @ApiQuery({ name: 'dpr', required: false, description: 'Device pixel ratio 1-3' })
  @ApiQuery({ name: 'blur', required: false, description: 'Gaussian blur sigma 0-100' })
  @ApiQuery({ name: 'mono', required: false, description: 'Grayscale flag (alias: grayscale)' })
  @ApiQuery({ name: 'bg', required: false, description: 'Background hex colour used for contain/fill' })
  async image(
    @Query() query: Record<string, string | string[] | undefined>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    let result;
    try {
      result = await this.cdn.render(query, req.headers.accept);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) res.setHeader('Retry-After', '1');
      throw error;
    }

    res.setHeader('Content-Type', result.contentType);
    res.setHeader(
      'Cache-Control',
      `public, max-age=${this.cdn.cacheSeconds}, immutable, stale-while-revalidate=86400`,
    );
    res.setHeader('ETag', result.etag);
    res.setHeader('Vary', 'Accept');
    res.setHeader('X-Cache', result.cache);
    res.setHeader('X-Image-Source', result.source);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const ifNoneMatch = req.headers['if-none-match'];
    if (
      ifNoneMatch &&
      ifNoneMatch.split(',').some((tag) => tag.trim() === result.etag)
    ) {
      res.status(304).end();
      return;
    }

    res.setHeader('Content-Length', String(result.buffer.length));
    res.end(result.buffer);
  }

  @Get('video/manifest')
  @ApiBearerAuth()
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Sign and rewrite an HLS/DASH manifest without proxying video bytes',
  })
  @ApiQuery({
    name: 'src',
    required: true,
    description: 'Absolute http(s) HLS (.m3u8) or DASH (.mpd) manifest URL',
  })
  @ApiQuery({
    name: 'ttl',
    required: false,
    description: 'Token lifetime in seconds (60 to the configured maximum)',
  })
  @ApiQuery({
    name: 'sign',
    required: false,
    description: 'true/false; defaults to true when a signing key is configured',
  })
  @ApiQuery({
    name: 'prefix',
    required: false,
    description: 'Path prefix the token authorizes (ACL); defaults to the manifest directory',
  })
  @ApiQuery({
    name: 'tokenParam',
    required: false,
    description: 'Query parameter that carries the token (default __token__)',
  })
  @ApiQuery({
    name: 'bindIp',
    required: false,
    description: 'Bind the token to the client IP (requires forwarded-for/trust-proxy config)',
  })
  @ApiHeader({
    name: 'x-client-attestation',
    required: false,
    description: 'First-party attestation when VIDEO_CDN_ATTESTATION=hmac',
  })
  async videoManifestRoute(
    @Query() query: Record<string, string | string[] | undefined>,
    @Ip() clientIp: string,
    @Headers('x-client-attestation') attestation: string | undefined,
    @CurrentUser('id') userId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const result = await this.videoManifest.render(query, { clientIp, userId, attestation });
    res.setHeader('Content-Type', `${result.contentType}; charset=utf-8`);
    res.setHeader('Cache-Control', result.expiresAt ? 'private, no-store' : 'public, max-age=5');
    res.setHeader('X-Manifest-Kind', result.kind);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (result.expiresAt) {
      res.setHeader('X-Manifest-Expires', new Date(result.expiresAt).toISOString());
      res.setHeader('X-Token-Param', result.tokenParam ?? '');
      res.setHeader('X-Manifest-Token-Version', '1');
      res.setHeader(
        'X-Manifest-Bound',
        [result.boundIp ? 'ip' : '', result.boundUser ? 'user' : ''].filter(Boolean).join(',') ||
          'none',
      );
    }
    const drm = query.drm;
    if (drm !== undefined) {
      const issued = this.drm.issuePlaybackToken(drm, userId);
      res.setHeader('X-DRM-System', issued.system);
      res.setHeader('X-DRM-Token', issued.token);
      res.setHeader('X-DRM-Expires', new Date(issued.expiresAt).toISOString());
    }
    return result.body;
  }

  @Get('drm/policy')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Configured DRM systems for this deployment' })
  drmPolicy() {
    return this.drm.policy();
  }

  @Post('drm/license')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Authorize and proxy a DRM license request to the configured license server',
  })
  async drmLicense(
    @Body() body: { system?: string; challenge?: string; playbackToken?: string },
    @CurrentUser('id') userId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.drm.license({
      system: body?.system ?? '',
      challenge: body?.challenge ?? '',
      playbackToken: body?.playbackToken ?? '',
      userId,
    });
    res.status(result.status);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(result.body);
  }

  @Get('video')
  @ApiBearerAuth()
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Stream a video/audio object with Range support (no transform)',
  })
  @ApiQuery({
    name: 'src',
    required: true,
    description: 'Absolute http(s) media URL',
  })
  @ApiHeader({
    name: 'range',
    required: false,
    description: 'HTTP byte range, e.g. bytes=0-1023',
  })
  async videoStreamRoute(
    @Query() query: Record<string, string | string[] | undefined>,
    @Headers('range') range: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.videoStream.open(query, range);
    res.status(result.status);
    for (const [name, value] of Object.entries(result.headers)) res.setHeader(name, value);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    result.stream.on('error', () => res.destroy());
    req.on('close', () => result.stream.destroy());
    result.stream.pipe(res);
  }

  @Public()
  @Get('status')
  @ApiOperation({ summary: 'Image CDN operational status (no secrets)' })
  status() {
    return this.cdn.status();
  }
}
