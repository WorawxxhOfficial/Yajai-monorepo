import {
  BACKFILL_WINDOW_HOURS, SNOOZE_RULES, TAKE_EARLY_MINUTES,
  type ErrorCode, type RoundOutcome, type SnoozeRole,
} from '@yajai/contract';
import { addMinutes } from './time';
import { takenOutcome, type RoundView } from './rounds';

/** Result of a rule that may refuse: the error code goes straight into the API error body. */
export type Decision<T> = { ok: true; value: T } | { ok: false; code: ErrorCode };

const ok = <T>(value: T): Decision<T> => ({ ok: true, value });
const no = <T>(code: ErrorCode): Decision<T> => ({ ok: false, code });

/** What someone wants to do to a round. `close` is the worker closing it at `closeAt`. */
export type OutcomeRequest = 'take' | 'confirm' | 'skip' | 'close';

export interface OutcomeChange {
  outcome: RoundOutcome;
  /** confirming a round that was already missed (kept with the old value in the audit log) */
  backfill: boolean;
}

/**
 * The only outcome changes BRD 4.1 allows: an open round gets one final outcome, and `missed`
 * may become `confirmed` within 24 hours of the close. Everything else is refused.
 */
export const ALLOWED_TRANSITIONS: Readonly<Record<'open' | RoundOutcome, readonly RoundOutcome[]>> = {
  open: ['on_time', 'late', 'confirmed', 'skipped', 'missed'],
  missed: ['confirmed'],
  on_time: [],
  late: [],
  confirmed: [],
  skipped: [],
};

const closedByTime = (v: RoundView, now: Date) => now >= v.closeAt;

/** Decide the outcome a request produces, or why it is refused (BRD 4.1, 4.2, FR-P-1, FR-D2-3). */
export function decideOutcome(v: RoundView, req: OutcomeRequest, now: Date): Decision<OutcomeChange> {
  const stored = v.facts.outcome;
  switch (req) {
    case 'take':
      if (stored || closedByTime(v, now)) return no('ROUND_ALREADY_CLOSED');
      if (now < addMinutes(v.start, -TAKE_EARLY_MINUTES)) return no('ROUND_NOT_OPEN');
      return ok({ outcome: takenOutcome(v.start, now), backfill: false });
    case 'confirm':
      return decideConfirm(v, now);
    case 'skip':
      if (stored || closedByTime(v, now)) return no('ROUND_ALREADY_CLOSED');
      return ok({ outcome: 'skipped', backfill: false });
    case 'close':
      if (stored) return no('ROUND_ALREADY_CLOSED');
      if (!closedByTime(v, now)) return no('ROUND_NOT_OPEN');
      return ok({ outcome: 'missed', backfill: false });
  }
}

function decideConfirm(v: RoundView, now: Date): Decision<OutcomeChange> {
  const stored = v.facts.outcome;
  const missed = stored === 'missed' || (!stored && closedByTime(v, now));
  if (missed) {
    if (now > addMinutes(v.closeAt, BACKFILL_WINDOW_HOURS * 60)) return no('BACKFILL_WINDOW_PASSED');
    return ok({ outcome: 'confirmed', backfill: true });
  }
  if (stored) return no('ROUND_ALREADY_CLOSED');
  if (now < v.start) return no('ROUND_NOT_OPEN');
  return ok({ outcome: 'confirmed', backfill: false });
}

export interface SnoozeGrant {
  minutes: number;
  until: Date;
}

/**
 * Snooze rules (BRD 4.4): only while the round is alerting; patients 10 minutes up to twice,
 * caregivers 15 minutes once per round.
 */
export function decideSnooze(v: RoundView, role: SnoozeRole, now: Date): Decision<SnoozeGrant> {
  if (v.facts.outcome || closedByTime(v, now)) return no('ROUND_ALREADY_CLOSED');
  if (now < v.start) return no('ROUND_NOT_OPEN');
  const rule = SNOOZE_RULES[role];
  const used = v.facts.snoozes.filter((s) => s.role === role).length;
  if (used >= rule.maxPerRound) return no('SNOOZE_LIMIT_REACHED');
  return ok({ minutes: rule.minutes, until: addMinutes(now, rule.minutes) });
}
