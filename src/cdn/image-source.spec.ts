import { ForbiddenException } from '@nestjs/common';
import { resolve } from 'node:path';
import { isHostAllowed, isPrivateAddress, localImagePath, selfUrlPath, sizedUpstreamUrl, sourceKind, swapOrigin } from './image-source';

describe('isHostAllowed', () => {
  it('matches exact hosts, subdomains and the wildcard', () => {
    expect(isHostAllowed('images.unsplash.com', ['images.unsplash.com'])).toBe(true);
    expect(isHostAllowed('a.picsum.photos', ['picsum.photos'])).toBe(true);
    expect(isHostAllowed('evilpicsum.photos', ['picsum.photos'])).toBe(false);
    expect(isHostAllowed('anything.dev', ['*'])).toBe(true);
    expect(isHostAllowed('anything.dev', [])).toBe(false);
  });
});

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
  ])('blocks %s', (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700::1111'])('allows public %s', (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });

  it('fails closed for values that are not addresses', () => {
    expect(isPrivateAddress('not-an-ip')).toBe(true);
  });
});

describe('localImagePath', () => {
  const root = resolve('tmp/storage');

  it('resolves paths under /public', () => {
    expect(localImagePath(root, '/public/media/a.png')).toBe(resolve(root, 'public/media/a.png'));
    expect(localImagePath(root, 'local:public/media/a.png')).toBe(
      resolve(root, 'public/media/a.png'),
    );
  });

  it('blocks traversal out of /public', () => {
    expect(() => localImagePath(root, '/public/../files/secret.pdf')).toThrow(ForbiddenException);
  });

  it('blocks private storage areas', () => {
    expect(() => localImagePath(root, '/files/secret.pdf')).toThrow(ForbiddenException);
  });
});

describe('self-domain classification', () => {
  const base = 'https://api.dukaanhub.test';

  it('recognises our own host and returns its path', () => {
    expect(selfUrlPath(`${base}/public/media/a.png`, base)).toBe('/public/media/a.png');
    expect(selfUrlPath('https://other.test/public/a.png', base)).toBeNull();
    expect(selfUrlPath('/public/a.png', base)).toBeNull();
  });

  it('separates local public media from outside-domain public URLs', () => {
    expect(sourceKind(`${base}/public/media/a.png`, base)).toBe('local');
    expect(sourceKind('/public/media/a.png', base)).toBe('local');
    expect(sourceKind('https://images.unsplash.com/photo-1', base)).toBe('remote');
  });
});

describe('swapOrigin', () => {
  it('keeps path and query while changing the origin', () => {
    expect(swapOrigin('https://a.test/x/y?z=1', 'https://mirror.test/base')).toBe(
      'https://mirror.test/x/y?z=1',
    );
  });

  it('returns the input for an invalid origin', () => {
    expect(swapOrigin('https://a.test/x', 'not a url')).toBe('https://a.test/x');
  });
});

describe('sizedUpstreamUrl', () => {  it('sizes Unsplash upstreams while keeping existing quality', () => {
    const url = new URL(sizedUpstreamUrl('https://images.unsplash.com/photo-1?w=400&q=80', 800));
    expect(url.searchParams.get('w')).toBe('800');
    expect(url.searchParams.get('q')).toBe('80');
    expect(url.searchParams.get('auto')).toBe('format');
    expect(url.searchParams.get('fit')).toBe('crop');
  });

  it('never shrinks an Unsplash source below its existing width', () => {
    const url = new URL(sizedUpstreamUrl('https://images.unsplash.com/photo-1?w=1200', 400));
    expect(url.searchParams.get('w')).toBe('1200');
  });

  it('rewrites the Picsum path size and keeps the ratio', () => {
    expect(sizedUpstreamUrl('https://picsum.photos/seed/x/400/600', 200)).toBe(
      'https://picsum.photos/seed/x/200/300',
    );
  });

  it('rewrites the Placehold path size and keeps colours/captions', () => {
    expect(
      sizedUpstreamUrl('https://placehold.co/120x120/e5e7eb/6b7280?text=Item', 240),
    ).toBe('https://placehold.co/240x240/e5e7eb/6b7280?text=Item');
  });

  it('leaves unknown hosts untouched', () => {
    const url = 'https://cdn.example.com/a.jpg?w=10';
    expect(sizedUpstreamUrl(url, 200)).toBe(url);
  });
});
