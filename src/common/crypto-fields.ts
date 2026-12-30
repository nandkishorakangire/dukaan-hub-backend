import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Optional at-rest encryption for private KYC fields (PAN, bank account).
 * Enabled when KYC_ENCRYPTION_KEY is a 64-char hex (32-byte) key; otherwise
 * values pass through unchanged (legacy/plaintext rows stay readable).
 * Encrypted form: `enc:v1:<ivHex>:<authTagHex>:<cipherHex>` (AES-256-GCM).
 */
const PREFIX = 'enc:v1:';

function key(): Buffer | null {
  const raw = process.env.KYC_ENCRYPTION_KEY ?? '';
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) return null;
  return Buffer.from(raw, 'hex');
}

export function encryptField(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null || value === '') return value;
  const k = key();
  if (!k || value.startsWith(PREFIX)) return value;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', k, iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag().toString('hex');
  return `${PREFIX}${iv.toString('hex')}:${tag}:${encrypted.toString('hex')}`;
}

export function decryptField(value: string | null | undefined): string | null | undefined {
  if (!value || !value.startsWith(PREFIX)) return value;
  const k = key();
  if (!k) return value;
  const [, , ivHex, tagHex, cipherHex] = value.split(':');
  try {
    const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([
      decipher.update(Buffer.from(cipherHex, 'hex')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return value;
  }
}
