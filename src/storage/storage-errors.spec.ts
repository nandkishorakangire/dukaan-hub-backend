import { isRetryableStorageError, storageErrorCode } from './storage-errors';

const error = (message: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(message), extra);

describe('isRetryableStorageError', () => {
  it.each([408, 425, 429, 500, 502, 503, 504, 507])('retries HTTP %s', (status) => {
    expect(isRetryableStorageError(error('failed', { $metadata: { httpStatusCode: status } }))).toBe(
      true,
    );
  });

  it.each([400, 401, 403, 404, 409, 422])('does not retry HTTP %s', (status) => {
    expect(isRetryableStorageError(error('failed', { $metadata: { httpStatusCode: status } }))).toBe(
      false,
    );
  });

  it.each([
    'ECONNRESET',
    'ETIMEDOUT',
    'EAI_AGAIN',
    'SlowDown',
    'ThrottlingException',
    'InternalError',
    'ServiceUnavailable',
  ])('retries the %s error code', (code) => {
    expect(isRetryableStorageError(error('failed', { code }))).toBe(true);
  });

  it('retries transport-style messages', () => {
    expect(isRetryableStorageError(error('socket hang up'))).toBe(true);
    expect(isRetryableStorageError(error('Request timed out'))).toBe(true);
  });

  it('does not retry permission or missing-object errors', () => {
    expect(isRetryableStorageError(error('Access Denied', { code: 'AccessDenied' }))).toBe(false);
    expect(isRetryableStorageError(error('NoSuchKey', { code: 'NoSuchKey' }))).toBe(false);
    expect(isRetryableStorageError(error('InvalidAccessKeyId'))).toBe(false);
  });
});

describe('storageErrorCode', () => {
  it('prefers the provider code, then the name/status', () => {
    expect(storageErrorCode(error('x', { code: 'SlowDown' }))).toBe('SlowDown');
    expect(storageErrorCode(error('x', { name: 'TimeoutError' }))).toBe('TimeoutError');
    expect(storageErrorCode(error('x', { $metadata: { httpStatusCode: 503 } }))).toBe('503');
    expect(storageErrorCode(undefined)).toBe('');
  });
});
