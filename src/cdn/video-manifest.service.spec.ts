import { createClientAttestation } from './client-attestation';
import { verifyManifestToken } from './manifest-rewrite';
import { VideoManifestService } from './video-manifest.service';

const settings: Record<string, unknown> = {
  'cdn.video.allowedHosts': ['test.local'],
  'cdn.video.signingKey': 'secret',
  'cdn.video.tokenTtlSeconds': 300,
  'cdn.video.maxTokenTtlSeconds': 3600,
  'cdn.video.origin': 'https://cdn.test',
  'cdn.video.tokenParam': '__token__',
  'cdn.video.maxManifestBytes': 1024 * 1024,
  'cdn.video.requestTimeoutMs': 1000,
  'cdn.allowPrivateHosts': true,
};

const hls = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXTINF:6.0,', 'seg1.ts', ''].join('\n');

describe('VideoManifestService', () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn();
  let service: VideoManifestService;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as any;
    const config = { get: (key: string) => settings[key] } as any;
    service = new VideoManifestService(config);
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('rewrites an HLS manifest and embeds a verifiable token', async () => {
    fetchMock.mockResolvedValue(
      new Response(hls, {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }),
    );

    const result = await service.render({
      src: 'https://test.local/hls/live/master.m3u8',
      ttl: '120',
      sign: 'true',
    });

    expect(result.kind).toBe('hls');
    expect(result.tokenParam).toBe('__token__');
    expect(result.expiresAt).toBeGreaterThan(Date.now());
    expect(result.body).toContain('https://cdn.test/hls/live/seg1.ts?__token__=');

    const token = /__token__=([^&\s"]+)/.exec(result.body)?.[1] ?? '';
    expect(token).toContain('~hmac=');
    expect(
      verifyManifestToken(token, {
        secret: 'secret',
        path: '/hls/live/seg1.ts',
        now: Date.now(),
      }),
    ).toBe(true);
  });

  it('serves an unsigned manifest when signing is disabled', async () => {
    fetchMock.mockResolvedValue(
      new Response(hls, {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }),
    );

    const result = await service.render({
      src: 'https://test.local/hls/live/master.m3u8',
      sign: 'false',
    });

    expect(result.expiresAt).toBeUndefined();
    expect(result.body).not.toContain('__token__');
    expect(result.body).toContain('https://cdn.test/hls/live/seg1.ts');
  });

  it('rejects a source that is not an HLS/DASH manifest', async () => {
    fetchMock.mockResolvedValue(
      new Response('<html><body>hello</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );

    await expect(
      service.render({ src: 'https://test.local/page.html', sign: 'false' }),
    ).rejects.toThrow();
  });

  it('rejects hosts outside the allowlist before fetching', async () => {
    await expect(
      service.render({ src: 'https://evil.test/master.m3u8', sign: 'false' }),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('binds the token to IP and user when requested', async () => {
    fetchMock.mockResolvedValue(
      new Response(hls, {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }),
    );

    const result = await service.render(
      { src: 'https://test.local/hls/live/master.m3u8', sign: 'true', bindIp: '1' },
      { clientIp: '203.0.113.9', userId: 'user-1' },
    );

    expect(result.boundIp).toBe(true);
    expect(result.boundUser).toBe(true);
    const token = /__token__=([^&\s"]+)/.exec(result.body)?.[1] ?? '';
    expect(
      verifyManifestToken(token, {
        secret: 'secret',
        path: '/hls/live/seg1.ts',
        clientIp: '203.0.113.9',
        userId: 'user-1',
      }),
    ).toBe(true);
    expect(
      verifyManifestToken(token, {
        secret: 'secret',
        path: '/hls/live/seg1.ts',
        clientIp: '198.51.100.1',
        userId: 'user-1',
      }),
    ).toBe(false);
    expect(
      verifyManifestToken(token, {
        secret: 'secret',
        path: '/hls/live/seg1.ts',
        clientIp: '203.0.113.9',
        userId: 'user-2',
      }),
    ).toBe(false);
  });

  it('requires a known IP when bindIp is requested', async () => {
    await expect(
      service.render(
        { src: 'https://test.local/hls/live/master.m3u8', bindIp: '1' },
        { userId: 'user-1' },
      ),
    ).rejects.toThrow();
  });

  it('enforces first-party attestation when configured', async () => {
    const attested = new VideoManifestService({
      get: (key: string) =>
        ({
          ...settings,
          'cdn.video.attestation': 'hmac',
          'cdn.video.attestationKey': 'attest-secret',
          'cdn.video.attestationTtlSeconds': 300,
        })[key],
    } as any);

    await expect(
      attested.render(
        { src: 'https://test.local/hls/live/master.m3u8', sign: 'false' },
        { userId: 'user-1' },
      ),
    ).rejects.toThrow();

    fetchMock.mockResolvedValue(
      new Response(hls, {
        status: 200,
        headers: { 'content-type': 'application/vnd.apple.mpegurl' },
      }),
    );
    const attestation = createClientAttestation({ secret: 'attest-secret', userId: 'user-1' });
    await expect(
      attested.render(
        { src: 'https://test.local/hls/live/master.m3u8', sign: 'false' },
        { userId: 'user-1', attestation },
      ),
    ).resolves.toMatchObject({ kind: 'hls' });
  });
});
