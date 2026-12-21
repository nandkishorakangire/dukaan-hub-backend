/**
 * Classifies storage failures so we only retry or fail over when it can help.
 *
 * 4xx errors such as 403/404/InvalidAccessKey are usually configuration or
 * permission problems: retrying the same target wastes time and can hide the
 * real cause. 5xx, 408, 425, 429, 507 and transport errors are worth another
 * attempt (or another bucket).
 */

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 507]);

const RETRYABLE_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'REQUESTTIMEOUT',
  'TIMEOUTERROR',
  'SLOWDOWN',
  'THROTTLING',
  'THROTTLINGEXCEPTION',
  'TOOMANYREQUESTS',
  'TOOMANYREQUESTSEXCEPTION',
  'INTERNALERROR',
  'SERVICEUNAVAILABLE',
]);

const RETRYABLE_MESSAGE =
  /rate.?limit|too many requests|slowdown|throttl|timed? ?out|temporar|econnreset|enotfound|eai_again|socket hang up|service unavailable|internal server error|bad gateway|gateway timeout|quota|storage.?full|insufficient.?storage|enospc|network error/i;

function numericStatus(error: unknown): number {
  const value = error as any;
  return Number(
    value?.$metadata?.httpStatusCode ??
      value?.statusCode ??
      value?.status ??
      value?.response?.status ??
      0,
  );
}

/** Short code for logs (`InvalidAccessKeyId`, `503`, `ECONNRESET`, ...). */
export function storageErrorCode(error: unknown): string {
  const value = error as any;
  const name = value?.name && value.name !== 'Error' ? value.name : undefined;
  const code = value?.code ?? value?.$metadata?.httpStatusCode ?? name;
  return code ? String(code) : '';
}

export function isRetryableStorageError(error: unknown): boolean {
  if (RETRYABLE_STATUS.has(numericStatus(error))) return true;

  const code = storageErrorCode(error)
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '');
  if (RETRYABLE_CODES.has(code)) return true;

  const message = String((error as any)?.message ?? error ?? '');
  return RETRYABLE_MESSAGE.test(message);
}
