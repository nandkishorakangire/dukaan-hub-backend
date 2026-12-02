import { ForbiddenException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { verifyHmacSha256 } from './signature';

const errors = { missing: 'Missing signature', invalid: 'Invalid signature' };
const secret = 'test-secret';
const payload = Buffer.from('{"event":"payment.captured"}');
const digest = createHmac('sha256', secret).update(payload).digest('hex');

describe('verifyHmacSha256', () => {
  it('accepts bare and prefixed signatures', () => {
    expect(() => verifyHmacSha256(payload, digest, secret, errors)).not.toThrow();
    expect(() => verifyHmacSha256(payload, `sha256=${digest}`, secret, errors)).not.toThrow();
  });

  it('reports a missing signature separately from a bad one', () => {
    expect(() => verifyHmacSha256(payload, undefined, secret, errors)).toThrow(
      new ForbiddenException(errors.missing),
    );
    expect(() => verifyHmacSha256(payload, 'not-hex', secret, errors)).toThrow(
      new ForbiddenException(errors.invalid),
    );
    expect(() => verifyHmacSha256(payload, '00'.repeat(32), secret, errors)).toThrow(
      new ForbiddenException(errors.invalid),
    );
    expect(() => verifyHmacSha256(payload, `${digest}garbage`, secret, errors)).toThrow(
      new ForbiddenException(errors.invalid),
    );
  });
});
