/**
 * The one way to send LINE and Web Push messages (BRD 7.1 D7). Routes and the worker never call LINE or the
 * push service directly. `LINE_MODE=log` keeps every message in memory for `/dev/outbox` instead.
 */
import type { PushPayload } from '@yajai/contract';

/** A LINE message object (text or Flex), sent as-is to the Messaging API. */
export type LineMessage = Record<string, unknown> & { type: string };

export interface PushTarget { endpoint: string; p256dh: string; auth: string }

/**
 * `retry`: worth trying again later (5xx, 429, network). `gone`: the address no longer exists (push 404/410),
 * so the subscription is deleted (FR-PUSH-3).
 */
export type SendResult = { ok: true } | { ok: false; retry: boolean; gone: boolean; error: string };

export interface Notifier {
  pushLine: (to: string, messages: readonly LineMessage[]) => Promise<SendResult>;
  /** answer a webhook event (free, does not use the monthly quota) */
  replyLine: (replyToken: string, messages: readonly LineMessage[]) => Promise<SendResult>;
  pushWeb: (target: PushTarget, payload: PushPayload) => Promise<SendResult>;
}

export const SENT: SendResult = { ok: true };

/** Answer statuses the same way for LINE and push: 429 and 5xx are worth retrying (FR-LINE-8). */
export function resultOfStatus(status: number, body: string): SendResult {
  if (status >= 200 && status < 300) return SENT;
  const retry = status === 429 || status >= 500;
  return { ok: false, retry, gone: status === 404 || status === 410, error: `${status} ${body.slice(0, 200)}` };
}
