import {
  createClientAttestation,
  FirebaseAppCheckVerifier,
  PlayIntegrityVerifier,
  verifyClientAttestation,
  WebhookAttestationVerifier,
} from './client-attestation';

describe('client attestation', () => {
  const secret = 'attestation-secret';
  const now = 1_700_000_000_000;

  it('accepts a fresh signature for the same user', () => {
    const value = createClientAttestation({ secret, userId: 'user-1', now });
    expect(verifyClientAttestation(value, { secret, userId: 'user-1', ttlSeconds: 300, now })).toBe(
      true,
    );
  });

  it('rejects expired signatures', () => {
    const value = createClientAttestation({ secret, userId: 'user-1', now });
    expect(
      verifyClientAttestation(value, {
        secret,
        userId: 'user-1',
        ttlSeconds: 300,
        now: now + 301_000,
      }),
    ).toBe(false);
  });

  it('rejects a different user or a tampered signature', () => {
    const value = createClientAttestation({ secret, userId: 'user-1', now });
    expect(verifyClientAttestation(value, { secret, userId: 'user-2', ttlSeconds: 300, now })).toBe(
      false,
    );
    expect(
      verifyClientAttestation(value.replace(/:.*/, ':tampered'), {
        secret,
        userId: 'user-1',
        ttlSeconds: 300,
        now,
      }),
    ).toBe(false);
  });

  it('rejects missing values and missing secrets', () => {
    expect(verifyClientAttestation(undefined, { secret, ttlSeconds: 300, now })).toBe(false);
    const value = createClientAttestation({ secret, now });
    expect(verifyClientAttestation(value, { secret: '', ttlSeconds: 300, now })).toBe(false);
  });
});

describe('PlayIntegrityVerifier', () => {
  const now = 1_700_000_000_000;
  const payload = (overrides: Record<string, unknown> = {}) => ({
    tokenPayloadExternal: {
      requestDetails: {
        requestPackageName: 'com.dukaanhub.app',
        timestampMillis: String(now),
      },
      appIntegrity: { appRecognitionVerdict: 'PLAY_RECOGNIZED' },
      deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'] },
      ...overrides,
    },
  });

  const verifier = (body: unknown, status = 200) =>
    new PlayIntegrityVerifier({
      packageName: 'com.dukaanhub.app',
      ttlSeconds: 300,
      accessToken: async () => 'access-token',
      fetchImpl: jest.fn(
        async () =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
      ),
      now: () => now,
    });

  it('accepts a valid Android integrity token', async () => {
    expect(await verifier(payload()).verify('token')).toBe(true);
  });

  it('rejects wrong package, stale timestamp, bad app verdict and missing device integrity', async () => {
    expect(
      await verifier(
        payload({
          requestDetails: { requestPackageName: 'com.other', timestampMillis: String(now) },
        }),
      ).verify('token'),
    ).toBe(false);
    expect(
      await verifier(
        payload({
          requestDetails: {
            requestPackageName: 'com.dukaanhub.app',
            timestampMillis: String(now - 301_000),
          },
        }),
      ).verify('token'),
    ).toBe(false);
    expect(
      await verifier(payload({ appIntegrity: { appRecognitionVerdict: 'UNRECOGNIZED_VERSION' } })).verify(
        'token',
      ),
    ).toBe(false);
    expect(
      await verifier(payload({ deviceIntegrity: { deviceRecognitionVerdict: [] } })).verify('token'),
    ).toBe(false);
  });

  it('rejects a failed decode response', async () => {
    expect(await verifier({}, 403).verify('token')).toBe(false);
  });
});

describe('WebhookAttestationVerifier', () => {
  it('accepts only an explicit { valid: true } response', async () => {
    const fetchImpl = jest.fn(async () =>
      new Response(JSON.stringify({ valid: true }), { status: 200 }),
    );
    const verifier = new WebhookAttestationVerifier({
      url: 'https://verify.test',
      token: 'token',
      fetchImpl,
    });
    expect(await verifier.verify('attestation', { userId: 'user-1' })).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://verify.test',
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: 'Bearer token' }),
      }),
    );
  });

  it('rejects missing values and invalid responses', async () => {
    const invalid = new WebhookAttestationVerifier({
      url: 'https://verify.test',
      fetchImpl: jest.fn(async () => new Response(JSON.stringify({ valid: false }), { status: 200 })),
    });
    expect(await invalid.verify(undefined)).toBe(false);
    expect(await invalid.verify('attestation')).toBe(false);
  });
});

describe('FirebaseAppCheckVerifier', () => {
  it('accepts a token the verifier approves', async () => {
    const verifyToken = jest.fn(async () => true);
    expect(await new FirebaseAppCheckVerifier(verifyToken).verify('token')).toBe(true);
    expect(verifyToken).toHaveBeenCalledWith('token');
  });

  it('rejects missing tokens and verifier errors', async () => {
    const verifier = new FirebaseAppCheckVerifier(async () => {
      throw new Error('invalid');
    });
    expect(await verifier.verify(undefined)).toBe(false);
    expect(await verifier.verify('token')).toBe(false);
  });
});
