import {
  CLOSE_BEFORE_NEXT_MINUTES, ON_TIME_MINUTES, ROUND_KEYS,
  type DateKey, type EscalationSettings, type RoundKey, type RoundOutcome, type RoundState, type Schedule, type StepKind,
} from '@yajai/contract';
import { addDays, addMinutes, at, fmtTime, isNight, minutesBetween } from './time';

/** A snooze as the rules need it (BRD 4.4). */
export interface SnoozeFact {
  role: 'patient' | 'caregiver';
  minutes: number;
  at: Date;
}

/** What has been recorded for a round. Missing record = nothing happened yet. */
export interface RoundFacts {
  outcome: RoundOutcome | null;
  outcomeAt: Date | null;
  snoozes: readonly SnoozeFact[];
}

export const NO_FACTS: RoundFacts = { outcome: null, outcomeAt: null, snoozes: [] };

/** When a round starts on a given Thai date. */
export const roundStart = (date: DateKey, schedule: Schedule, round: RoundKey) => at(date, schedule[round]);

/** The round after this one (bedtime → next day's morning). */
export function nextRoundStart(date: DateKey, schedule: Schedule, round: RoundKey): Date {
  const i = ROUND_KEYS.indexOf(round);
  if (i < ROUND_KEYS.length - 1) return roundStart(date, schedule, ROUND_KEYS[i + 1]);
  return roundStart(addDays(date, 1), schedule, ROUND_KEYS[0]);
}

/** BRD 4.2: `closeAt = min(start + close, next round start − 30 min)`. */
export function roundCloseAt(date: DateKey, schedule: Schedule, round: RoundKey, s: EscalationSettings): Date {
  const byLimit = addMinutes(roundStart(date, schedule, round), s.close);
  const byNext = addMinutes(nextRoundStart(date, schedule, round), -CLOSE_BEFORE_NEXT_MINUTES);
  return byLimit < byNext ? byLimit : byNext;
}

export interface EscalationStep {
  kind: StepKind;
  at: Date;
  /** "HH:MM" Thai time */
  time: string;
  /** group step inside the night window: it does not fire (BRD 4.3 rule 2) */
  suppressed: boolean;
}

const LADDER: readonly { kind: Exclude<StepKind, 'close'>; offset: (s: EscalationSettings) => number }[] = [
  { kind: 'device', offset: () => 0 },
  { kind: 'repeat', offset: (s) => s.repeatPatient },
  { kind: 'caregiver', offset: (s) => s.caregiver },
  { kind: 'group', offset: (s) => s.group },
  { kind: 'final', offset: (s) => s.finalCaregiver },
];

/**
 * Shift the steps that had not fired when each snooze was made by the snooze length (BRD 4.4).
 * Snoozes apply in time order; the close time never moves.
 */
export function applySnoozes(times: readonly Date[], snoozes: readonly SnoozeFact[]): Date[] {
  const ordered = [...snoozes].sort((a, b) => a.at.getTime() - b.at.getTime());
  return times.map((t) => ordered.reduce((cur, sn) => (cur > sn.at ? addMinutes(cur, sn.minutes) : cur), t));
}

/**
 * The escalation ladder for one round (BRD 4.3): snoozes shift pending steps, steps at or after the
 * close time do not happen (rule 3), group steps at night are suppressed (rule 2). Ends with `close`.
 */
export function escalationSteps(
  date: DateKey, schedule: Schedule, round: RoundKey, s: EscalationSettings, snoozes: readonly SnoozeFact[] = [],
): EscalationStep[] {
  const start = roundStart(date, schedule, round);
  const close = roundCloseAt(date, schedule, round, s);
  const shifted = applySnoozes(LADDER.map((l) => addMinutes(start, l.offset(s))), snoozes);
  const steps: EscalationStep[] = [];
  LADDER.forEach((l, i) => {
    const when = shifted[i];
    if (when >= close) return;
    steps.push({
      kind: l.kind, at: when, time: fmtTime(when),
      suppressed: l.kind === 'group' && isNight(when, s.nightStart, s.nightEnd),
    });
  });
  steps.sort((a, b) => a.at.getTime() - b.at.getTime());
  steps.push({ kind: 'close', at: close, time: fmtTime(close), suppressed: false });
  return steps;
}

export interface RoundView {
  date: DateKey;
  round: RoundKey;
  start: Date;
  closeAt: Date;
  state: RoundState;
  /** minutes since start, 0 before start */
  minutesLate: number;
  facts: RoundFacts;
  /** end of the latest snooze, if any */
  snoozedUntil: Date | null;
}

/** End of the latest snooze. */
export function snoozedUntil(snoozes: readonly SnoozeFact[]): Date | null {
  let end: Date | null = null;
  for (const sn of snoozes) {
    const e = addMinutes(sn.at, sn.minutes);
    if (!end || e > end) end = e;
  }
  return end;
}

/** Live state of a round from its record and the clock (BRD 4.1). */
export function viewRound(
  now: Date, date: DateKey, schedule: Schedule, round: RoundKey, s: EscalationSettings, facts: RoundFacts = NO_FACTS,
): RoundView {
  const start = roundStart(date, schedule, round);
  const closeAt = roundCloseAt(date, schedule, round, s);
  let state: RoundState;
  if (facts.outcome) state = facts.outcome;
  else if (now < start) state = 'upcoming';
  else if (now < closeAt) state = 'alerting';
  else state = 'missed';
  return {
    date, round, start, closeAt, state, facts,
    minutesLate: Math.max(0, minutesBetween(start, now)),
    snoozedUntil: snoozedUntil(facts.snoozes),
  };
}

/** Whether a step on the ladder has fired by `now` (suppressed steps never fire). */
export const stepFired = (step: EscalationStep, now: Date) => !step.suppressed && step.at <= now;

/**
 * Steps that should have gone out by `now` and still matter: none once the round has an outcome
 * (BRD 4.3 rule 1). The worker sends each of these at most once per recipient (rule 7).
 */
export function dueSteps(view: RoundView, steps: readonly EscalationStep[], now: Date): EscalationStep[] {
  if (view.facts.outcome || now >= view.closeAt) return [];
  return steps.filter((st) => st.kind !== 'close' && stepFired(st, now));
}

/** Outcome when the patient takes the pills: on time within 30 minutes of start, otherwise late (BRD 4.1). */
export const takenOutcome = (start: Date, takenAt: Date): 'on_time' | 'late' =>
  (minutesBetween(start, takenAt) <= ON_TIME_MINUTES ? 'on_time' : 'late');

/** Rounds that have at least one medication; others have no state, no alerts and no stats (BRD 4.1). */
export const roundsWithMeds = (meds: readonly { rounds: readonly RoundKey[] }[]): RoundKey[] =>
  ROUND_KEYS.filter((r) => meds.some((m) => m.rounds.includes(r)));

/** What the "which meds count" rule needs from a medication. */
export interface DatedMed {
  rounds: readonly RoundKey[];
  createdAt: Date;
  archivedAt: Date | null;
}

/**
 * Medications in effect at an instant: added at or before it and not yet archived. A round whose start
 * has none of these has no state, no alerts and no stats (BRD 4.1), e.g. rounds before the first
 * medication was entered, or after the last one was removed.
 */
export const medsAt = <M extends DatedMed>(meds: readonly M[], instant: Date): M[] =>
  meds.filter((m) => m.createdAt <= instant && (m.archivedAt === null || m.archivedAt > instant));
