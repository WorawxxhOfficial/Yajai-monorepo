/** Builds the notifier the env asks for (BRD 7.1 D7). */
import type { Clock } from '../clock';
import type { Env } from '../env';
import { LiveNotifier } from './liveNotifier';
import { LogNotifier } from './logNotifier';
import type { Notifier } from './notifier';

export interface Notifiers {
  notifier: Notifier;
  /** what `/dev/outbox` shows: everything in log mode, push messages when push keys are missing */
  outbox: LogNotifier;
}

export function makeNotifiers(env: Env, clock: Clock): Notifiers {
  const outbox = new LogNotifier(clock.now);
  if (env.lineMode === 'log') return { notifier: outbox, outbox };
  return { notifier: new LiveNotifier({ lineAccessToken: env.LINE_CHANNEL_ACCESS_TOKEN ?? null, vapid: env.vapid }, outbox), outbox };
}
