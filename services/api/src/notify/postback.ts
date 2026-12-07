/**
 * Signed postback data for LINE buttons (FR-LINE-5): base64url(JSON) "." base64url(HMAC-SHA256, 16 bytes).
 * Anyone in a group can see a button's data, so only a signature from us makes it count.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { POSTBACK_TTL_HOURS, PostbackDataSchema, type PostbackData } from '@yajai/contract';

const SIG_BYTES = 16;

const sign = (key: Buffer, body: string) => createHmac('sha256', key).update(body).digest().subarray(0, SIG_BYTES);

/** Expiry for a button made now. */
export const postbackExpiry = (now: Date) => Math.floor(now.getTime() / 1000) + POSTBACK_TTL_HOURS * 3600;

export function encodePostback(key: Buffer, data: PostbackData): string {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${body}.${sign(key, body).toString('base64url')}`;
}

export type PostbackCheck = { ok: true; data: PostbackData } | { ok: false; reason: 'invalid' | 'expired' };

export function decodePostback(key: Buffer, raw: string, now: Date): PostbackCheck {
  const [body, sig, extra] = raw.split('.');
  if (!body || !sig || extra !== undefined) return { ok: false, reason: 'invalid' };
  const given = Buffer.from(sig, 'base64url');
  const want = sign(key, body);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return { ok: false, reason: 'invalid' };
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  const parsed = PostbackDataSchema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: 'invalid' };
  if (parsed.data.x * 1000 < now.getTime()) return { ok: false, reason: 'expired' };
  return { ok: true, data: parsed.data };
}
