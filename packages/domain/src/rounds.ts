import {
  ROUND_KEYS, type EscalationSettings, type RoundKey, type RoundRecord, type RoundState, type Schedule,
} from '@yajai/contract';
import { addDays, addMinutes, at, fmtTime, inWindow, minutesBetween } from './time';

/** When a round starts on a given day. */
export const roundStart = (day: Date, schedule: Schedule, round: RoundKey) => at(day, schedule[round]);

/** The round after this one (bedtime → next day's morning). */
export function nextRoundStart(day: Date, schedule: Schedule, round: RoundKey): Date {
  const i = ROUND_KEYS.indexOf(round);
  if (i < ROUND_KEYS.length - 1) return roundStart(day, schedule, ROUND_KEYS[i + 1]);
  return roundStart(addDays(day, 1), schedule, ROUND_KEYS[0]);
}

/** Auto-close: `close` minutes after start, or 30 minutes before the next round — whichever comes first. */
export function roundCloseAt(day: Date, schedule: Schedule, round: RoundKey, s: EscalationSettings): Date {
  const start = roundStart(day, schedule, round);
  const byLimit = addMinutes(start, s.close);
  const byNext = addMinutes(nextRoundStart(day, schedule, round), -30);
  return byLimit < byNext ? byLimit : byNext;
}

export type StepKind = 'device' | 'repeat' | 'caregiver' | 'group' | 'final' | 'close';

export interface EscalationStep {
  kind: StepKind;
  at: Date;
  time: string;
  /** step does not fire (night window for group alerts) */
  suppressed?: boolean;
}

/** The escalation ladder for one round (proposal §5.1), clipped to the close time. */
export function escalationSteps(day: Date, schedule: Schedule, round: RoundKey, s: EscalationSettings): EscalationStep[] {
  const start = roundStart(day, schedule, round);
  const close = roundCloseAt(day, schedule, round, s);
  const raw: { kind: StepKind; offset: number }[] = [
    { kind: 'device', offset: 0 },
    { kind: 'repeat', offset: s.repeatPatient },
    { kind: 'caregiver', offset: s.caregiver },
    { kind: 'group', offset: s.group },
    { kind: 'final', offset: s.finalCaregiver },
  ];
  const steps: EscalationStep[] = raw
    .map(({ kind, offset }) => ({ kind, at: addMinutes(start, offset) }))
    .filter((x) => x.at < close)
    .map((x) => ({
      ...x,
      time: fmtTime(x.at),
      suppressed: x.kind === 'group' && inWindow(fmtTime(x.at), s.nightStart, s.nightEnd),
    }));
  steps.push({ kind: 'close', at: close, time: fmtTime(close) });
  return steps;
}

export interface RoundView {
  round: RoundKey;
  start: Date;
  closeAt: Date;
  state: RoundState;
  /** minutes since start (alerting only) */
  minutesLate: number;
  record?: RoundRecord;
  snoozedUntil?: Date;
}

/** Live state of a round from its record and the clock. */
export function viewRound(
  now: Date, day: Date, schedule: Schedule, round: RoundKey, s: EscalationSettings, record?: RoundRecord,
): RoundView {
  const start = roundStart(day, schedule, round);
  const closeAt = roundCloseAt(day, schedule, round, s);
  const snoozedUntil = record?.snoozedUntil ? new Date(record.snoozedUntil) : undefined;
  let state: RoundState;
  if (record?.outcome) state = record.outcome;
  else if (now < start) state = 'upcoming';
  else if (now < closeAt) state = 'alerting';
  else state = 'missed';
  return { round, start, closeAt, state, minutesLate: Math.max(0, minutesBetween(start, now)), record, snoozedUntil };
}

/** Whether a step on the ladder has already fired at `now`. */
export const stepFired = (step: EscalationStep, now: Date) => !step.suppressed && step.at <= now;

/** Outcome when a patient takes the pills: on time within 30 minutes, otherwise late. */
export const takenOutcome = (start: Date, takenAt: Date) => (minutesBetween(start, takenAt) <= 30 ? 'on_time' : 'late');

/**
 * Consecutive missed rounds counted back from the newest closed round.
 * Input: states of closed rounds, oldest first.
 */
export function missedStreak(closedStates: RoundState[]): number {
  let n = 0;
  for (let i = closedStates.length - 1; i >= 0; i--) {
    if (closedStates[i] === 'missed') n++;
    else break;
  }
  return n;
}
