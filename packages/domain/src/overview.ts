/** Overview rules (FR-D1): card order, the current alert stage, and the offline banner. */
import { DEVICE_OFFLINE_BANNER_MINUTES, type RoundState, type StepKind } from '@yajai/contract';
import { minutesBetween } from './time';

/** FR-D1-2: urgent first, then a round that is alerting, then the rest (0 sorts first). */
export function overviewRank(card: { urgent: boolean; states: readonly RoundState[] }): number {
  if (card.urgent) return 0;
  return card.states.includes('alerting') ? 1 : 2;
}

/** Stable sort of cards by `overviewRank`; equal cards keep their order (oldest patient first). */
export function sortOverview<T>(cards: readonly T[], rank: (card: T) => number): T[] {
  return cards.map((card, i) => ({ card, i, r: rank(card) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.card);
}

export type AlertStage = 'snoozed' | 'device' | 'caregiver' | 'group';

/**
 * FR-D1-3: the stage an alerting round is in. A snooze in force wins; otherwise the newest fired
 * step (`stepFired` never counts a step suppressed by the night window).
 */
export function alertStage(steps: readonly { kind: StepKind; fired: boolean }[], snoozed: boolean): AlertStage {
  if (snoozed) return 'snoozed';
  const fired = steps.filter((s) => s.fired).map((s) => s.kind);
  if (fired.includes('group') || fired.includes('final')) return 'group';
  if (fired.includes('caregiver')) return 'caregiver';
  return 'device';
}

/** FR-D1-4: show "เครื่องออฟไลน์เกิน 10 นาที" once the device has been silent that long. */
export function offlineBanner(device: { online: boolean; lastSeenAt: Date | null }, now: Date): boolean {
  if (device.online) return false;
  if (!device.lastSeenAt) return true;
  return minutesBetween(device.lastSeenAt, now) >= DEVICE_OFFLINE_BANNER_MINUTES;
}
