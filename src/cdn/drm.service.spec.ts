import { DrmService } from './drm.service';

const settings: Record<string, unknown> = {
  'cdn.drm.enabled': true,
  'cdn.drm.licenseUrls.widevine': 'https://license.test/widevine',
  'cdn.drm.licenseUrls.fairplay': '',
  'cdn.drm.licenseUrls.playready': '',
  'cdn.drm.serviceToken': 'service-token',
  'cdn.drm.tokenSecret': 'drm-secret',
  'cdn.drm.tokenTtlSeconds': 300,
  'cdn.drm.requestTimeoutMs': 1000,
  'cdn.drm.maxLicenseBytes': 1024,
};

describe('DrmService', () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn();
  let service: DrmService;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as any;
    service = new DrmService({ get: (key: string) => settings[key] } as any);
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('reports the configured systems', () => {
    expect(service.policy()).toMatchObject({
      enabled: true,
      systems: ['widevine'],
      keyDelivery: 'authorized-license-gateway',
    });
  });

  it('authorizes a license request and proxies it to the license server', async () => {
    const issued = service.issuePlaybackToken('widevine', 'user-1');
    fetchMock.mockResolvedValue(
      new Response(Buffer.from('license-bytes'), {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      }),
    );

    const result = await service.license({
      system: 'widevine',
      challenge: Buffer.from('challenge').toString('base64'),
      playbackToken: issued.token,
      userId: 'user-1',
    });

    expect(result.body.toString()).toBe('license-bytes');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://license.test/widevine',
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: 'Bearer service-token' }),
      }),
    );
  });

  it('rejects a missing, expired or wrong-user playback token', async () => {
    const issued = service.issuePlaybackToken('widevine', 'user-1');
    await expect(
      service.license({
        system: 'widevine',
        challenge: Buffer.from('x').toString('base64'),
        playbackToken: 'nope',
        userId: 'user-1',
      }),
    ).rejects.toThrow();
    await expect(
      service.license({
        system: 'widevine',
        challenge: Buffer.from('x').toString('base64'),
        playbackToken: issued.token,
        userId: 'user-2',
      }),
    ).rejects.toThrow();
  });

  it('rejects unconfigured systems', async () => {
    const issued = service.issuePlaybackToken('widevine', 'user-1');
    await expect(
      service.license({
        system: 'fairplay',
        challenge: Buffer.from('x').toString('base64'),
        playbackToken: issued.token,
        userId: 'user-1',
      }),
    ).rejects.toThrow();
  });
});
