import { ForbiddenException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';

export type SignatureErrors = {
  missing: string;
  invalid: string;
};

/**
 * Constant-time HMAC-SHA256 verification shared by the internal webhook and
 * provider adapters. Accepts both `sha256=<hex>` and bare hex signatures.
 */
export function verifyHmacSha256(
  payload: Buffer,
  signature: string | undefined,
  secret: string,
  errors: SignatureErrors,
): void {
  if (!signature) throw new ForbiddenException(errors.missing);

  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  const match = /^(?:sha256=)?([0-9a-f]{64})$/i.exec(signature.trim());
  if (!match) throw new ForbiddenException(errors.invalid);

  const expectedBuffer = Buffer.from(expected, 'hex');
  const receivedBuffer = Buffer.from(match[1], 'hex');

  if (!timingSafeEqual(expectedBuffer, receivedBuffer)) {
    throw new ForbiddenException(errors.invalid);
  }
}
