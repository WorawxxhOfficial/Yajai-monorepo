/** Real sending: LINE Messaging API over HTTPS and Web Push with VAPID (`web-push`). */
import type { PushPayload } from '@yajai/contract';
import webpush from 'web-push';
import { resultOfStatus, SENT, type LineMessage, type Notifier, type PushTarget, type SendResult } from './notifier';

const LINE_API = 'https://api.line.me/v2/bot/message';
/** LINE accepts at most 5 messages per request. */
const LINE_MAX_MESSAGES = 5;
const PUSH_TTL_SECONDS = 60 * 60;

type Fetch = typeof fetch;

const networkFailure = (err: unknown): SendResult => ({ ok: false, retry: true, gone: false, error: `network: ${String(err)}` });

export interface LiveConfig {
  lineAccessToken: string | null;
  vapid: { publicKey: string; privateKey: string; subject: string } | null;
}

export class LiveNotifier implements Notifier {
  constructor(private readonly cfg: LiveConfig, private readonly fallback: Notifier, private readonly fetchFn: Fetch = (...a) => fetch(...a)) {}

  private async line(path: 'push' | 'reply', body: Record<string, unknown>): Promise<SendResult> {
    if (!this.cfg.lineAccessToken) return { ok: false, retry: false, gone: false, error: 'LINE is not configured' };
    try {
      const res = await this.fetchFn(`${LINE_API}/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.cfg.lineAccessToken}` },
        body: JSON.stringify(body),
      });
      return resultOfStatus(res.status, await res.text());
    } catch (err) {
      return networkFailure(err);
    }
  }

  pushLine = (to: string, messages: readonly LineMessage[]) => this.line('push', { to, messages: messages.slice(0, LINE_MAX_MESSAGES) });

  replyLine = (replyToken: string, messages: readonly LineMessage[]) =>
    this.line('reply', { replyToken, messages: messages.slice(0, LINE_MAX_MESSAGES) });

  pushWeb = async (target: PushTarget, payload: PushPayload): Promise<SendResult> => {
    // outside production push may be off; those messages are kept in the log outbox instead
    if (!this.cfg.vapid) return this.fallback.pushWeb(target, payload);
    try {
      await webpush.sendNotification(
        { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
        JSON.stringify(payload),
        { TTL: PUSH_TTL_SECONDS, vapidDetails: this.cfg.vapid },
      );
      return SENT;
    } catch (err) {
      if (err instanceof webpush.WebPushError) return resultOfStatus(err.statusCode, err.body);
      return networkFailure(err);
    }
  };
}
