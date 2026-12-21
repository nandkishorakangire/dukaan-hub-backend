import {
  detectManifestKind,
  rewriteDashManifest,
  rewriteHlsManifest,
  signManifestToken,
  verifyManifestToken,
} from './manifest-rewrite';

const options = {
  manifestUrl: 'https://origin.test/hls/live/1/master.m3u8',
  origin: 'https://cdn.test',
  tokenParam: 'hdnts',
  token: 'tok~abc',
};

describe('detectManifestKind', () => {
  it('detects HLS by extension, content type and body', () => {
    expect(detectManifestKind('https://x/master.m3u8', '', '')).toBe('hls');
    expect(detectManifestKind('https://x/master', 'application/vnd.apple.mpegurl', '')).toBe('hls');
    expect(detectManifestKind('https://x/master', '', '#EXTM3U\n')).toBe('hls');
  });

  it('detects DASH by extension, content type and body', () => {
    expect(detectManifestKind('https://x/manifest.mpd', '', '')).toBe('dash');
    expect(detectManifestKind('https://x/manifest', 'application/dash+xml', '')).toBe('dash');
    expect(detectManifestKind('https://x/manifest', 'text/xml', '<?xml?><MPD></MPD>')).toBe('dash');
  });

  it('returns null for something that is neither', () => {
    expect(detectManifestKind('https://x/video.mp4', 'video/mp4', 'binary')).toBeNull();
  });
});

describe('manifest tokens', () => {
  const secret = 'test-secret';
  const expiresAt = Date.now() + 60_000;

  it('round-trips a valid token', () => {
    const token = signManifestToken({ secret, pathPrefix: '/hls/1/', expiresAt });
    expect(
      verifyManifestToken(token, { secret, path: '/hls/1/segment.ts', now: Date.now() }),
    ).toBe(true);
  });

  it('rejects expired, wrong-path and tampered tokens', () => {
    const token = signManifestToken({ secret, pathPrefix: '/hls/1/', expiresAt });
    expect(
      verifyManifestToken(token, {
        secret,
        path: '/hls/1/segment.ts',
        now: expiresAt + 1000,
      }),
    ).toBe(false);
    expect(
      verifyManifestToken(token, { secret, path: '/other/segment.ts', now: Date.now() }),
    ).toBe(false);
    expect(
      verifyManifestToken(token.replace('hmac=', 'hmac=x'), {
        secret,
        path: '/hls/1/segment.ts',
        now: Date.now(),
      }),
    ).toBe(false);
  });

  it('binds tokens to a user and requires the bound context', () => {
    const token = signManifestToken({
      secret,
      pathPrefix: '/hls/',
      expiresAt,
      clientIp: '203.0.113.9',
      userId: 'user-1',
    });
    expect(
      verifyManifestToken(token, {
        secret,
        path: '/hls/a.ts',
        now: Date.now(),
        clientIp: '203.0.113.9',
        userId: 'user-1',
      }),
    ).toBe(true);
    expect(
      verifyManifestToken(token, { secret, path: '/hls/a.ts', now: Date.now(), userId: 'user-1' }),
    ).toBe(false);
    expect(
      verifyManifestToken(token, {
        secret,
        path: '/hls/a.ts',
        now: Date.now(),
        clientIp: '203.0.113.9',
        userId: 'user-2',
      }),
    ).toBe(false);
  });

  it('honours IP binding', () => {
    const token = signManifestToken({
      secret,
      pathPrefix: '/hls/',
      expiresAt,
      clientIp: '203.0.113.9',
    });
    expect(
      verifyManifestToken(token, {
        secret,
        path: '/hls/a.ts',
        now: Date.now(),
        clientIp: '203.0.113.9',
      }),
    ).toBe(true);
    expect(
      verifyManifestToken(token, {
        secret,
        path: '/hls/a.ts',
        now: Date.now(),
        clientIp: '198.51.100.1',
      }),
    ).toBe(false);
  });
});

describe('rewriteHlsManifest', () => {
  const body = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",URI="audio/en.m3u8"',
    '#EXT-X-KEY:METHOD=AES-128,URI="keys/k1.key"',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
    '360p/index.m3u8',
    '#EXTINF:6.0,',
    'segments/1.ts',
    'https://ads.test/skip.m3u8',
  ].join('\n');

  it('rewrites relative URIs and embeds the token', () => {
    const output = rewriteHlsManifest(body, options);
    expect(output).toContain(
      'URI="https://cdn.test/hls/live/1/audio/en.m3u8?hdnts=tok~abc"',
    );
    expect(output).toContain('URI="https://cdn.test/hls/live/1/keys/k1.key?hdnts=tok~abc"');
    expect(output).toContain('https://cdn.test/hls/live/1/360p/index.m3u8?hdnts=tok~abc');
    expect(output).toContain('https://cdn.test/hls/live/1/segments/1.ts?hdnts=tok~abc');
  });

  it('leaves foreign absolute origins alone', () => {
    expect(rewriteHlsManifest(body, options)).toContain('https://ads.test/skip.m3u8');
  });

  it('keeps the upstream origin when no CDN origin is configured', () => {
    const output = rewriteHlsManifest(body, { ...options, origin: undefined });
    expect(output).toContain('https://origin.test/hls/live/1/segments/1.ts?hdnts=tok~abc');
  });
});

describe('rewriteDashManifest', () => {
  const body = [
    '<MPD>',
    '  <Period>',
    '    <BaseURL>https://origin.test/dash/</BaseURL>',
    '    <SegmentTemplate media="$RepresentationID$/$RepresentationID$_$Number$.m4v"',
    '      initialization="$RepresentationID$/$RepresentationID$_0.m4v"/>',
    '    <SegmentURL media="seg-1.m4s"/>',
    '  </Period>',
    '</MPD>',
  ].join('\n');

  it('rewrites BaseURL and SegmentTemplate placeholders', () => {
    const output = rewriteDashManifest(body, {
      manifestUrl: 'https://origin.test/dash/manifest.mpd',
      origin: 'https://cdn.test',
      tokenParam: 'tk',
      token: 't',
    });
    expect(output).toContain('<BaseURL>https://cdn.test/dash/</BaseURL>');
    expect(output).toContain(
      'media="https://cdn.test/dash/$RepresentationID$/$RepresentationID$_$Number$.m4v?tk=t"',
    );
    expect(output).toContain(
      'initialization="https://cdn.test/dash/$RepresentationID$/$RepresentationID$_0.m4v?tk=t"',
    );
    expect(output).toContain('media="https://cdn.test/dash/seg-1.m4s?tk=t"');
  });
});
