import { BadRequestException } from '@nestjs/common';
import { cacheKey, negotiateFormat, normalizeHexColor, parseImageQuery } from './image-query';

const limits = { maxDimension: 4096, defaultQuality: 72 };

describe('parseImageQuery', () => {
  it('reads canonical imgix-style names', () => {
    const query = parseImageQuery(
      {
        src: 'https://example.com/y.jpg',
        w: '320',
        h: '200',
        q: '50',
        fm: 'webp',
        fit: 'contain',
        blur: '2',
        mono: '1',
        bg: '#fff',
      },
      limits,
    );

    expect(query).toMatchObject({
      source: 'https://example.com/y.jpg',
      width: 320,
      height: 200,
      quality: 50,
      format: 'webp',
      fit: 'contain',
      blur: 2,
      monochrome: true,
      background: '#ffffff',
      dpr: 1,
    });
  });

  it('accepts aliases and applies dpr to the requested box', () => {
    const query = parseImageQuery(
      {
        url: 'https://example.com/y.jpg',
        width: '200',
        height: '100',
        quality: '80',
        format: 'jpg',
        grayscale: 'true',
        dpr: '2',
      },
      limits,
    );

    expect(query).toMatchObject({
      width: 400,
      height: 200,
      quality: 80,
      format: 'jpeg',
      monochrome: true,
      dpr: 2,
    });
  });

  it('defaults quality, fit and dpr', () => {
    const query = parseImageQuery({ src: '/public/a.png' }, limits);
    expect(query).toMatchObject({ quality: 72, fit: 'cover', dpr: 1, blur: 0, monochrome: false });
    expect(query.format).toBeUndefined();
  });

  it('understands auto=format', () => {
    const query = parseImageQuery({ src: '/public/a.png', auto: 'format,compress' }, limits);
    expect(query.autoFormat).toBe(true);
  });

  it('requires src', () => {
    expect(() => parseImageQuery({}, limits)).toThrow(BadRequestException);
    expect(() => parseImageQuery({ src: '   ' }, limits)).toThrow(BadRequestException);
  });

  it('rejects out-of-range and unknown values', () => {
    expect(() => parseImageQuery({ src: '/public/a.png', w: '99999' }, limits)).toThrow(
      BadRequestException,
    );
    expect(() => parseImageQuery({ src: '/public/a.png', q: '0' }, limits)).toThrow(
      BadRequestException,
    );
    expect(() => parseImageQuery({ src: '/public/a.png', fm: 'bmp' }, limits)).toThrow(
      BadRequestException,
    );
    expect(() => parseImageQuery({ src: '/public/a.png', fit: 'squish' }, limits)).toThrow(
      BadRequestException,
    );
    expect(() => parseImageQuery({ src: '/public/a.png', mono: 'maybe' }, limits)).toThrow(
      BadRequestException,
    );
    expect(() => parseImageQuery({ src: '/public/a.png', bg: 'not-a-colour' }, limits)).toThrow(
      BadRequestException,
    );
  });
});

describe('normalizeHexColor', () => {
  it.each([
    ['#fff', '#ffffff'],
    ['abc', '#aabbcc'],
    ['#11223344', '#11223344'],
  ])('expands %s to %s', (input, expected) => {
    expect(normalizeHexColor(input)).toBe(expected);
  });
});

describe('negotiateFormat', () => {
  const base = parseImageQuery({ src: '/public/a.png' }, limits);

  it('honours an explicit fm first', () => {
    expect(negotiateFormat('image/avif', { ...base, format: 'png' })).toBe('png');
  });

  it('negotiates avif, then webp, then jpeg', () => {
    expect(negotiateFormat('image/avif,image/webp', base)).toBe('avif');
    expect(negotiateFormat('image/webp,image/*', base)).toBe('webp');
    expect(negotiateFormat('image/png', base)).toBe('jpeg');
  });

  it('defaults to webp when no Accept header is sent', () => {
    expect(negotiateFormat(undefined, base)).toBe('webp');
    expect(negotiateFormat('*/*', base)).toBe('webp');
  });
});

describe('cacheKey', () => {
  it('is stable across equivalent sources and varies with the variant', () => {
    const a = parseImageQuery({ src: 'https://EXAMPLE.com/y.jpg#frag', w: '100' }, limits);
    const b = parseImageQuery({ src: 'https://example.com/y.jpg', w: '100' }, limits);
    const wider = parseImageQuery({ src: 'https://example.com/y.jpg', w: '200' }, limits);

    expect(cacheKey(a, 'webp')).toBe(cacheKey(b, 'webp'));
    expect(cacheKey(a, 'webp')).not.toBe(cacheKey(a, 'jpeg'));
    expect(cacheKey(a, 'webp')).not.toBe(cacheKey(wider, 'webp'));
  });
});
