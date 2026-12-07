import { afterEach, describe, expect, it, vi } from 'vitest';
import webpush from 'web-push';
import { parseEnv } from '../env';
import { makeNotifiers } from './index';
import { LiveNotifier } from './liveNotifier';
import { LogNotifier } from './logNotifier';
import { resultOfStatus } from './notifier';

const now = () => new Date('2026-12-06T05:00:00Z');
const payload = { title: 't', body: 'b', url: '/#/x', tag: 'x' };
const target = { endpoint: 'https://push.test/1', p256dh: 'p', auth: 'a' };
const vapid = { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:a@b.c' };

function fakeFetch(status: number, body = '') {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(body, { status });
  };
  return { calls, fn: fn as typeof fetch };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('resultOfStatus (FR-LINE-8, FR-PUSH-3)', () => {
  it('retries 429 and 5xx, treats 404/410 as gone, gives up on other 4xx', () => {
    expect(resultOfStatus(200, '')).toEqual({ ok: true });
    expect(resultOfStatus(429, 'slow')).toMatchObject({ ok: false, retry: true, gone: false });
    expect(resultOfStatus(503, '')).toMatchObject({ retry: true });
    expect(resultOfStatus(410, '')).toMatchObject({ retry: false, gone: true });
    expect(resultOfStatus(400, 'x'.repeat(500))).toMatchObject({ retry: false, gone: false });
    expect((resultOfStatus(400, 'x'.repeat(500)) as { error: string }).error.length).toBeLessThan(220);
  });
});

describe('LiveNotifier', () => {
  it('pushes to the LINE API with the channel token, at most 5 messages', async () => {
    const f = fakeFetch(200);
    const n = new LiveNotifier({ lineAccessToken: 'tok', vapid: null }, new LogNotifier(now), f.fn);
    const messages = Array.from({ length: 7 }, (_, i) => ({ type: 'text', text: String(i) }));
    expect(await n.pushLine('U1', messages)).toEqual({ ok: true });
    expect(await n.replyLine('r1', messages)).toEqual({ ok: true });
    expect(f.calls.map((c) => c.url)).toEqual(['https://api.line.me/v2/bot/message/push', 'https://api.line.me/v2/bot/message/reply']);
    expect(new Headers(f.calls[0]?.init.headers).get('authorization')).toBe('Bearer tok');
    const sent = JSON.parse(String(f.calls[0]?.init.body)) as { to: string; messages: unknown[] };
    expect(sent.to).toBe('U1');
    expect(sent.messages).toHaveLength(5);
  });

  it('reports LINE failures so the sender can retry or give up', async () => {
    expect(await new LiveNotifier({ lineAccessToken: 'tok', vapid: null }, new LogNotifier(now), fakeFetch(500).fn).pushLine('U1', []))
      .toMatchObject({ ok: false, retry: true });
    const down = (async () => { throw new Error('ECONNRESET'); }) as typeof fetch;
    expect(await new LiveNotifier({ lineAccessToken: 'tok', vapid: null }, new LogNotifier(now), down).pushLine('U1', []))
      .toMatchObject({ ok: false, retry: true, error: expect.stringContaining('ECONNRESET') });
    expect(await new LiveNotifier({ lineAccessToken: null, vapid: null }, new LogNotifier(now)).pushLine('U1', []))
      .toMatchObject({ ok: false, retry: false, error: 'LINE is not configured' });
  });

  it('keeps push in the outbox when VAPID keys are not set', async () => {
    const log = new LogNotifier(now);
    expect(await new LiveNotifier({ lineAccessToken: 'tok', vapid: null }, log).pushWeb(target, payload)).toEqual({ ok: true });
    expect(log.outbox).toEqual([expect.objectContaining({ kind: 'web_push', endpoint: target.endpoint })]);
  });

  it('sends push with VAPID and maps a 410 to gone', async () => {
    const send = vi.spyOn(webpush, 'sendNotification').mockResolvedValueOnce({ statusCode: 201, body: '', headers: {} });
    const n = new LiveNotifier({ lineAccessToken: 'tok', vapid }, new LogNotifier(now));
    expect(await n.pushWeb(target, payload)).toEqual({ ok: true });
    expect(send).toHaveBeenCalledWith(
      { endpoint: target.endpoint, keys: { p256dh: 'p', auth: 'a' } }, JSON.stringify(payload), expect.objectContaining({ vapidDetails: vapid }),
    );
    send.mockRejectedValueOnce(new webpush.WebPushError('gone', 410, {}, 'expired', target.endpoint));
    expect(await n.pushWeb(target, payload)).toMatchObject({ ok: false, gone: true });
    send.mockRejectedValueOnce(new Error('socket hang up'));
    expect(await n.pushWeb(target, payload)).toMatchObject({ ok: false, retry: true });
  });
});

describe('makeNotifiers (BRD 7.1 D7)', () => {
  const base = {
    DATABASE_URL: 'postgres://x@y/z', PUBLIC_URL: 'https://yajai.test', SESSION_SECRET: Buffer.alloc(32, 1).toString('base64'),
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString('base64'),
  };
  it('logs in log mode and sends in live mode', () => {
    const log = makeNotifiers(parseEnv({ ...base, NODE_ENV: 'development' }), { now });
    expect(log.notifier).toBe(log.outbox);
    const live = makeNotifiers(parseEnv({
      ...base, NODE_ENV: 'development', LINE_MODE: 'live', LINE_CHANNEL_SECRET: 's', LINE_CHANNEL_ACCESS_TOKEN: 't', LINE_BOT_BASIC_ID: '@b',
    }), { now });
    expect(live.notifier).toBeInstanceOf(LiveNotifier);
  });
});
