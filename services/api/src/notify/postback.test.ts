import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decodePostback, encodePostback, postbackExpiry } from './postback';

const key = Buffer.alloc(32, 3);
const now = new Date('2026-12-06T05:00:00Z');
const data = { a: 'confirm' as const, p: '7f1c1a8e-3b1e-4a2a-9a55-0d2c6b0b1f10', d: '2026-12-06', r: 'noon' as const, x: postbackExpiry(now) };

describe('signed postbacks (FR-LINE-5)', () => {
  it('round-trips and fits in LINE’s 300 characters', () => {
    const raw = encodePostback(key, { ...data, a: 'skip_reason', s: 'hospital' });
    expect(raw.length).toBeLessThanOrEqual(300);
    expect(decodePostback(key, raw, now)).toEqual({ ok: true, data: { ...data, a: 'skip_reason', s: 'hospital' } });
  });

  it('refuses a changed body, another key, junk and expired buttons', () => {
    const raw = encodePostback(key, data);
    const [body, sig] = raw.split('.');
    const forged = Buffer.from(JSON.stringify({ ...data, a: 'urgent_ack' })).toString('base64url');
    expect(decodePostback(key, `${forged}.${sig}`, now)).toEqual({ ok: false, reason: 'invalid' });
    expect(decodePostback(Buffer.alloc(32, 4), raw, now)).toEqual({ ok: false, reason: 'invalid' });
    expect(decodePostback(key, `${body}`, now)).toEqual({ ok: false, reason: 'invalid' });
    expect(decodePostback(key, 'a.b.c', now)).toEqual({ ok: false, reason: 'invalid' });
    expect(decodePostback(key, raw, new Date(now.getTime() + 25 * 3600_000))).toEqual({ ok: false, reason: 'expired' });
  });

  it('refuses signed data that is not a valid postback', () => {
    for (const text of ['{"a":"nope"}', '{']) {
      const body = Buffer.from(text).toString('base64url');
      const sig = createHmac('sha256', key).update(body).digest().subarray(0, 16).toString('base64url');
      expect(decodePostback(key, `${body}.${sig}`, now)).toEqual({ ok: false, reason: 'invalid' });
    }
  });
});
