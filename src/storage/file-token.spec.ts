import { decodeFileToken, encodeFileToken } from './file-token';

const base = { v: 1, ts: Date.now(), ext: '.png', size: 10, kind: 'image' };

describe('file token provider tags', () => {
  it.each(['local', 's3', 'r2', 'b2', 'supabase', 'gcs', 'ut', 'cl', 'ik', 'aw'])(
    'round-trips the %s tag',
    (provider) => {
      const token = encodeFileToken({ ...base, p: provider, uid: 'user-1' }, 'user-1');
      expect(decodeFileToken(token, 'user-1')?.p).toBe(provider);
    },
  );

  it.each([
    ['uploadthing', 'ut'],
    ['cloudinary', 'cl'],
    ['imagekit', 'ik'],
    ['appwrite', 'aw'],
  ])('accepts "%s" as an input alias for %s', (alias, expected) => {
    const token = encodeFileToken({ ...base, p: alias, uid: 'user-1' }, 'user-1');
    expect(decodeFileToken(token, 'user-1')?.p).toBe(expected);
  });

  it('returns null for the wrong secret', () => {
    const token = encodeFileToken({ ...base, p: 'r2', uid: 'user-1' }, 'user-1');
    expect(decodeFileToken(token, 'user-2')).toBeNull();
  });
});
