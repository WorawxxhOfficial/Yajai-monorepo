/**
 * Column encryption for health notes (NFR-8: AES-256-GCM, key from DATA_ENCRYPTION_KEY) and
 * token helpers. Format of an encrypted value: base64url(iv) . base64url(tag) . base64url(ciphertext).
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const IV_BYTES = 12;

export interface FieldCipher {
  encrypt: (plain: string) => string;
  decrypt: (stored: string) => string;
}

export function fieldCipher(base64Key: string): FieldCipher {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must be 32 bytes');
  return {
    encrypt: (plain) => {
      const iv = randomBytes(IV_BYTES);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return [iv, c.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
    },
    decrypt: (stored) => {
      const parts = stored.split('.');
      if (parts.length !== 3) throw new Error('Encrypted value is malformed');
      const [iv, tag, data] = parts.map((p) => Buffer.from(p, 'base64url'));
      const d = createDecipheriv('aes-256-gcm', key, iv);
      d.setAuthTag(tag);
      return Buffer.concat([d.update(data), d.final()]).toString('utf8');
    },
  };
}

/** A new random token (32 bytes, base64url) for cookies and links. */
export const newToken = () => randomBytes(32).toString('base64url');

/** sha256 hex; tokens are stored only as this hash. */
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
