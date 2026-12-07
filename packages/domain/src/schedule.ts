import { MIN_ROUND_GAP_MINUTES, ROUND_KEYS, type DateKey, type RoundKey, type Schedule } from '@yajai/contract';
import { required } from './assert';
import { at, dateKey, toMinutes } from './time';

export interface ScheduleProblem {
  /** the round that is too close to (or not after) the one before it; `morning` for the overnight gap */
  round: RoundKey;
  kind: 'order' | 'gap';
}

/**
 * FR-SET-2: rounds go morning → bedtime within one day, at least 60 minutes apart.
 * The overnight gap (bedtime → next morning) must also be at least 60 minutes (BRD 15 Q4).
 */
export function validateSchedule(s: Schedule): ScheduleProblem[] {
  const problems: ScheduleProblem[] = [];
  for (let i = 1; i < ROUND_KEYS.length; i++) {
    const prev = toMinutes(s[ROUND_KEYS[i - 1]]);
    const cur = toMinutes(s[ROUND_KEYS[i]]);
    if (cur <= prev) problems.push({ round: ROUND_KEYS[i], kind: 'order' });
    else if (cur - prev < MIN_ROUND_GAP_MINUTES) problems.push({ round: ROUND_KEYS[i], kind: 'gap' });
  }
  if (problems.length === 0) {
    const overnight = 1440 - toMinutes(s.bedtime) + toMinutes(s.morning);
    if (overnight < MIN_ROUND_GAP_MINUTES) problems.push({ round: 'morning', kind: 'gap' });
  }
  return problems;
}

export const isValidSchedule = (s: Schedule) => validateSchedule(s).length === 0;

/** One saved schedule and when it took effect (table `patient_schedules`). */
export interface ScheduleVersion {
  effectiveAt: Date;
  schedule: Schedule;
}

/**
 * The round times in force on `date` (FR-SET-2): a change applies from the next round that has not
 * started yet, so each round keeps the time it had if it had already started when a newer version
 * came in. `versions` are oldest first; the first one is the schedule the patient was created with.
 */
export function scheduleOn(versions: readonly ScheduleVersion[], date: DateKey): Schedule {
  const first = required(versions[0], 'at least one schedule version');
  const out = { ...first.schedule };
  for (const v of versions.slice(1)) {
    for (const r of ROUND_KEYS) {
      if (at(date, out[r]) >= v.effectiveAt) out[r] = v.schedule[r];
    }
  }
  return out;
}

/**
 * Times of `date` after saving `next` at `now`; refused when the rounds that already started and the
 * new times of the others no longer form a valid day (BRD Q15).
 */
export function validateScheduleChange(versions: readonly ScheduleVersion[], next: Schedule, now: Date): ScheduleProblem[] {
  const own = validateSchedule(next);
  if (own.length > 0) return own;
  return validateSchedule(scheduleOn([...versions, { effectiveAt: now, schedule: next }], dateKey(now)));
}
