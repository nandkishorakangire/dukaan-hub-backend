import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { CdnService } from './cdn.service';

jest.setTimeout(30000);

const settings: Record<string, unknown> = {
  'cdn.allowedHosts': ['images.unsplash.com'],
  'cdn.cacheDir': 'cdn-cache',
  'cdn.cacheMaxAgeSeconds': 60,
  'cdn.maxDimension': 512,
  'cdn.maxSourceBytes': 1024 * 1024,
  'cdn.requestTimeoutMs': 1000,
  'cdn.defaultQuality': 72,
  'cdn.allowPrivateHosts': false,
  publicBaseUrl: 'https://api.test',
};

describe('CdnService', () => {
  let root: string;
  let service: CdnService;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'cdn-test-'));
    await mkdir(join(root, 'public'), { recursive: true });
    const png = await sharp({
      create: { width: 8, height: 4, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();
    await writeFile(join(root, 'public', 'sample.png'), png);

    const config = { get: (key: string) => settings[key] } as any;
    const storage = { getLocalRoot: () => root } as any;
    service = new CdnService(config, storage);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('resizes and transcodes a local image, then serves it from cache', async () => {
    const first = await service.render(
      { src: '/public/sample.png', w: '4', fm: 'webp' },
      'image/webp',
    );

    expect(first.contentType).toBe('image/webp');
    expect(first.cache).toBe('MISS');
    const meta = await sharp(first.buffer).metadata();
    expect(meta.width).toBe(4);
    expect(meta.height).toBe(2);

    const second = await service.render(
      { src: '/public/sample.png', w: '4', fm: 'webp' },
      'image/webp',
    );
    expect(second.cache).toBe('HIT');
    expect(second.etag).toBe(first.etag);
    expect(second.buffer.equals(first.buffer)).toBe(true);
  });

  it('negotiates avif from Accept when fm is auto', async () => {
    const result = await service.render(
      { src: '/public/sample.png', w: '4', fm: 'auto' },
      'image/avif,image/webp',
    );
    expect(result.contentType).toBe('image/avif');
  });

  it('rejects sources outside /public', async () => {
    await expect(service.render({ src: '/files/secret.png' }, 'image/webp')).rejects.toThrow();
  });

  it('serves our own public host locally, without a network fetch', async () => {
    const result = await service.render(
      { src: 'https://api.test/public/sample.png', w: '4', fm: 'webp' },
      'image/webp',
    );
    expect(result.source).toBe('local');
    expect(result.contentType).toBe('image/webp');
  });

  it('refuses non-public paths on our own host', async () => {
    await expect(
      service.render({ src: 'https://api.test/api/v1/products' }, 'image/webp'),
    ).rejects.toThrow();
  });

  it('reports and purges the origin-shield cache', async () => {
    await service.render({ src: '/public/sample.png', w: '4', fm: 'webp' }, 'image/webp');

    const stats = await service.getCacheStats();
    expect(stats.files).toBeGreaterThanOrEqual(1);
    expect(stats.bytes).toBeGreaterThan(0);

    const purged = await service.purgeCache();
    expect(purged.removed).toBe(stats.files);
    expect((await service.getCacheStats()).files).toBe(0);
  });

  it('exposes a secret-free status snapshot with counters', async () => {
    await service.render({ src: '/public/sample.png', w: '4', fm: 'webp' }, 'image/webp');
    await service.render({ src: '/public/sample.png', w: '4', fm: 'webp' }, 'image/webp');

    const status = await service.status();
    expect(status).toMatchObject({
      service: 'image-cdn',
      allowedHosts: 1,
      allowPrivateHosts: false,
      sharedCache: false,
    });
    expect(status.counters).toMatchObject({ 'cdn.requests': 2, 'cdn.hits': 1, 'cdn.misses': 1 });
  });
});
