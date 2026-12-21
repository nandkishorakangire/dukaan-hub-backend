import { createHmac, timingSafeEqual } from 'node:crypto';

export interface AttestationOptions {
  secret: string;
  userId?: string;
  ttlSeconds: number;
  now?: number;
}

/**
 * First-party client attestation, sent as `x-client-attestation`:
 *
 *   <issuedAtMs>:<base64url HMAC-SHA256(secret, "<userId>:<issuedAtMs>")>
 *
 * It proves the caller holds a client secret and is fresh, but it is **not** a
 * device-integrity token like Google's PoToken. A production deployment that
 * needs bot/device attestation should plug in Play Integrity / App Attest /
 * hCaptcha behind this same check.
 */
export function createClientAttestation(options: {
  secret: string;
  userId?: string;
  now?: number;
}): string {
  const issuedAt = options.now ?? Date.now();
  const signature = createHmac('sha256', options.secret)
    .update(`${options.userId ?? ''}:${issuedAt}`)
    .digest('base64url');
  return `${issuedAt}:${signature}`;
}

export function verifyClientAttestation(
  value: string | undefined,
  options: AttestationOptions,
): boolean {
  if (!value || !options.secret) return false;

  const separator = value.indexOf(':');
  if (separator <= 0) return false;
  const issuedAt = Number(value.slice(0, separator));
  const signature = value.slice(separator + 1);
  if (!Number.isFinite(issuedAt)) return false;

  const now = options.now ?? Date.now();
  if (Math.abs(now - issuedAt) > options.ttlSeconds * 1000) return false;

  const expected = createHmac('sha256', options.secret)
    .update(`${options.userId ?? ''}:${issuedAt}`)
    .digest('base64url');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface AttestationContext {
  userId?: string;
  now?: number;
}

export interface PlayIntegrityOptions {
  packageName: string;
  ttlSeconds: number;
  /** Supplies a Google OAuth access token (service-account flow). */
  accessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  allowedAppVerdicts?: string[];
  requiredDeviceVerdicts?: string[];
}

/**
 * Server-side Play Integrity verification: decodes the Android integrity token
 * and checks package name, freshness, app recognition and device integrity.
 */
export class PlayIntegrityVerifier {
  constructor(private readonly options: PlayIntegrityOptions) {}

  async verify(token: string | undefined): Promise<boolean> {
    if (!token) return false;
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const accessToken = await this.options.accessToken();
    const response = await fetchImpl(
      `https://playintegrity.googleapis.com/v1/${encodeURIComponent(
        this.options.packageName,
      )}:decodeIntegrityToken`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ integrity_token: token }),
      },
    );
    if (!response.ok) return false;

    const payload = ((await response.json()) as any)?.tokenPayloadExternal;
    if (!payload) return false;

    const details = payload.requestDetails ?? {};
    if (details.requestPackageName !== this.options.packageName) return false;

    const now = this.options.now?.() ?? Date.now();
    const timestamp = Number(details.timestampMillis);
    if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > this.options.ttlSeconds * 1000) {
      return false;
    }

    const appVerdict = payload.appIntegrity?.appRecognitionVerdict;
    if (!(this.options.allowedAppVerdicts ?? ['PLAY_RECOGNIZED']).includes(appVerdict)) {
      return false;
    }

    const deviceVerdicts: string[] = payload.deviceIntegrity?.deviceRecognitionVerdict ?? [];
    const required = this.options.requiredDeviceVerdicts ?? ['MEETS_DEVICE_INTEGRITY'];
    if (!required.some((verdict) => deviceVerdicts.includes(verdict))) return false;

    return true;
  }
}

export interface WebhookAttestationOptions {
  url: string;
  token?: string;
  fetchImpl?: typeof fetch;
}
/**
 * Delegates attestation to an external verifier service. This is the hook for
 * providers whose verification can't live in this repo (for example Apple App
 * Attest, which needs the CBOR attestation parser and Apple root certificates).
 * The service must answer `{ "valid": true }`.
 */
export class WebhookAttestationVerifier {
  constructor(private readonly options: WebhookAttestationOptions) {}

  async verify(value: string | undefined, context: AttestationContext = {}): Promise<boolean> {
    if (!value || !this.options.url) return false;
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const response = await fetchImpl(this.options.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.options.token ? { authorization: `Bearer ${this.options.token}` } : {}),
      },
      body: JSON.stringify({ attestation: value, userId: context.userId ?? null }),
    });
    if (!response.ok) return false;
    const result = (await response.json().catch(() => null)) as any;
    return result?.valid === true;
  }
}

/**
 * Firebase App Check verifier. App Check fronts Play Integrity (Android),
 * App Attest / DeviceCheck (Apple) and reCAPTCHA (web), so one server check
 * covers all of them. The verifier function is injected for testability.
 */
export class FirebaseAppCheckVerifier {
  constructor(private readonly verifyToken: (token: string) => Promise<boolean>) {}

  async verify(value: string | undefined): Promise<boolean> {
    if (!value) return false;
    try {
      return await this.verifyToken(value);
    } catch {
      return false;
    }
  }
}
