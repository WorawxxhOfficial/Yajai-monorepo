/** `LINE_MODE=log`: messages go to an in-memory outbox (newest last) for `/dev/outbox` and tests. */
import type { PushPayload } from '@yajai/contract';
import { SENT, type LineMessage, type Notifier, type PushTarget } from './notifier';

export const OUTBOX_MAX = 500;

export type OutboxEntry =
  | { at: string; kind: 'line_push'; to: string; messages: readonly LineMessage[] }
  | { at: string; kind: 'line_reply'; replyToken: string; messages: readonly LineMessage[] }
  | { at: string; kind: 'web_push'; endpoint: string; payload: PushPayload };

export class LogNotifier implements Notifier {
  readonly outbox: OutboxEntry[] = [];

  constructor(private readonly now: () => Date) {}

  private keep(e: OutboxEntry) {
    this.outbox.push(e);
    if (this.outbox.length > OUTBOX_MAX) this.outbox.splice(0, this.outbox.length - OUTBOX_MAX);
  }

  pushLine = async (to: string, messages: readonly LineMessage[]) => {
    this.keep({ at: this.now().toISOString(), kind: 'line_push', to, messages });
    return SENT;
  };

  replyLine = async (replyToken: string, messages: readonly LineMessage[]) => {
    this.keep({ at: this.now().toISOString(), kind: 'line_reply', replyToken, messages });
    return SENT;
  };

  pushWeb = async (target: PushTarget, payload: PushPayload) => {
    this.keep({ at: this.now().toISOString(), kind: 'web_push', endpoint: target.endpoint, payload });
    return SENT;
  };
}
