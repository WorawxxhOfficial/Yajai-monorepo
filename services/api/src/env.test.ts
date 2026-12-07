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

describe('env for notifications (BRD 12.1)', () => {
  const vapid = { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:ops@yajai.example' };
  const line = { LINE_CHANNEL_SECRET: 's', LINE_CHANNEL_ACCESS_TOKEN: 't', LINE_BOT_BASIC_ID: '@yajai' };

  it('defaults to the log notifier and no push outside production, with a derived postback key', () => {
    const env = parseEnv(good);
    expect(env.lineMode).toBe('log');
    expect(env.vapid).toBeNull();
    expect(env.postbackKey).toHaveLength(32);
  });

  it('needs the LINE, VAPID and postback secrets in production', () => {
    expect(() => parseEnv({ ...good, NODE_ENV: 'production' })).toThrow(/POSTBACK_SIGNING_KEY[\s\S]*LINE_CHANNEL_SECRET[\s\S]*VAPID_PUBLIC_KEY/);
    const env = parseEnv({ ...good, NODE_ENV: 'production', POSTBACK_SIGNING_KEY: key, ...line, ...vapid });
    expect(env).toMatchObject({ lineMode: 'live', vapid: { publicKey: 'pub' } });
    expect(parseEnv({ ...good, NODE_ENV: 'production', POSTBACK_SIGNING_KEY: key, LINE_MODE: 'log', ...vapid }).lineMode).toBe('log');
  });

  it('refuses half a VAPID key set', () => {
    expect(() => parseEnv({ ...good, VAPID_PUBLIC_KEY: 'pub' })).toThrow('all three VAPID');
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

describe('env for Google sign-in (FR-AUTH-2)', () => {
  it('is off without a client id, and needs id and secret together', () => {
    expect(parseEnv(good).google).toBeNull();
    expect(() => parseEnv({ ...good, GOOGLE_CLIENT_ID: 'id' })).toThrow('GOOGLE_CLIENT_SECRET');
    expect(parseEnv({ ...good, GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'sec' }).google).toEqual({
      clientId: 'id', clientSecret: 'sec', redirectUri: `${good.PUBLIC_URL.replace(/\/$/, '')}/api/v1/auth/google/callback`,
    });
  });
});

describe('empty values (deploy/.env.example)', () => {
  it('treats NAME= as not set, so optional features stay off and required ones are reported', () => {
    expect(parseEnv({ ...good, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', VAPID_PUBLIC_KEY: ' ' }).google).toBeNull();
    expect(() => parseEnv({ ...good, SESSION_SECRET: '' })).toThrow('SESSION_SECRET');
  });
});
