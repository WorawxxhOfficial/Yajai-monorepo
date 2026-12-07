import { describe, expect, it } from 'vitest';
import { EnvError, parseEnv } from './env';
import { fieldCipher } from './crypto';

const key = Buffer.alloc(32, 1).toString('base64');
const good = { DATABASE_URL: 'postgres://u:p@db:5432/yajai', PUBLIC_URL: 'https://yajai.example', SESSION_SECRET: key, DATA_ENCRYPTION_KEY: key };

describe('env (BRD 12.1)', () => {
  it('parses a complete environment with defaults', () => {
    const env = parseEnv({ ...good, OPERATOR_EMAILS: ' A@x.co, b@y.co ' });
    expect(env).toMatchObject({ NODE_ENV: 'development', PORT: 3000, OPERATOR_EMAILS: ['a@x.co', 'b@y.co'] });
  });

  it('names every missing or bad variable', () => {
    expect(() => parseEnv({ ...good, SESSION_SECRET: 'short', DATABASE_URL: undefined })).toThrow(EnvError);
    try {
      parseEnv({ ...good, SESSION_SECRET: 'short', DATABASE_URL: undefined });
    } catch (e) {
      expect(String(e)).toContain('SESSION_SECRET');
      expect(String(e)).toContain('DATABASE_URL');
    }
  });
});

describe('field encryption (NFR-8)', () => {
  const c = fieldCipher(key);
  it('round-trips and uses a fresh IV each time', () => {
    const a = c.encrypt('แพ้ยา');
    expect(c.decrypt(a)).toBe('แพ้ยา');
    expect(c.encrypt('แพ้ยา')).not.toBe(a);
  });
  it('rejects tampered or malformed values and wrong keys', () => {
    const a = c.encrypt('x');
    const [iv, tag, data] = a.split('.');
    expect(() => c.decrypt(`${iv}.${tag}.${data}AA`)).toThrow();
    expect(() => c.decrypt('nope')).toThrow('malformed');
    expect(() => fieldCipher(Buffer.alloc(16).toString('base64'))).toThrow('32 bytes');
  });
});
