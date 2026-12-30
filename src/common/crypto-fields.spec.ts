import { decryptField, encryptField } from './crypto-fields';

describe('crypto-fields', () => {
  const original = process.env.KYC_ENCRYPTION_KEY;
  afterEach(() => {
    if (original === undefined) delete process.env.KYC_ENCRYPTION_KEY;
    else process.env.KYC_ENCRYPTION_KEY = original;
  });

  it('passes through when no key is configured', () => {
    delete process.env.KYC_ENCRYPTION_KEY;
    expect(encryptField('ABCDE1234F')).toBe('ABCDE1234F');
    expect(decryptField('ABCDE1234F')).toBe('ABCDE1234F');
  });

  it('round-trips with a 32-byte hex key and never stores plaintext', () => {
    process.env.KYC_ENCRYPTION_KEY = 'a'.repeat(64);
    const encrypted = encryptField('123456789012') as string;
    expect(encrypted).toMatch(/^enc:v1:/);
    expect(encrypted).not.toContain('123456789012');
    expect(decryptField(encrypted)).toBe('123456789012');
    // Idempotent on already-encrypted values.
    expect(encryptField(encrypted)).toBe(encrypted);
  });
});
