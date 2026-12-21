import { VideoStreamService } from './video-stream.service';

const settings: Record<string, unknown> = {
  'cdn.video.allowedHosts': ['video.test'],
  'cdn.video.requestTimeoutMs': 1000,
  'cdn.allowPrivateHosts': true,
};

async function read(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

describe('VideoStreamService', () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn();
  let service: VideoStreamService;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as any;
    service = new VideoStreamService({ get: (key: string) => settings[key] } as any);
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('forwards Range and streams the upstream bytes', async () => {
    fetchMock.mockResolvedValue(
      new Response(Buffer.from('0123456789'), {
        status: 206,
        headers: {
          'content-type': 'video/mp4',
          'content-range': 'bytes 0-9/100',
          'accept-ranges': 'bytes',
          'content-length': '10',
        },
      }),
    );

    const result = await service.open({ src: 'https://video.test/clip.mp4' }, 'bytes=0-9');

    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({
        headers: expect.objectContaining({ range: 'bytes=0-9' }),
      }),
    );
    expect(result.status).toBe(206);
    expect(result.headers['content-range']).toBe('bytes 0-9/100');
    expect(result.headers['cache-control']).toBe('private, no-store');
    expect((await read(result.stream)).toString()).toBe('0123456789');
  });

  it('follows redirects with the same checks', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: 'https://video.test/final.mp4' } }),
      )
      .mockResolvedValueOnce(
        new Response(Buffer.from('ok'), {
          status: 200,
          headers: { 'content-type': 'video/mp4' },
        }),
      );

    const result = await service.open({ src: 'https://video.test/start.mp4' });
    expect(result.status).toBe(200);
    expect((await read(result.stream)).toString()).toBe('ok');
  });

  it('rejects non-media content types', async () => {
    fetchMock.mockResolvedValue(
      new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    );
    await expect(service.open({ src: 'https://video.test/page' })).rejects.toThrow();
  });

  it('rejects hosts outside the allowlist before fetching', async () => {
    await expect(service.open({ src: 'https://evil.test/clip.mp4' })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('requires an absolute http(s) source', async () => {
    await expect(service.open({ src: '/local.mp4' })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
