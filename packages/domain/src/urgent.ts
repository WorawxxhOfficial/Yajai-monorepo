import {
  URGENT_RENOTIFY_MAX, URGENT_RENOTIFY_MINUTES, type EscalationSettings, type RoundState,
} from '@yajai/contract';
import { addMinutes, isNight } from './time';

/** A closed round with meds, for the urgent rule. */
export interface ClosedRound {
  /** "YYYY-MM-DD_round" */
  id: string;
  state: RoundState;
}

/**
 * Consecutive missed rounds counted back from the newest closed round.
 * Skipped rounds are not counted and do not break the streak (BRD 4.6); rounds without meds
 * must not be passed in. Input is oldest first.
 */
export function missedStreak(closed: readonly ClosedRound[]): ClosedRound[] {
  const streak: ClosedRound[] = [];
  for (let i = closed.length - 1; i >= 0; i--) {
    const r = closed[i];
    if (r.state === 'skipped') continue;
    if (r.state !== 'missed') break;
    streak.unshift(r);
  }
  return streak;
}

export interface UrgentCandidate {
  /** id of the newest missed round: the alert's identity (unique per patient) */
  lastMissedRound: string;
  /** the two newest missed rounds, oldest first */
  rounds: ClosedRound[];
}

/** Urgent when the two newest counted closed rounds are both missed (BRD 4.6). */
export function urgentCandidate(closed: readonly ClosedRound[]): UrgentCandidate | null {
  const streak = missedStreak(closed);
  if (streak.length < 2) return null;
  const rounds = streak.slice(-2);
  return { lastMissedRound: rounds[1].id, rounds };
}

export interface UrgentAlertFact {
  lastMissedRound: string;
  raisedAt: Date;
  renotifyCount: number;
  ackedAt: Date | null;
}

/**
 * Raise a new alert only for a streak whose newest missed round has no alert yet; an ack is remembered
 * by that id, so the same streak never raises again (BRD 4.6).
 */
export const shouldRaiseUrgent = (candidate: UrgentCandidate | null, existing: readonly Pick<UrgentAlertFact, 'lastMissedRound'>[]) =>
  candidate !== null && !existing.some((a) => a.lastMissedRound === candidate.lastMissedRound);

/** Repeat every 60 minutes until acknowledged, at most twice (BRD 4.6). */
export function urgentRenotifyDue(alert: UrgentAlertFact, now: Date): boolean {
  if (alert.ackedAt || alert.renotifyCount >= URGENT_RENOTIFY_MAX) return false;
  return now >= addMinutes(alert.raisedAt, URGENT_RENOTIFY_MINUTES * (alert.renotifyCount + 1));
}

/** The alert the app shows: the newest one that is not acknowledged. */
export function activeUrgent<T extends UrgentAlertFact>(alerts: readonly T[]): T | null {
  const open = alerts.filter((a) => !a.ackedAt).sort((a, b) => b.raisedAt.getTime() - a.raisedAt.getTime());
  return open[0] ?? null;
}

/** Urgent alerts go to the group only outside the night window (BRD 4.6, open question Q1). */
export const urgentToGroup = (now: Date, s: Pick<EscalationSettings, 'nightStart' | 'nightEnd'>) =>
  !isNight(now, s.nightStart, s.nightEnd);
