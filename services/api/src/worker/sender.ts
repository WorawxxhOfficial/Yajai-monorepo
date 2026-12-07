/**
 * The sender: takes due notification rows and sends them through the `Notifier` (BRD 7.1 D7). A failed send
 * is retried after 5, 30 and 120 seconds, then marked `failed` so the round screen can show it (FR-LINE-8).
 * A push subscription the push service no longer knows (404/410) is deleted (FR-PUSH-3).
 */
import { PushPayloadSchema } from '@yajai/contract';
import { z } from 'zod';
import {
  failPendingTo, leaseDue, markFailed, markRetry, markSent, type NotificationRow,
} from '../db/repositories/notifications';
import { deleteSubscriptionById, findSubscription } from '../db/repositories/push';
import type { Deps } from '../deps';
import type { SendResult } from '../notify/notifier';

/** Seconds to wait before retry 1, 2 and 3. */
export const RETRY_BACKOFF_SECONDS = [5, 30, 120] as const;

/** Rows are written by the planner; reading them back is still checked, so a bad row fails here, not at LINE. */
const LineMessagesSchema = z.array(z.looseObject({ type: z.string() })).min(1).max(5);

const GONE: SendResult = { ok: false, retry: false, gone: true, error: 'subscription no longer exists' };

async function deliver(deps: Deps, n: NotificationRow): Promise<SendResult> {
  const [scheme, address] = [n.recipient.slice(0, n.recipient.indexOf(':')), n.recipient.slice(n.recipient.indexOf(':') + 1)];
  if (n.channel === 'line' && scheme === 'line') {
    return deps.notifier.pushLine(address, LineMessagesSchema.parse(n.message));
  }
  if (n.channel === 'push' && scheme === 'push') {
    const sub = await findSubscription(deps.database.db, address);
    if (!sub) return GONE;
    return deps.notifier.pushWeb({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }, PushPayloadSchema.parse(n.message));
  }
  return { ok: false, retry: false, gone: false, error: `recipient ${n.channel}/${scheme} does not match` };
}

/** Store what happened to one send. */
async function settle(deps: Deps, n: NotificationRow, result: SendResult, now: Date): Promise<void> {
  const db = deps.database.db;
  if (result.ok) return markSent(db, n.id, now);
  const wait = RETRY_BACKOFF_SECONDS[n.attempts];
  if (result.retry && wait !== undefined) return markRetry(db, n.id, new Date(now.getTime() + wait * 1000), result.error);
  await db.transaction(async (tx) => {
    await markFailed(tx, n.id, result.error);
    if (!result.gone) return;
    await failPendingTo(tx, [n.recipient], result.error);
    if (n.channel === 'push') await deleteSubscriptionById(tx, n.recipient.slice('push:'.length));
  });
}

export interface SendReport { sent: number; failed: number; retrying: number }

/**
 * Send one batch of due rows. Rows are leased first, so a second sender skips them and a crash mid-send
 * retries them after the lease; that retry can repeat a send the crash cut short (at least once).
 */
export async function sendDue(deps: Deps, log: { warn: (o: object, msg: string) => void }): Promise<SendReport> {
  const now = deps.clock.now();
  const rows = await leaseDue(deps.database.db, now);
  const report: SendReport = { sent: 0, failed: 0, retrying: 0 };
  for (const n of rows) {
    let result: SendResult;
    try {
      result = await deliver(deps, n);
    } catch (err) {
      result = { ok: false, retry: false, gone: false, error: err instanceof Error ? err.message.slice(0, 200) : 'send failed' };
    }
    await settle(deps, n, result, now);
    if (result.ok) report.sent++;
    else {
      const retrying = result.retry && RETRY_BACKOFF_SECONDS[n.attempts] !== undefined;
      if (retrying) report.retrying++;
      else report.failed++;
      log.warn({ notification: n.id, channel: n.channel, step: n.step, attempt: n.attempts + 1, retrying, error: result.error }, 'notification not sent');
    }
  }
  return report;
}
